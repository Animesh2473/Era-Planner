"""Local task-session adapter for the supplied StateMonitor."""
import contextlib
import base64
import importlib.util
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import threading
import time
from focus_policy import FocusPolicy
from mood_model import ExpressionWorker, MoodModel
from camera_devices import list_devices, open_selected
from datetime import date

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "Emotion detecter" / "claude_2.1_statedetector.py"
FACE_SOURCE = ROOT / "Emotion detecter" / "one_cam_statedetector.py"
MONITOR_DIR = SOURCE.parent
LEARNING = Path(os.environ.get("PLANNER_DATA_DIR", MONITOR_DIR)) / "planner_monitor_state.json"
wire = sys.stdout
wire_lock = threading.Lock()


def emit(kind, **values):
    with wire_lock:
        wire.write(json.dumps({"type": kind, **values}, ensure_ascii=True) + "\n")
        wire.flush()


def window_list_worker(stop):
    """Read desktop window and browser tab names only when enabled for this session."""
    script = (ROOT / "focus_windows.ps1").read_text(encoding="utf-8")
    previous_error = False
    while not stop.is_set():
        try:
            result = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8-sig", errors="replace", timeout=15,
                creationflags=subprocess.CREATE_NO_WINDOW
            )
            if result.returncode:
                raise RuntimeError("Window list is unavailable on this desktop.")
            windows = json.loads(result.stdout or "[]")
            emit("window_list", windows=windows if isinstance(windows, list) else [])
            previous_error = False
        except Exception:
            if not previous_error:
                emit("window_list", windows=[], error="Could not read desktop window names.")
                previous_error = True
        stop.wait(8)


def preview_frame(cv2, face, desk=None):
    def jpeg(image):
        if image is None:
            return None
        small = cv2.resize(image, (480, 360))
        ok, encoded = cv2.imencode(".jpg", small, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
        return base64.b64encode(encoded.tobytes()).decode("ascii") if ok else None
    emit("frame", face=jpeg(face), desk=jpeg(desk), at=int(time.time() * 1000))


def load_monitor(single=False):
    spec = importlib.util.spec_from_file_location("original_state_monitor", FACE_SOURCE if single else SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_config():
    # Read directly from the pipe so no buffered stdin reader holds a lock
    # while OpenCV and MediaPipe initialize on Windows.
    data = bytearray()
    while len(data) < 30000:
        char = os.read(sys.stdin.fileno(), 1)
        if not char:
            raise EOFError("Planner connection closed.")
        if char == b"\n":
            return json.loads(data)
        data.extend(char)
    raise ValueError("Session configuration is too large.")


class CommandReader:
    def __init__(self):
        self.fd = sys.stdin.fileno()
        self.buffer = b""
        self.closed = False
        if sys.platform == "win32":
            import ctypes
            import msvcrt
            from ctypes import wintypes
            self.handle = wintypes.HANDLE(msvcrt.get_osfhandle(self.fd))
            self.peek = ctypes.windll.kernel32.PeekNamedPipe
            self.peek.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD,
                                  ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD),
                                  ctypes.POINTER(wintypes.DWORD)]
            self.peek.restype = wintypes.BOOL
            self.available = wintypes.DWORD

    def poll(self):
        messages = []
        if self.closed:
            return [{"command": "stop"}]
        if sys.platform == "win32":
            count = self.available()
            ok = self.peek(self.handle, None, 0, None, __import__("ctypes").byref(count), None)
            ready = count.value if ok else 0
            if not ok:
                self.closed = True
                return [{"command": "stop"}]
        else:
            ready = 4096 if select.select([self.fd], [], [], 0)[0] else 0
        if ready:
            chunk = os.read(self.fd, min(ready, 30000))
            if not chunk:
                self.closed = True
                return [{"command": "stop"}]
            self.buffer += chunk
        while b"\n" in self.buffer:
            line, self.buffer = self.buffer.split(b"\n", 1)
            try:
                messages.append(json.loads(line))
            except ValueError:
                pass
        return messages


def run(config, commands):
    emit("progress", text="Loading StateMonitor…")
    single = config.get("cameraMode", "face") != "dual"
    m = load_monitor(single)
    settings = m.load_json(str(MONITOR_DIR / "monitor_settings.json"), {}) or {}
    settings = {**m.DEFAULT_SETTINGS, **settings}
    words = [w.lower() for w in __import__("re").findall(r"[\w.]+", config.get("title", "")) if len(w) > 2]
    settings["goal_keywords"] = list(dict.fromkeys(settings.get("goal_keywords", []) + words))
    saved = m.load_json(str(LEARNING), None)
    if saved is None:
        saved = m.load_json(str(MONITOR_DIR / "monitor_state.json"), {}) or {}
    session = m.Session(settings, saved, suggest_minutes=10)
    policy = FocusPolicy(m, session.agent, config.get("learning"), config.get("title", ""),
                         saved.get("context_policy", {}))
    mood_model = MoodModel(session.emo_learner, saved)
    expression = None
    mood_live = None
    reported_mood = config.get("mood") if config.get("mood") in m.EMOTIONS else None
    mood_last_offer = 0.0
    face_metrics_samples = []
    base_face = None
    if config.get("windows") and sys.platform == "win32":
        session.classifier.teach("era-planner", "Planner task", "productive")
    cap1 = cap2 = mesh = detector = face_detector = obs1 = obs2 = None
    zones = saved.get("ignore_zones", {})
    cam1, cam2 = int(config.get("cam1", 0)), -1 if single else int(config.get("cam2", 1))
    active_seconds = 0.0
    last_emit = last_save = last_window = 0.0
    focus_score = 0.0
    quality = 0.0
    average = 0.0
    phone = False
    phase_elapsed = max(0.0, float(config.get("phaseElapsed", 0)))
    last = time.time()
    act = idle = None
    closed_since = calibration_start = None
    samples = []
    base_pose = [0.0, 0.0, 0.5]
    last_cursor = None
    mouse_until = 0.0
    track_windows = bool(config.get("windows")) and sys.platform == "win32"
    pending_label = last_external = None
    window_stop = threading.Event()
    window_thread = None
    last_frame = 0.0

    def save():
        if config.get("diagnostic"):
            return
        data = session.export()
        data.update(mood_model.export())
        data["context_policy"] = policy.context_values
        current = {str(cam1): obs1.zones} if obs1 else {}
        if obs2:
            current[str(cam2)] = obs2.zones
        data["ignore_zones"] = {**zones, **current}
        temp = LEARNING.with_suffix(".tmp")
        m.save_json(str(temp), data)
        os.replace(temp, LEARNING)

    try:
        emit("progress", text="Opening face camera…")
        try:
            devices = list_devices()
        except (OSError, subprocess.SubprocessError):
            devices = []
        face_id, desk_id = config.get("faceDevice"), config.get("deskDevice")
        if not single and face_id and face_id == desk_id:
            raise RuntimeError("Choose two different webcams in Settings.")
        cap1 = open_selected(cam1, face_id, devices, m.open_cam)
        if cap1 is None:
            raise RuntimeError("Could not open the face camera. Check its index and whether another app is using it.")
        if cam2 >= 0 and cam2 != cam1:
            cap2 = open_selected(cam2, desk_id, devices, m.open_cam)
            if cap2 is None:
                emit("notice", text="Desk camera could not open. Check its index or close other camera apps.")
        ok, first_frame = cap1.read()
        first_desk = cap2.read()[1] if cap2 is not None else None
        if ok:
            preview_frame(m.cv2, first_frame, first_desk)
        emit("progress", text="Starting face tracking…" if single else "Starting face and object tracking…")
        if not single:
            if os.path.exists(m.DET_PATH) or config.get("downloadModel"):
                detector = m.build_detector()
            else:
                emit("notice", text="Object model unavailable. Desk hand tracking may be limited.")
            obs1 = m.ObjectObserver("cam1", detector, zones.get(str(cam1)))
            if cap2 is not None:
                obs2 = m.ObjectObserver("cam2", detector, zones.get(str(cam2)))
        mesh = m.mp.solutions.face_mesh.FaceMesh(max_num_faces=1, refine_landmarks=True,
                                                min_detection_confidence=0.5, min_tracking_confidence=0.7)
        face_detector = m.mp.solutions.face_detection.FaceDetection(model_selection=0, min_detection_confidence=m.FACE_DET_CONF)
        fusion = None if single else m.CameraFusion()
        if config.get("emotion"):
            expression = ExpressionWorker()
        def device_name(index, device_id):
            return next((d["name"] for d in devices if d["id"] == device_id or
                         not device_id and d["index"] == index), None)
        emit("ready", desk=cap2 is not None, windows=track_windows and sys.platform == "win32",
             cameraNames={"face": device_name(cam1, face_id), "desk": device_name(cam2, desk_id) if cap2 else None})
        if track_windows:
            window_thread = threading.Thread(target=window_list_worker, args=(window_stop,), daemon=True)
            window_thread.start()
        running = True
        while running:
            for msg in commands.poll():
                command = msg.get("command")
                if command == "stop":
                    if msg.get("completed"):
                        policy.complete()
                    running = False
                elif command == "feedback":
                    policy.feedback(bool(msg.get("helpful")))
                elif command == "implemented":
                    policy.implemented()
                elif command == "check_in" and msg.get("label") in m.EMOTIONS:
                    reported_mood = msg["label"]
                elif command == "mood_feedback":
                    try:
                        day = msg.get("day") if msg.get("scope") == "day" else None
                        if not day and (not mood_live or time.time() * 1000 - mood_live["updatedAt"] > 15000):
                            raise ValueError("No recent expression estimate")
                        result = mood_model.feedback(msg.get("label"), day)
                        save()
                        emit("mood_updated", summary=mood_model.summary(date.today().isoformat()),
                             text="Mood feedback saved. Future estimates will adapt.")
                    except ValueError as exc:
                        emit("notice", text=str(exc))
                elif command == "label" and track_windows and msg.get("label") in ("productive", "neutral", "distracting"):
                    target = pending_label or last_external
                    if target:
                        session.classifier.teach(target["app"], target["tab"], msg["label"])
                        pending_label = None
                        session.ask = None
                elif command == "survey":
                    rating = int(msg.get("rating", 3))
                    if 1 <= rating <= 5:
                        session.apply_survey(rating, "")
                elif command == "not_phone":
                    if obs1:
                        obs1.mark_not_phone()
                    if obs2:
                        obs2.mark_not_phone()
                elif command == "suggest":
                    _, decision = policy.observe(time.time(), quality, phone,
                                                 phase_elapsed + active_seconds, float(config.get("focusMinutes", 25)) * 60, force=True)
                    if decision:
                        emit("intervention", **decision)
                        if config.get("plannerPolicy"):
                            policy.pending = None
                    else:
                        emit("notice", text="Your previous suggestion is still being evaluated.")
            if not running:
                break
            ok, frame = cap1.read()
            if not ok:
                raise RuntimeError("The face camera stopped sending frames.")
            frame = m.cv2.resize(frame, (640, 480))
            desk = None
            if cap2 is not None:
                ok2, f2 = cap2.read()
                if ok2:
                    desk = m.cv2.resize(f2, (640, 480))
            now = time.time()
            dt = min(max(now - last, 0.0), 1.0)
            last = now
            if track_windows and sys.platform == "win32":
                if not single:
                    cp = m.cursor_pos()
                    if cp and last_cursor and abs(cp[0] - last_cursor[0]) + abs(cp[1] - last_cursor[1]) > 4:
                        mouse_until = now + m.MOUSE_ACTIVE_SEC
                    last_cursor = cp
                    obs1.mouse_active = now < mouse_until
                    if obs2:
                        obs2.mouse_active = now < mouse_until
                if now - last_window >= 0.5:
                    last_window = now
                    app, title = m.foreground_window()
                    if title and "era planner" in title.lower():
                        act = {"app": "era-planner", "title": "Planner task", "tab": "Planner task"}
                    else:
                        act = None if app is None else {"app": app, "title": title, "tab": m.split_title(title, app)}
                        if act:
                            last_external = act.copy()
                    idle = m.input_idle_seconds()
            rgb = m.cv2.cvtColor(frame, m.cv2.COLOR_BGR2RGB)
            result = mesh.process(rgb)
            lm = None
            if result.multi_face_landmarks:
                candidate = result.multi_face_landmarks[0].landmark
                if m.face_is_real(candidate, face_detector.process(rgb)):
                    lm = candidate
            face = None
            calibrating = False
            if lm is not None:
                h, w = frame.shape[:2]
                metrics = m.face_metrics(lm, w, h)
                ear = (m.eye_aspect_ratio(lm, m.LEFT_EYE, w, h) + m.eye_aspect_ratio(lm, m.RIGHT_EYE, w, h)) / 2
                pitch, yaw = m.head_pose(lm, w, h)
                gaze = m.gaze_ratio(lm, w, h)
                closed_since = (closed_since or now) if ear < m.EAR_THRESH else None
                if calibration_start is None:
                    calibration_start = now
                if now - calibration_start < m.CALIB_SECONDS:
                    samples.append([pitch, yaw, gaze])
                    face_metrics_samples.append(metrics)
                    calibrating = True
                elif samples:
                    base_pose = m.np.mean(samples, axis=0)
                    base_face = m.np.mean(face_metrics_samples, axis=0) if face_metrics_samples else None
                    samples.clear()
                    face_metrics_samples.clear()
                face = {"ear": ear, "pitch": pitch - base_pose[0], "yaw": yaw - base_pose[1],
                        "gaze": gaze - base_pose[2] + 0.5, "closed_for": now - closed_since if closed_since else 0.0}
            else:
                closed_since = None
            if expression:
                if lm is not None and not calibrating and now - mood_last_offer >= 3:
                    crop = m.crop_face(frame, lm, frame.shape[1], frame.shape[0])
                    expression.offer(now, crop, metrics, base_face, m.adjust_emotions)
                    mood_last_offer = now
                result = expression.take()
                if result and lm is not None and now - result[0] < 15:
                    mood_live = mood_model.observe(result[1], result[0])
                if lm is None or mood_live and now * 1000 - mood_live["updatedAt"] > 15000:
                    mood_live = None
                    mood_model.recent.clear()
                    mood_model.live = None
            if single:
                ctx = None
                info = session.tick(now, dt, None if calibrating else face, "unknown", None, act, idle)
            else:
                c1 = obs1.observe(frame, now)
                c2 = obs2.observe(desk, now) if obs2 and desk is not None else None
                ctx = fusion.update(now, c1, c2, face, idle)
                info = session.tick(now, dt, None if calibrating else face, "unknown", ctx, act)
            if session.ask:
                pending_label = session.ask.copy()
            phone = bool(ctx and ctx["phone_in_use"])
            active_seconds += dt
            quality = policy.quality(info, phone, track_windows)
            focus_score += quality * dt / 6000
            mood_label = reported_mood or (mood_live["label"] if mood_live and not mood_live["uncertain"] else None)
            average, decision = policy.observe(now, quality, phone, phase_elapsed + active_seconds,
                                                float(config.get("focusMinutes", 25)) * 60, mood=mood_label)
            if decision:
                emit("intervention", **decision)
                if config.get("plannerPolicy"):
                    policy.pending = None
            if now - last_emit >= 1:
                last_emit = now
                face_view = frame.copy()
                if obs1:
                    obs1.draw(face_view)
                if lm is not None:
                    h, w = face_view.shape[:2]
                    def bounds(points):
                        return (max(0, int(min(lm[i].x for i in points) * w)),
                                max(0, int(min(lm[i].y for i in points) * h)),
                                min(w - 1, int(max(lm[i].x for i in points) * w)),
                                min(h - 1, int(max(lm[i].y for i in points) * h)))
                    x1, y1, x2, y2 = bounds(range(len(lm)))
                    m.cv2.rectangle(face_view, (x1, y1), (x2, y2), (80, 220, 110), 2)
                    for eye in (m.LEFT_EYE, m.RIGHT_EYE):
                        x1, y1, x2, y2 = bounds(eye)
                        m.cv2.rectangle(face_view, (x1, y1), (x2, y2), (255, 190, 70), 2)
                m.put(face_view, f"Focus {quality:.0f}% | {info['state']}", (12, 24), 0.6, (80, 220, 110), 2)
                if mood_live:
                    text = "Expression: uncertain" if mood_live["uncertain"] else f"Expression: {mood_live['label']}"
                    m.put(face_view, text, (12, 48), 0.55, (255, 200, 90), 2)
                desk_view = desk.copy() if desk is not None else None
                if desk_view is not None and obs2:
                    obs2.draw(desk_view)
                    m.put(desk_view, "Desk tracking", (12, 24), 0.6, (255, 200, 0), 2)
                preview_frame(m.cv2, face_view, desk_view)
                last_frame = now
                emit("sample", focus=round(quality), average=round(average), learning=policy.checkpoint(),
                     mood=mood_live, moodStatus=expression.status if expression else "disabled",
                     moodDay=mood_model.summary(date.today().isoformat()),
                     state="calibrating" if calibrating else info["state"],
                     activity=info["label"] if track_windows else "untracked", phone=phone,
                     seconds=round(active_seconds, 1), score=round(focus_score, 3),
                     ask=bool(pending_label) if track_windows else False,
                     activeTitle=(act or {}).get("title", "") if track_windows else "",
                     labelTarget=(pending_label or last_external or {}).get("tab", "") if track_windows else "")
            if now - last_save >= 30:
                save()
                last_save = now
            time.sleep(0.01)
    finally:
        window_stop.set()
        if expression:
            expression.close()
        if window_thread:
            window_thread.join(timeout=1)
        try:
            save()
        finally:
            for cap in (cap1, cap2):
                if cap is not None:
                    cap.release()
            for resource in (mesh, face_detector, detector, getattr(obs1, "hands", None), getattr(obs2, "hands", None)):
                if resource is not None and hasattr(resource, "close"):
                    resource.close()
        emit("finished", seconds=round(active_seconds, 1), score=round(focus_score, 3), learning=policy.checkpoint())


if __name__ == "__main__":
    try:
        config = read_config()
        commands = CommandReader()
        with contextlib.redirect_stdout(sys.stderr):
            run(config, commands)
    except ModuleNotFoundError as exc:
        emit("error", text="Missing Python dependency: " + str(exc.name) + ". See the focus setup instructions in README.md.")
        sys.exit(1)
    except Exception as exc:
        emit("error", text=str(exc))
        sys.exit(1)
