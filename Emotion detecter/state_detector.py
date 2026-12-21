"""
StateMonitor v3  -  two cameras + goal-aware timer + survey learning + RL suggestions

Cam 1 (laptop webcam)  : focus, sleepiness, emotion
Cam 2 (external webcam): objects on the desk (phone in hand = distraction)
Active window title    : if it is not related to your goal, the timer pauses
Survey (every 45 min)  : you say how you really felt -> the model weights are corrected
RL (Q-learning)        : learns which suggestion raises your cumulative score

Run:   python state_monitor.py                (cam1 = 0, cam2 = 1)
       python state_monitor.py --cam1 0 --cam2 1
       python state_monitor.py --no-desk      (laptop webcam only)
       python state_monitor.py --setup        (change goal / keywords)
       python state_monitor.py --survey-minutes 1 --suggest-minutes 2   (quick test)
Keys:  c = recalibrate   s = survey now   g = suggestion now
       y / n = was the last suggestion helpful?   q = quit
"""
import argparse, csv, json, math, os, platform, random, sys, time, urllib.request
from collections import Counter, deque

import cv2
import numpy as np
import mediapipe as mp

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATE_FILE = os.path.join(BASE_DIR, "monitor_state.json")
SETTINGS_FILE = os.path.join(BASE_DIR, "monitor_settings.json")
LOG_FILE = os.path.join(BASE_DIR, "session_log.csv")
MODEL_DIR = os.path.join(BASE_DIR, "models")
DET_URL = ("https://storage.googleapis.com/mediapipe-models/object_detector/"
           "efficientdet_lite0/float32/1/efficientdet_lite0.tflite")
DET_PATH = os.path.join(MODEL_DIR, "efficientdet_lite0.tflite")
WIN = "StateMonitor"
FONT = cv2.FONT_HERSHEY_SIMPLEX

# ------------------------------------------------------------------ config
EAR_THRESH = 0.20
SLEEP_SECONDS = 1.5
CALIB_SECONDS = 3
EMOTION_EVERY_SEC = 0.5
EMO_SMOOTH = 8
LABEL_SMOOTH = 20
LOW_FOCUS, HIGH_FOCUS = 0.40, 0.70

EMO_BIAS = {"angry": 1.2, "disgust": 1.0, "fear": 0.9, "happy": 0.7,
            "sad": 2.0, "surprise": 1.0, "neutral": 0.8}
SMILE_DROOP, SMILE_WIDTH = 0.008, 0.015
SAD_DROOP_FULL, SAD_BROW_FULL = 0.020, 0.020
EMOTIONS = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"]

DEFAULT_SETTINGS = {
    "goal": "Study / coding",
    "goal_keywords": [".py", "python", "pycharm", "jupyter", "colab", "github", "stackoverflow",
                      "docs", "documentation", "pdf", "word", "excel", "powerpoint", "notion",
                      "lecture", "course", "tutorial", "chatgpt", "claude", "visual studio",
                      "vscode", "anaconda", "emotion"],
    "block_keywords": ["instagram", "facebook", "netflix", "reddit", "twitter", "x.com", "whatsapp",
                       "telegram", "snapchat", "prime video", "hotstar", "tiktok", "youtube shorts",
                       "spotify", "discord", "game"],
}

# ---------------------------------------------------------------- RL actions
# (name, message, minutes the user is away / busy before the effect is measured)
ACTIONS = [
    ("keep_going", "You're in a good flow - keep going, no change needed.", 0),
    ("sprint", "Start a 25-minute focus sprint: close extra tabs, silence notifications.", 0),
    ("micro_break", "Take a 5-minute break: stand up and look at something far away.", 5),
    ("stretch_walk", "Stretch or walk for 3 minutes to reset your energy.", 3),
    ("water", "Drink some water, sit up straight, then continue.", 2),
    ("breathing", "Do 1 minute of slow breathing: 4 s in, 6 s out.", 1),
    ("easy_task", "Switch to a smaller, easier task for 10 minutes to rebuild momentum.", 0),
    ("phone_away", "Put your phone out of reach or on silent - it is pulling your focus.", 0),
]
MOODS = ["neutral", "happy", "sad", "angry", "disappointed", "fear", "surprise", "tired"]
MOOD_TO_CLASS = {"neutral": "neutral", "happy": "happy", "sad": "sad", "angry": "angry",
                 "disappointed": "sad", "fear": "fear", "surprise": "surprise"}   # tired -> no update


# ------------------------------------------------------------------ helpers
def softmax(z):
    z = np.asarray(z, dtype=float)
    e = np.exp(z - z.max())
    return e / e.sum()


def vec(p):
    return np.array([p[k] for k in EMOTIONS], dtype=float)


def pt(lm, i, w, h):
    return np.array([lm[i].x * w, lm[i].y * h])


def eye_aspect_ratio(lm, ids, w, h):
    p = [pt(lm, i, w, h) for i in ids]
    return (np.linalg.norm(p[1] - p[5]) + np.linalg.norm(p[2] - p[4])) / (
        2.0 * np.linalg.norm(p[0] - p[3]) + 1e-6)


RIGHT_EYE = [33, 160, 158, 133, 153, 144]
LEFT_EYE = [362, 385, 387, 263, 373, 380]
POSE_IDS = [1, 152, 33, 263, 61, 291]
MODEL_3D = np.array([(0.0, 0.0, 0.0), (0.0, -63.6, -12.5), (-43.3, 32.7, -26.0),
                     (43.3, 32.7, -26.0), (-28.9, -28.9, -24.1), (28.9, -28.9, -24.1)],
                    dtype=np.float64)


def head_pose(lm, w, h):
    img = np.array([pt(lm, i, w, h) for i in POSE_IDS], dtype=np.float64)
    cam = np.array([[w, 0, w / 2], [0, w, h / 2], [0, 0, 1]], dtype=np.float64)
    ok, rvec, _ = cv2.solvePnP(MODEL_3D, img, cam, np.zeros((4, 1)), flags=cv2.SOLVEPNP_ITERATIVE)
    if not ok:
        return 0.0, 0.0
    angles, *_ = cv2.RQDecomp3x3(cv2.Rodrigues(rvec)[0])
    pitch, yaw, _ = angles
    if pitch > 90: pitch -= 180
    if pitch < -90: pitch += 180
    return pitch, yaw


def gaze_ratio(lm, w, h):
    r = (pt(lm, 468, w, h)[0] - pt(lm, 33, w, h)[0]) / (pt(lm, 133, w, h)[0] - pt(lm, 33, w, h)[0] + 1e-6)
    l = (pt(lm, 473, w, h)[0] - pt(lm, 362, w, h)[0]) / (pt(lm, 263, w, h)[0] - pt(lm, 362, w, h)[0] + 1e-6)
    return (r + l) / 2.0


def face_metrics(lm, w, h):
    fh = np.linalg.norm(pt(lm, 10, w, h) - pt(lm, 152, w, h)) + 1e-6
    r, l = pt(lm, 61, w, h), pt(lm, 291, w, h)
    centre_y = (pt(lm, 13, w, h)[1] + pt(lm, 14, w, h)[1]) / 2
    droop = ((r[1] + l[1]) / 2 - centre_y) / fh
    mouth_w = np.linalg.norm(r - l) / fh
    brow = ((pt(lm, 133, w, h)[1] - pt(lm, 55, w, h)[1]) +
            (pt(lm, 362, w, h)[1] - pt(lm, 285, w, h)[1])) / 2 / fh
    return np.array([droop, mouth_w, brow])


def crop_face(frame, lm, w, h, margin=0.25):
    xs = [p.x * w for p in lm]; ys = [p.y * h for p in lm]
    x1, x2, y1, y2 = min(xs), max(xs), min(ys), max(ys)
    mx, my = (x2 - x1) * margin, (y2 - y1) * margin
    x1, y1 = int(max(0, x1 - mx)), int(max(0, y1 - my))
    x2, y2 = int(min(w, x2 + mx)), int(min(h, y2 + my))
    return frame[y1:y2, x1:x2] if x2 > x1 and y2 > y1 else None


def get_emotions(face):
    if face is None or face.size == 0:
        return None
    from deepface import DeepFace          # lazy import (slow)
    for backend in ("skip", "opencv"):
        try:
            res = DeepFace.analyze(face, actions=["emotion"], detector_backend=backend,
                                   enforce_detection=False, silent=True)
            res = res[0] if isinstance(res, list) else res
            return {k: v / 100.0 for k, v in res["emotion"].items()}
        except Exception:
            continue
    return None


def adjust_emotions(p, metrics, base):
    p = {k: p.get(k, 0.0) * EMO_BIAS.get(k, 1.0) for k in EMOTIONS}
    if base is not None:
        d_droop, d_w, d_brow = metrics - base
        smiling = (d_droop < -SMILE_DROOP) or (d_w > SMILE_WIDTH)
        if not smiling:
            p["happy"] *= 0.25
        else:
            p["sad"] *= 0.3
        sad_geo = 0.6 * np.clip(d_droop / SAD_DROOP_FULL, 0, 1) + 0.4 * np.clip(d_brow / SAD_BROW_FULL, 0, 1)
        p["sad"] += 0.5 * sad_geo
    s = sum(p.values()) + 1e-9
    return {k: v / s for k, v in p.items()}


def label_from(p):
    top = max(p, key=p.get)
    if p["sad"] > 0.22 and p["neutral"] > 0.22 and top in ("sad", "neutral"):
        return "disappointed"
    return top


def mood_group(label):
    if label in ("happy", "surprise"):
        return 0
    if label in ("sad", "angry", "fear", "disgust", "disappointed"):
        return 2
    return 1


# ------------------------------------------------------------ learned models
class EmotionLearner:
    """softmax(W @ log(p) + b). Starts as identity, so behaviour is unchanged until surveys teach it."""
    def __init__(self, d=None):
        n = len(EMOTIONS)
        self.W = np.array(d["W"], dtype=float) if d else np.eye(n)
        self.b = np.array(d["b"], dtype=float) if d else np.zeros(n)

    @staticmethod
    def feat(p):
        return np.log(np.clip(vec(p), 1e-3, 1.0))

    def apply(self, p):
        return dict(zip(EMOTIONS, softmax(self.W @ self.feat(p) + self.b)))

    def predict_x(self, x):
        return softmax(self.W @ x + self.b)

    def update(self, x_mean, target, lr_w=0.004, lr_b=0.03, steps=3):
        t = EMOTIONS.index(target)
        for _ in range(steps):
            g = self.predict_x(x_mean)
            g[t] -= 1.0
            self.W = np.clip(self.W - lr_w * np.outer(g, x_mean), -0.5, 2.5)
            self.b = np.clip(self.b - lr_b * g, -2.0, 2.0)

    def export(self):
        return {"W": self.W.tolist(), "b": self.b.tolist()}


class FocusModel:
    """focus = w . [eyes_open, head_toward_screen, gaze_centred]; weights are corrected by surveys (LMS)."""
    def __init__(self, w=None):
        self.w = np.array(w, dtype=float) if w is not None else np.array([0.3, 0.4, 0.3])

    @staticmethod
    def features(face):
        eye = float(np.clip((face["ear"] - 0.12) / 0.13, 0, 1))
        pose = math.exp(-((face["yaw"] / 25.0) ** 2 + (face["pitch"] / 25.0) ** 2))
        gaze = math.exp(-(((face["gaze"] - 0.5) / 0.15) ** 2))
        return np.array([eye, pose, gaze])

    def score(self, f):
        return float(np.clip(self.w @ f, 0.0, 1.0))

    def update(self, f_mean, true01, lr=0.08):
        err = true01 - self.score(f_mean)
        self.w = np.clip(self.w + lr * err * f_mean, 0.02, 1.0)


# ------------------------------------------------------------------- RL agent
def encode_state(f_b, m_g, fat_b, ph):
    return ((f_b * 3 + m_g) * 3 + fat_b) * 2 + ph


def decode_state(s):
    ph = s % 2; s //= 2
    fat = s % 3; s //= 3
    return s // 3, s % 3, fat, ph          # focus bucket, mood group, fatigue bucket, phone


class SuggestionAgent:
    """Tabular Q-learning. State = (focus level, mood, minutes since break, phone use)."""
    N_S, N_A = 54, len(ACTIONS)

    def __init__(self, Q=None, epsilon=0.15):
        Q = np.array(Q, dtype=float) if Q is not None else None
        if Q is not None and Q.shape == (self.N_S, self.N_A):
            self.Q = Q
        else:
            self.Q = np.array([[self.prior(s, a) for a in range(self.N_A)] for s in range(self.N_S)])
        self.epsilon, self.alpha, self.gamma = epsilon, 0.3, 0.8

    @staticmethod
    def prior(s, a):
        f, m, fat, ph = decode_state(s)
        n = ACTIONS[a][0]
        if n == "keep_going":   return 0.5 if (f == 2 and fat < 2 and ph == 0) else -0.2
        if n == "phone_away":   return 0.6 if ph else -0.3
        if n == "micro_break":  return 0.5 if fat == 2 else (0.2 if f == 0 else -0.1)
        if n == "stretch_walk": return 0.4 if (fat >= 1 and f <= 1) else 0.0
        if n == "breathing":    return 0.5 if (m == 2 and f <= 1) else 0.0
        if n == "water":        return 0.2 if f <= 1 else 0.0
        if n == "easy_task":    return 0.4 if (f == 0 and m == 2) else 0.0
        if n == "sprint":       return 0.4 if (f <= 1 and fat == 0 and ph == 0) else 0.0
        return 0.0

    def choose(self, s):
        if random.random() < self.epsilon:
            return random.randrange(self.N_A)
        return int(np.argmax(self.Q[s]))

    def update(self, s, a, r, s2):
        td = r + self.gamma * self.Q[s2].max() - self.Q[s, a]
        self.Q[s, a] += self.alpha * td
        self.epsilon = max(0.05, self.epsilon * 0.98)


# --------------------------------------------------------------- goal / window
def active_window_title():
    """Title of the foreground window (browser tab title is part of it). Windows only."""
    if platform.system() != "Windows":
        return None
    try:
        import ctypes
        u = ctypes.windll.user32
        hwnd = u.GetForegroundWindow()
        n = u.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(hwnd, buf, n + 1)
        return buf.value
    except Exception:
        return None


def window_relevance(title, settings, last):
    """-> (on_task, reason). A goal keyword always wins; everything else pauses the timer."""
    if title is None:
        return True, "window title unavailable"
    t = title.lower()
    if "statemonitor" in t:
        return last, "monitor window"
    if any(k in t for k in settings["goal_keywords"]):
        return True, "on goal"
    if any(k in t for k in settings["block_keywords"]):
        return False, "distraction site"
    return False, "not related to goal"


def desk_multiplier(ctx):
    if ctx is None:
        return 1.0, "no desk cam"
    if ctx["phone_in_use"]:
        return 0.1, "PHONE IN USE"
    if ctx["phone_visible"]:
        return 0.9, "phone nearby"
    if ctx["work_objects"]:
        return 1.0, "work desk"
    return 1.0, "desk: nothing detected"


# --------------------------------------------------------------- desk camera
class DeskObserver:
    WORK = {"laptop", "keyboard", "mouse", "book"}

    def __init__(self):
        self.det = None
        self.objects, self.hand_boxes, self.last_run = [], [], 0.0
        self.h_use, self.h_vis, self.h_work = deque(maxlen=10), deque(maxlen=10), deque(maxlen=10)
        self._init_detector()
        self.hands = mp.solutions.hands.Hands(max_num_hands=2, min_detection_confidence=0.5,
                                              min_tracking_confidence=0.5)

    def _init_detector(self):
        try:
            if not os.path.exists(DET_PATH):
                os.makedirs(MODEL_DIR, exist_ok=True)
                print("Downloading object-detection model (~4 MB) ...")
                urllib.request.urlretrieve(DET_URL, DET_PATH)
            from mediapipe.tasks import python as mp_python
            from mediapipe.tasks.python import vision
            with open(DET_PATH, "rb") as fh:
                data = fh.read()
            opts = vision.ObjectDetectorOptions(
                base_options=mp_python.BaseOptions(model_asset_buffer=data),
                score_threshold=0.35, max_results=10,
                category_allowlist=["cell phone", "laptop", "keyboard", "mouse", "book", "cup", "bottle"])
            self.det = vision.ObjectDetector.create_from_options(opts)
        except Exception as e:
            print("WARNING: object detector unavailable (only hand tracking will run):", e)

    @staticmethod
    def _overlap(a, b):
        ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
        iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
        area = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        return ix * iy / area

    def observe(self, frame, now):
        h, w = frame.shape[:2]
        if now - self.last_run >= 0.25:
            self.last_run = now
            rgb = np.ascontiguousarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            self.objects = []
            if self.det is not None:
                try:
                    res = self.det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
                    for d in res.detections:
                        c, bb = d.categories[0], d.bounding_box
                        self.objects.append((c.category_name, c.score,
                                             (bb.origin_x, bb.origin_y, bb.origin_x + bb.width,
                                              bb.origin_y + bb.height)))
                except Exception:
                    pass
            self.hand_boxes = []
            hr = self.hands.process(rgb)
            for hl in (hr.multi_hand_landmarks or []):
                xs = [p.x * w for p in hl.landmark]; ys = [p.y * h for p in hl.landmark]
                self.hand_boxes.append((min(xs), min(ys), max(xs), max(ys)))
            phones = [o for o in self.objects if o[0] == "cell phone"]
            self.h_use.append(any(self._overlap(p[2], hb) > 0.15 for p in phones for hb in self.hand_boxes))
            self.h_vis.append(bool(phones))
            self.h_work.append(any(o[0] in self.WORK for o in self.objects))
        return {"phone_in_use": sum(self.h_use) >= 4, "phone_visible": sum(self.h_vis) >= 4,
                "work_objects": sum(self.h_work) >= 4}

    def draw(self, frame):
        for name, score, (x1, y1, x2, y2) in self.objects:
            col = (0, 0, 255) if name == "cell phone" else (0, 200, 0)
            cv2.rectangle(frame, (int(x1), int(y1)), (int(x2), int(y2)), col, 2)
            put(frame, f"{name} {score:.2f}", (int(x1), max(15, int(y1) - 6)), 0.5, col)
        for x1, y1, x2, y2 in self.hand_boxes:
            cv2.rectangle(frame, (int(x1), int(y1)), (int(x2), int(y2)), (255, 200, 0), 1)


def put(img, text, org, scale=0.6, color=(255, 255, 255), thick=1):
    text = text.encode("ascii", "replace").decode()
    cv2.putText(img, text, org, FONT, scale, (0, 0, 0), thick + 2, cv2.LINE_AA)
    cv2.putText(img, text, org, FONT, scale, color, thick, cv2.LINE_AA)


# ------------------------------------------------------------------- session
class Session:
    """All scoring / learning logic (no cameras here, so it can be tested offline)."""
    def __init__(self, settings, saved=None, suggest_minutes=10, log_path=None):
        saved = saved or {}
        self.settings = settings
        self.emo_learner = EmotionLearner(saved.get("emotion"))
        self.focus_model = FocusModel(saved.get("focus_w"))
        self.agent = SuggestionAgent(saved.get("Q"), saved.get("epsilon", 0.15))
        self.suggest_every = suggest_minutes * 60
        self.eval_len = suggest_minutes * 60
        self.hist_age = (2 * suggest_minutes + 12) * 60
        self.hist = deque()                       # (t, rate, focus or None, phone01)
        self.focus_s, self.score, self.timer = 0.5, 0.0, 0.0
        self.on_task, self.reason = True, ""
        self.last_store = 0.0
        self.last_break = time.time()
        self.no_face_since = None
        self.tab_time, self.tab_on = Counter(), {}
        self.t_on = self.t_off = self.t_phone = self.t_away = 0.0
        self.pending, self.suggestion, self.suggestion_t = None, "", 0.0
        self.next_decision = time.time() + self.suggest_every
        self.reset_window()
        self.log_w, self.log_f = None, None
        if log_path:
            new = not os.path.exists(log_path)
            self.log_f = open(log_path, "a", newline="", encoding="utf-8")
            self.log_w = csv.writer(self.log_f)
            if new:
                self.log_w.writerow(["time", "state", "focus", "emotion", "window", "on_task",
                                     "desk", "rate", "score", "timer_s"])

    def reset_window(self):
        self.win_feat, self.win_w = np.zeros(3), 0.0
        self.win_x, self.win_n = np.zeros(len(EMOTIONS)), 0

    def record_emotion(self, adj):
        self.win_x += EmotionLearner.feat(adj)
        self.win_n += 1

    # ---- one time step ------------------------------------------------
    def tick(self, now, dt, face, emo_label, ctx, title):
        present = face is not None
        self.on_task, self.reason = window_relevance(title, self.settings, self.on_task)
        if present:
            f = self.focus_model.features(face)
            raw = self.focus_model.score(f)
            self.focus_s += (1 - math.exp(-dt / 3.0)) * (raw - self.focus_s)
            self.win_feat += f * dt
            self.win_w += dt
            if self.no_face_since and now - self.no_face_since >= 120:
                self.last_break = now                 # came back after >= 2 min away = a break
            self.no_face_since = None
            if face["closed_for"] >= SLEEP_SECONDS:
                state = "sleeping"
            elif face["ear"] < EAR_THRESH:
                state = "drowsy"
            else:
                state = "focused" if self.focus_s >= 0.6 else "distracted"
        else:
            state = "no face"
            self.no_face_since = self.no_face_since or now

        mult, desk_txt = desk_multiplier(ctx)
        phone_use = bool(ctx and ctx["phone_in_use"])
        key = "(this monitor)" if (title and "statemonitor" in title.lower()) else (title or "?")[:60]
        self.tab_time[key] += dt
        self.tab_on[key] = self.on_task
        if not present:
            self.t_away += dt
        elif self.on_task:
            self.t_on += dt
        else:
            self.t_off += dt
        if phone_use:
            self.t_phone += dt
        productive = self.focus_s * mult if (present and self.on_task and state != "sleeping") else 0.0
        penalty = (0.5 if phone_use else 0.0)
        penalty += 0.3 if (present and not self.on_task and self.reason == "distraction site") else 0.0
        penalty += 0.2 if state == "sleeping" else 0.0
        rate = productive - penalty                    # focused-minutes per minute
        self.score += rate * dt / 60.0
        if present and self.on_task:
            self.timer += dt                           # timer pauses when off-task / away

        if now - self.last_store >= 1.0:
            self.last_store = now
            self.hist.append((now, rate, self.focus_s if present else None, 1 if phone_use else 0))
            while self.hist and now - self.hist[0][0] > self.hist_age:
                self.hist.popleft()
            if self.log_w:
                self.log_w.writerow([time.strftime("%H:%M:%S", time.localtime(now)), state,
                                     round(self.focus_s, 3), emo_label, title or "", int(self.on_task),
                                     desk_txt, round(rate, 3), round(self.score, 3), round(self.timer, 1)])
                self.log_f.flush()
        return {"state": state, "focus": self.focus_s, "on_task": self.on_task, "reason": self.reason,
                "desk": desk_txt, "rate": rate}

    # ---- RL ---------------------------------------------------------------
    def rl_state(self, now, emo_label):
        recent = [x for x in self.hist if now - x[0] <= 300]
        foc = [x[2] for x in recent if x[2] is not None]
        fm = float(np.mean(foc)) if foc else 0.5
        f_b = 0 if fm < LOW_FOCUS else (1 if fm < HIGH_FOCUS else 2)
        mins = (now - self.last_break) / 60.0
        fat = 0 if mins < 25 else (1 if mins < 50 else 2)
        ph = 1 if recent and np.mean([x[3] for x in recent]) > 0.2 else 0
        return encode_state(f_b, mood_group(emo_label), fat, ph)

    def maybe_suggest(self, now, emo_label, force=False):
        if self.pending is not None or not (force or now >= self.next_decision):
            return None
        s = self.rl_state(now, emo_label)
        a = self.agent.choose(s)
        _, text, lag = ACTIONS[a]
        past = [x[1] for x in self.hist if now - x[0] <= self.eval_len]
        self.pending = {"s": s, "a": a, "start": now + lag * 60, "end": now + lag * 60 + self.eval_len,
                        "prev": float(np.mean(past)) if past else 0.0, "fb": 0.0}
        self.next_decision = now + self.suggest_every
        self.suggestion, self.suggestion_t = text, now
        return text

    def maybe_learn(self, now, emo_label):
        p = self.pending
        if p is None or now < p["end"]:
            return None
        samples = [x[1] for x in self.hist if p["start"] <= x[0] <= p["end"]]
        nxt = float(np.mean(samples)) if samples else 0.0
        r = 2.0 * (nxt - p["prev"]) + p["fb"]
        s2 = self.rl_state(now, emo_label)
        self.agent.update(p["s"], p["a"], r, s2)
        self.pending = None
        return ACTIONS[p["a"]][0], r

    def feedback(self, helpful):
        if self.pending is not None:
            self.pending["fb"] = 0.5 if helpful else -0.5

    # ---- survey learning ------------------------------------------------------
    def apply_survey(self, rating, mood):
        notes = []
        if self.win_w > 5:
            f_mean = self.win_feat / self.win_w
            before = self.focus_model.score(f_mean)
            true01 = (rating - 1) / 4.0
            self.focus_model.update(f_mean, true01)
            notes.append(f"focus: app said {before:.2f}, you said {true01:.2f} -> "
                         f"new estimate {self.focus_model.score(f_mean):.2f}, weights {np.round(self.focus_model.w, 2)}")
        if self.win_n > 0 and mood in MOOD_TO_CLASS:
            x = self.win_x / self.win_n
            target = MOOD_TO_CLASS[mood]
            t = EMOTIONS.index(target)
            before = self.emo_learner.predict_x(x)
            self.emo_learner.update(x, target)
            after = self.emo_learner.predict_x(x)
            notes.append(f"mood: P({target}) {before[t]:.2f} -> {after[t]:.2f} "
                         f"(app's top guess was '{EMOTIONS[int(np.argmax(before))]}')")
        self.reset_window()
        return notes

    def export(self):
        return {"emotion": self.emo_learner.export(), "focus_w": self.focus_model.w.tolist(),
                "Q": self.agent.Q.tolist(), "epsilon": self.agent.epsilon}


def load_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh)


# ---------------------------------------------------------------------- dialogs
def ask_settings(defaults):
    try:
        import tkinter as tk
    except Exception:
        return defaults
    root = tk.Tk()
    root.title("StateMonitor - goal setup")
    root.attributes("-topmost", True)
    ents = {}
    rows = [("Goal name", "goal", defaults["goal"]),
            ("Related keywords (comma separated; matched against the window / tab title)",
             "goal_keywords", ", ".join(defaults["goal_keywords"])),
            ("Distraction keywords (comma separated)", "block_keywords", ", ".join(defaults["block_keywords"]))]
    for i, (lab, key, val) in enumerate(rows):
        tk.Label(root, text=lab).grid(row=i * 2, column=0, sticky="w", padx=8, pady=(8, 0))
        e = tk.Entry(root, width=100)
        e.insert(0, val)
        e.grid(row=i * 2 + 1, column=0, padx=8)
        ents[key] = e
    out = {}

    def done():
        out["goal"] = ents["goal"].get().strip() or defaults["goal"]
        for k in ("goal_keywords", "block_keywords"):
            out[k] = [x.strip().lower() for x in ents[k].get().split(",") if x.strip()] or defaults[k]
        root.destroy()
    tk.Button(root, text="Start", command=done).grid(row=7, column=0, pady=10)
    root.protocol("WM_DELETE_WINDOW", done)
    root.mainloop()
    return out or defaults


def ask_survey(pred_focus, pred_mood):
    try:
        import tkinter as tk
    except Exception:
        return None
    root = tk.Tk()
    root.title("StateMonitor - check-in")
    root.attributes("-topmost", True)
    tk.Label(root, justify="left", font=("Segoe UI", 10, "bold"),
             text=f"The app thought: focus {pred_focus * 100:.0f}%, mood '{pred_mood}'.\n"
                  "How was it really over the last period?").pack(padx=12, pady=8, anchor="w")
    fv, mv = tk.IntVar(value=3), tk.StringVar(value="neutral")
    tk.Label(root, text="Focus level").pack(anchor="w", padx=12)
    for v, t in [(1, "1 - very distracted"), (2, "2 - distracted"), (3, "3 - so-so"),
                 (4, "4 - focused"), (5, "5 - deeply focused")]:
        tk.Radiobutton(root, text=t, variable=fv, value=v).pack(anchor="w", padx=24)
    tk.Label(root, text="Mood").pack(anchor="w", padx=12, pady=(8, 0))
    for m in MOODS:
        tk.Radiobutton(root, text=m, variable=mv, value=m).pack(anchor="w", padx=24)
    res = {}

    def done():
        res["rating"], res["mood"] = fv.get(), mv.get()
        root.destroy()
    tk.Button(root, text="Submit", command=done).pack(pady=10)
    root.protocol("WM_DELETE_WINDOW", root.destroy)
    root.mainloop()
    return res or None


def notify():
    try:
        import winsound
        winsound.MessageBeep()
    except Exception:
        pass


def open_cam(index):
    if index < 0:
        return None
    backends = [None]
    if platform.system() == "Windows":
        backends = [cv2.CAP_DSHOW, cv2.CAP_MSMF, None]
    elif platform.system() == "Darwin":
        backends = [cv2.CAP_AVFOUNDATION, None]
    for b in backends:
        cap = cv2.VideoCapture(index) if b is None else cv2.VideoCapture(index, b)
        if cap.isOpened():
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            if cap.read()[0]:
                return cap
        cap.release()
    return None


def fmt_t(sec):
    sec = int(sec)
    return f"{sec // 3600:d}:{sec % 3600 // 60:02d}:{sec % 60:02d}"


# ------------------------------------------------------------------------- main
def fmt_ms(sec):
    sec = int(sec)
    return f"{sec // 60:d}:{sec % 60:02d}"


def draw_dashboard(sess, info, title, now, next_survey, width=1280):
    """Bottom strip: current tab, time per tab, totals, suggestion."""
    d = np.full((170, width, 3), 28, np.uint8)
    on = info["on_task"]
    put(d, "CURRENT TAB", (10, 22), 0.5, (150, 150, 150))
    put(d, (title or "?")[:46], (10, 48), 0.6)
    put(d, ("ON TASK" if on else "OFF TASK - timer paused") + f"  ({info['reason']})", (10, 74), 0.55,
        (0, 255, 0) if on else (0, 0, 255))
    put(d, f"Timer {fmt_t(sess.timer)}   Score {sess.score:+.2f}", (10, 108), 0.8, (0, 255, 255), 2)
    put(d, f"Next check-in in {max(0, int(next_survey - now) // 60)} min", (10, 132), 0.5)
    put(d, "c calibrate | x swap cams | s survey | g suggest | y/n | q quit", (10, 160), 0.42, (170, 170, 170))

    put(d, "TIME PER TAB (this session)", (430, 22), 0.5, (150, 150, 150))
    for i, (k, v) in enumerate(sess.tab_time.most_common(5)):
        put(d, f"{fmt_ms(v)}  {k[:40]}", (430, 48 + i * 24), 0.5,
            (0, 255, 0) if sess.tab_on.get(k, True) else (90, 90, 255))

    put(d, "TOTALS", (880, 22), 0.5, (150, 150, 150))
    put(d, f"On task {fmt_t(sess.t_on)}    Off task {fmt_t(sess.t_off)}", (880, 46), 0.5)
    put(d, f"Phone use {fmt_t(sess.t_phone)}    Away {fmt_t(sess.t_away)}", (880, 68), 0.5)
    if sess.suggestion and now - sess.suggestion_t < 180:
        line, y = "", 100
        for wd in sess.suggestion.split():
            if len(line) + len(wd) > 44:
                put(d, line, (880, y), 0.5, (120, 255, 255)); y += 20; line = ""
            line += wd + " "
        put(d, line, (880, y), 0.5, (120, 255, 255))
    return d


def cams_look_same(a, b):
    return (a is not None and b is not None and a.shape == b.shape
            and float(np.mean(cv2.absdiff(a, b))) < 3.0)


def auto_assign(cap1, cap2, seconds=4.0):
    """True if the cameras should be swapped: the camera that sees a face becomes Cam 1."""
    fm = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, max_num_faces=1,
                                         min_detection_confidence=0.5)
    c1 = c2 = n = 0
    t0 = time.time()
    try:
        while time.time() - t0 < seconds:
            r1, a = cap1.read()
            r2, b = cap2.read()
            if not (r1 and r2):
                continue
            n += 1
            if n % 3:
                continue
            c1 += bool(fm.process(cv2.cvtColor(cv2.resize(a, (640, 480)), cv2.COLOR_BGR2RGB)).multi_face_landmarks)
            c2 += bool(fm.process(cv2.cvtColor(cv2.resize(b, (640, 480)), cv2.COLOR_BGR2RGB)).multi_face_landmarks)
    finally:
        fm.close()
    print(f"Face seen by cam1: {c1} times, by cam2: {c2} times.")
    return c2 > c1


def list_cams(n=5):
    print(f"Probing camera indexes 0..{n - 1} (each previews for 3 seconds) ...")
    for i in range(n):
        cap = open_cam(i)
        if cap is None:
            print(f"  index {i}: not available")
            continue
        t0 = time.time()
        while time.time() - t0 < 3:
            ok, fr = cap.read()
            if not ok:
                break
            put(fr, f"Camera index {i}", (10, 35), 1.0, (0, 255, 255), 2)
            cv2.imshow("camera probe", fr)
            cv2.waitKey(1)
        print(f"  index {i}: works ({int(cap.get(3))}x{int(cap.get(4))})")
        cap.release()
    cv2.destroyAllWindows()
    print("Now run:  python state_monitor.py --cam1 <laptop index> --cam2 <external index>")


def run(args):
    if args.reset_learning and os.path.exists(STATE_FILE):
        os.remove(STATE_FILE)
    settings = load_json(SETTINGS_FILE, None)
    if settings is None or args.setup:
        settings = ask_settings({**DEFAULT_SETTINGS, **(settings or {})})
        save_json(SETTINGS_FILE, settings)
    settings = {**DEFAULT_SETTINGS, **settings}
    print("Goal:", settings["goal"])

    if args.swap:
        args.cam1, args.cam2 = args.cam2, args.cam1
    cap1 = open_cam(args.cam1)
    if cap1 is None:
        print("ERROR: could not open cam1 (laptop webcam). Run  python state_monitor.py --list-cams  to see indexes.")
        sys.exit(1)
    cap2 = None if args.no_desk else open_cam(args.cam2)
    if cap2 is None and not args.no_desk:
        print("WARNING: cam2 not found - running without the desk camera. "
              "Run  python state_monitor.py --list-cams  to find its index.")
    if cap2 is not None:
        a1 = a2 = None
        for _ in range(8):
            a1, a2 = cap1.read()[1], cap2.read()[1]
        if cams_look_same(a1, a2):
            print("WARNING: cam1 and cam2 show the SAME picture - they are the same device. "
                  "Use --list-cams, then set --cam1 / --cam2.")
        elif not args.no_auto_assign:
            print("Checking which camera sees your face - sit in front of the laptop and look at the screen ...")
            if auto_assign(cap1, cap2):
                cap1, cap2 = cap2, cap1
                args.cam1, args.cam2 = args.cam2, args.cam1
                print("Swapped: the camera that sees your face is now Cam 1.")
        print(f"Cam1 = index {args.cam1} (face), Cam2 = index {args.cam2} (desk). Press x to swap them any time.")
    desk = DeskObserver() if cap2 is not None else None

    mesh = mp.solutions.face_mesh.FaceMesh(max_num_faces=1, refine_landmarks=True,
                                           min_detection_confidence=0.5, min_tracking_confidence=0.5)
    sess = Session(settings, load_json(STATE_FILE, {}), args.suggest_minutes, LOG_FILE)
    next_survey = time.time() + args.survey_minutes * 60

    emo_hist, label_buf = deque(maxlen=EMO_SMOOTH), deque(maxlen=LABEL_SMOOTH)
    emo_label, avg_p, last_emo = "unknown", None, 0.0
    closed_since, last = None, time.time()
    base_face, base_pose, calib_until, calib_f, calib_p, want_calib = None, None, None, [], [], True
    title = active_window_title()
    if title is None:
        print("NOTE: active-window tracking works on Windows only; timer will assume you are on task.")
    last_title_t = 0.0

    cv2.namedWindow(WIN, cv2.WINDOW_AUTOSIZE)
    cv2.moveWindow(WIN, 10, 10)
    try:
        while True:
            ok1, f1 = cap1.read()
            if not ok1:
                break
            f1 = cv2.resize(f1, (640, 480))
            f2 = None
            if cap2 is not None:
                ok2, f2 = cap2.read()
                f2 = cv2.resize(f2, (640, 480)) if ok2 else None
            now = time.time()
            dt = min(now - last, 1.0)
            last = now
            h, w = f1.shape[:2]

            # ---- cam1: face -------------------------------------------------
            face = None
            out = mesh.process(cv2.cvtColor(f1, cv2.COLOR_BGR2RGB))
            if out.multi_face_landmarks:
                lm = out.multi_face_landmarks[0].landmark
                ear = (eye_aspect_ratio(lm, LEFT_EYE, w, h) + eye_aspect_ratio(lm, RIGHT_EYE, w, h)) / 2
                pitch, yaw = head_pose(lm, w, h)
                gaze = gaze_ratio(lm, w, h)
                metrics = face_metrics(lm, w, h)
                closed_since = (closed_since or now) if ear < EAR_THRESH else None

                if want_calib and calib_until is None:
                    calib_until, calib_f, calib_p, want_calib = now + CALIB_SECONDS, [], [], False
                if calib_until is not None:
                    calib_f.append(metrics); calib_p.append([pitch, yaw, gaze])
                    if now >= calib_until:
                        base_face, base_pose = np.mean(calib_f, axis=0), np.mean(calib_p, axis=0)
                        calib_until = None
                        print("Calibrated.")
                bp = base_pose if base_pose is not None else np.array([0.0, 0.0, 0.5])
                face = {"ear": ear, "pitch": pitch - bp[0], "yaw": yaw - bp[1],
                        "gaze": gaze - bp[2] + 0.5, "closed_for": (now - closed_since) if closed_since else 0.0}

                if now - last_emo >= EMOTION_EVERY_SEC:
                    last_emo = now
                    raw = get_emotions(crop_face(f1, lm, w, h))
                    if raw is not None:
                        adj = adjust_emotions(raw, metrics, base_face)
                        sess.record_emotion(adj)
                        emo_hist.append(sess.emo_learner.apply(adj))
                        avg_p = {k: float(np.mean([e[k] for e in emo_hist])) for k in EMOTIONS}
                        label_buf.append(label_from(avg_p))
                        emo_label = Counter(label_buf).most_common(1)[0][0]
            else:
                closed_since = None

            # ---- cam2: desk + window title -----------------------------------
            ctx = desk.observe(f2, now) if (desk is not None and f2 is not None) else None
            if now - last_title_t >= 0.5:
                title, last_title_t = active_window_title(), now

            info = sess.tick(now, dt, face, emo_label, ctx, title)

            text = sess.maybe_suggest(now, emo_label)
            if text:
                print(f"[suggestion] {text}")
                notify()
            learned = sess.maybe_learn(now, emo_label)
            if learned:
                print(f"[RL] '{learned[0]}' reward {learned[1]:+.3f}")
                save_json(STATE_FILE, sess.export())

            # ---- HUD (cam 1) -------------------------------------------------
            col = (0, 200, 0) if info["state"] == "focused" else (0, 165, 255)
            if info["state"] in ("sleeping", "drowsy"):
                col = (0, 0, 255)
            put(f1, f"{info['state'].upper()}  focus {info['focus'] * 100:.0f}%", (10, 52), 0.8, col, 2)
            put(f1, f"Emotion: {emo_label}", (10, 80), 0.7, (255, 255, 0), 2)
            if avg_p:
                top3 = sorted(avg_p.items(), key=lambda kv: -kv[1])[:3]
                put(f1, "  ".join(f"{k} {v:.2f}" for k, v in top3), (10, 102), 0.5, (180, 255, 180))
            put(f1, f"Desk: {info['desk']}", (10, 124), 0.55,
                (0, 0, 255) if "PHONE IN USE" in info["desk"] else (255, 255, 255))
            if calib_until is not None:
                put(f1, "CALIBRATING: look at your screen, relaxed face", (10, 152), 0.6, (0, 255, 255), 2)
            put(f1, "CAM 1 - INTERNAL (face)", (10, 22), 0.6, (255, 255, 255), 2)

            if f2 is not None:
                desk.draw(f2)
                put(f2, info["desk"], (10, 52), 0.8,
                    (0, 0, 255) if "PHONE IN USE" in info["desk"] else (0, 255, 0), 2)
            else:
                f2 = np.full((480, 640, 3), 40, np.uint8)
                put(f2, "Cam 2 not available", (180, 240), 0.9, (200, 200, 200), 2)
            put(f2, "CAM 2 - EXTERNAL (desk)", (10, 22), 0.6, (255, 255, 255), 2)

            dash = draw_dashboard(sess, info, title, now, next_survey, 1280)
            canvas = np.vstack([np.hstack([f1, f2]), dash])
            if args.scale != 1.0:
                canvas = cv2.resize(canvas, None, fx=args.scale, fy=args.scale)
            cv2.imshow(WIN, canvas)

            # ---- keys -------------------------------------------------------------
            key = cv2.waitKey(1) & 0xFF
            if key == ord("q"):
                break
            if key == ord("x") and cap2 is not None:
                cap1, cap2 = cap2, cap1
                closed_since = None
                print("Swapped cameras.")
            if key == ord("c"):
                want_calib, calib_until = True, None
            if key == ord("g"):
                text = sess.maybe_suggest(now, emo_label, force=True)
                if text:
                    print(f"[suggestion] {text}")
            if key == ord("y"):
                sess.feedback(True); print("Thanks - marked helpful.")
            if key == ord("n"):
                sess.feedback(False); print("Thanks - marked not helpful.")

            if key == ord("s") or now >= next_survey:
                res = ask_survey(info["focus"], emo_label)
                if res:
                    for n in sess.apply_survey(res["rating"], res["mood"]):
                        print("[survey]", n)
                    save_json(STATE_FILE, sess.export())
                next_survey = time.time() + args.survey_minutes * 60
                last = time.time()
                for cap in (cap1, cap2):
                    if cap is not None:
                        for _ in range(5):
                            cap.grab()
    finally:
        save_json(STATE_FILE, sess.export())
        print(f"\nSession done: on-task time {fmt_t(sess.timer)}, cumulative score {sess.score:+.2f} focused-minutes.")
        cap1.release()
        if cap2 is not None:
            cap2.release()
        mesh.close()
        cv2.destroyAllWindows()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cam1", type=int, default=0, help="laptop webcam index")
    ap.add_argument("--cam2", type=int, default=1, help="external webcam index")
    ap.add_argument("--no-auto-assign", action="store_true", help="do not auto-detect which camera sees your face")
    ap.add_argument("--swap", action="store_true", help="swap cam1 and cam2")
    ap.add_argument("--list-cams", action="store_true", help="preview camera indexes 0-4 and exit")
    ap.add_argument("--scale", type=float, default=0.8, help="window size factor (0.6 for small screens)")
    ap.add_argument("--no-desk", action="store_true", help="run without the desk camera")
    ap.add_argument("--survey-minutes", type=float, default=45)
    ap.add_argument("--suggest-minutes", type=float, default=10)
    ap.add_argument("--setup", action="store_true", help="re-open the goal/keywords dialog")
    ap.add_argument("--reset-learning", action="store_true", help="forget everything learned so far")
    args = ap.parse_args()
    if args.list_cams:
        list_cams()
        return
    run(args)


if __name__ == "__main__":
    main()