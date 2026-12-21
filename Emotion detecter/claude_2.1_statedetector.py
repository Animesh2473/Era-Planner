"""
StateMonitor v4  -  two cameras that cooperate + goal-aware timer + survey learning + RL suggestions

Cam 1 (laptop webcam)  : face -> focus, sleepiness, emotion  (+ sees phones held up near your face)
Cam 2 (external webcam): desk  -> phone / hands / keyboard   (+ tells "left the desk" from "looking away")
Active window title    : app + browser tab are classified productive / neutral / distracting
Survey (every 45 min)  : you say how you really felt -> the model weights are corrected
RL (Q-learning)        : learns which suggestion raises your cumulative score

What the two cameras do TOGETHER (v4)
  * Face is verified by a second, independent face detector -> no more "80% focus" when nobody is there.
  * Nobody at the screen AND no hands / person on either camera  -> AWAY  (focus 0%).
  * No face but hands / person seen                              -> OFF-SCREEN (focus 0%, you are there but
                                                                    not looking at the screen).
  * Phone-in-use = phone held in a hand (either camera)
                   OR phone visible + you look down for 2+ s + no keyboard/mouse input for 5+ s.
  * Keyboard mistaken for a phone is filtered out by: shape check, overlap with a detected keyboard,
    competing object classes (remote, tv ...), "you are typing right now" check (Windows), and a manual
    key  k  that teaches the app "that box is not a phone" (saved per camera).

Run:   python state_monitor.py                (cam1 = 0, cam2 = 1)
       python state_monitor.py --cam1 0 --cam2 1
       python state_monitor.py --no-desk      (laptop webcam only)
       python state_monitor.py --list-cams
       python state_monitor.py --setup        (change goal / keywords)
       python state_monitor.py --survey-minutes 1 --suggest-minutes 2   (quick test)
Keys:  c = recalibrate   s = survey now   g = suggestion now   x = swap cams
       p / d / o = label current activity productive / distracting / other
       k = "the red PHONE box is NOT a phone" (keyboard etc.)
       y / n = was the last suggestion helpful?   q = quit
"""
import argparse, csv, json, math, os, platform, random, re, sys, time, urllib.request
from collections import Counter, deque

import cv2
import numpy as np
import mediapipe as mp

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATE_FILE = os.path.join(BASE_DIR, "monitor_state.json")
SETTINGS_FILE = os.path.join(BASE_DIR, "monitor_settings.json")
LOG_FILE = os.path.join(BASE_DIR, "activity_log.csv")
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

# presence / ghost-face protection
FACE_MIN_W, FACE_MIN_H = 0.12, 0.15       # face must fill at least this part of the frame
FACE_DET_CONF = 0.6                        # independent face detector must agree
AWAY_AFTER_SEC = 1.0                       # no face for this long -> focus forced to 0

# phone-vs-keyboard protection
PHONE_MIN_SCORE = 0.35                     # candidate must reach this score to be considered at all
PHONE_VIS_SCORE = 0.35                     # a phone NOT in a hand must reach this to count as "visible"
PHONE_LIKE = ("cell phone", "remote")      # the detector often calls a phone a "remote"
PHONE_ASPECT = (1.0, 7.0)                  # a phone lying flat is seen edge-on as a thin, wide box
MOUSE_VOTES_TO_LEARN = 6                   # times a hand-covered 'phone' moved with the cursor -> it is the mouse
MOUSE_ACTIVE_SEC = 1.5                     # cursor moved this recently = mouse is in use
PHONE_MAX_AREA, PHONE_MIN_AREA = 0.15, 0.002   # fraction of the frame
KB_IOU, IGNORE_IOU = 0.30, 0.30            # overlap with a keyboard / with a zone you marked with  k
TYPING_VETO_SEC = 1.5                      # keyboard/mouse used this recently -> not using a phone
LOOK_DOWN_DEG, LOOK_DOWN_SEC, QUIET_INPUT_SEC = 20.0, 2.0, 5.0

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


def face_is_real(lm, det_result):
    """Reject ghost tracking: the face must be big enough AND an independent face detector must agree."""
    xs = [p.x for p in lm]; ys = [p.y for p in lm]
    if (max(xs) - min(xs)) < FACE_MIN_W or (max(ys) - min(ys)) < FACE_MIN_H:
        return False
    dets = getattr(det_result, "detections", None)
    if not dets:
        return False
    return dets[0].score[0] >= FACE_DET_CONF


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


# --------------------------------------------------------------- activity analysis
BROWSERS = {"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "arc.exe"}
STOP = set("the and for with from this that your you are was how what why new tab com www http https "
           "google chrome microsoft edge firefox mozilla untitled page and not but all can audio playing "
           "person profile".split())
QUIET = {"new tab", "untitled", "start", "settings", "file explorer", "this pc", "downloads",
         "desktop", "task manager", "program manager", "search", ""}
ASK_AFTER_SEC = 45
LABEL_COL = {"productive": (0, 255, 0), "neutral": (0, 220, 255), "distracting": (80, 80, 255)}

PRIOR = {}
for _w, _words in [
    (3.0, "pycharm vscode jupyter colab stackoverflow nptel coursera udemy edx leetcode hackerrank kaggle "
          "arxiv opencv tensorflow pytorch mediapipe deepface overflow"),
    (2.0, "tutorial tutorials lecture lectures lesson lessons course courses programming coding python "
          "algorithm algorithms math maths mathematics calculus algebra physics chemistry biology "
          "documentation github numpy pandas sklearn syllabus homework assignment engineering"),
    (1.5, "learn learning explained explanation beginner beginners fundamentals basics concepts "
          "introduction intro derivation theorem proof exam revision notes research paper journal"),
    (1.0, "guide class study science data machine neural network java javascript sql linux html css "
          "react docs pdf project interview university college"),
    (-3.0, "instagram reels tiktok netflix hotstar snapchat gameplay gaming minecraft pubg bgmi valorant "
           "fortnite spotify jiosaavn gaana flipkart myntra anime"),
    (-2.5, "music song songs lyrics lyrical remix mashup karaoke feat playlist jukebox trailer movie movies "
           "episode funny comedy meme memes prank asmr shorts vlog viral bollywood gossip cricket ipl "
           "facebook twitter whatsapp reddit shopping"),
    (-1.5, "reaction highlights live stream dance romantic celebrity trending game games discord telegram "
           "deals sale film series season"),
    (-0.5, "youtube official mix podcast prime amazon"),
]:
    for _t in _words.split():
        PRIOR[_t] = _w
for _app, _w in {"pycharm64.exe": 3, "pycharm.exe": 3, "code.exe": 3, "idea64.exe": 3, "devenv.exe": 3,
                 "spyder.exe": 3, "matlab.exe": 3, "anki.exe": 3, "winword.exe": 2.5, "excel.exe": 2.5,
                 "powerpnt.exe": 2.5, "acrobat.exe": 2, "acrord32.exe": 2, "sumatrapdf.exe": 2,
                 "notepad++.exe": 2, "windowsterminal.exe": 2, "cmd.exe": 1.5, "powershell.exe": 1.5,
                 "python.exe": 2, "pythonw.exe": 2, "onenote.exe": 2, "obsidian.exe": 2, "notion.exe": 2,
                 "spotify.exe": -3, "steam.exe": -3, "steamwebhelper.exe": -3, "epicgameslauncher.exe": -3,
                 "netflix.exe": -3, "applemusic.exe": -3, "discord.exe": -2, "whatsapp.exe": -2.5,
                 "whatsapp.root.exe": -2.5, "telegram.exe": -2, "vlc.exe": -1, "wmplayer.exe": -1.5}.items():
    PRIOR["app:" + _app] = _w


def split_title(title, app=""):
    """Chrome title -> just the page / video title.
    '(3) Song name - YouTube - Audio playing - Google Chrome - Person 1'  ->  'Song name - YouTube'"""
    t = title or ""
    t = re.sub(r"\s[-\u2013\u2014|]\s(Google Chrome|Microsoft.{0,2}Edge|Mozilla Firefox|Brave|Opera|Vivaldi).*$",
               "", t, flags=re.I)
    t = re.sub(r"\s[-\u2013\u2014]\s(Audio playing|Camera recording|Sharing your screen|Memory usage.*)$",
               "", t, flags=re.I)
    t = re.sub(r"^\(\d+\)\s*", "", t)
    return t.strip()


class ActivityClassifier:
    """productive / neutral / distracting from app + tab title. Learns from your p / d / o answers."""
    def __init__(self, saved=None):
        saved = saved or {}
        self.w = dict(saved.get("w", {}))
        self.override = dict(saved.get("override", {}))

    @staticmethod
    def tokens(app, tab):
        toks = {t for t in re.findall(r"\w+", tab.lower()) if len(t) >= 3 and not t.isdigit()}
        toks -= STOP
        if app and app not in BROWSERS:
            toks.add("app:" + app)
        return toks

    @staticmethod
    def ckey(app, tab):
        return f"{app}|{tab.lower()}"[:160]

    def classify(self, app, tab, settings):
        ck = self.ckey(app, tab)
        if ck in self.override:
            return self.override[ck], "your label", 0.0, ck
        low = tab.lower()
        contrib = {}
        for t in self.tokens(app, tab):
            v = PRIOR.get(t, 0.0) + self.w.get(t, 0.0)
            if v:
                contrib[t] = v
        for k in settings.get("goal_keywords", []):
            if k and k in low:
                contrib["goal:" + k] = 1.5
        for k in settings.get("block_keywords", []):
            if k and k in low:
                contrib["block:" + k] = -1.5
        score = float(np.clip(sum(contrib.values()), -6, 6))
        label = "productive" if score >= 1.0 else ("distracting" if score <= -1.0 else "neutral")
        top = sorted(contrib.items(), key=lambda kv: -abs(kv[1]))[:3]
        names = []
        for t, _ in top:
            n = re.sub(r"^(app|goal|block):", "", t)
            if n not in names:
                names.append(n)
        why = ", ".join(names) or "no clue yet"
        return label, why, score, ck

    def teach(self, app, tab, label):
        y = {"productive": 1.0, "distracting": -1.0, "neutral": 0.0}[label]
        self.override[self.ckey(app, tab)] = label
        for t in self.tokens(app, tab):
            if y == 0.0:
                self.w[t] = self.w.get(t, 0.0) * 0.5
            else:
                step = 0.2 if t == "youtube" else 0.8
                self.w[t] = float(np.clip(self.w.get(t, 0.0) + step * y, -3.0, 3.0))

    def export(self):
        return {"w": self.w, "override": self.override}


_WIN = {}


def foreground_window():
    """(exe name, window title) of the foreground window, or (None, None). Windows only."""
    if platform.system() != "Windows":
        return None, None
    try:
        import ctypes
        from ctypes import wintypes
        if not _WIN:
            u, k = ctypes.windll.user32, ctypes.windll.kernel32
            u.GetForegroundWindow.restype = wintypes.HWND
            u.GetWindowTextLengthW.argtypes = [wintypes.HWND]
            u.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
            u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
            k.OpenProcess.restype = wintypes.HANDLE
            k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            k.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                     ctypes.POINTER(wintypes.DWORD)]
            k.CloseHandle.argtypes = [wintypes.HANDLE]
            _WIN.update(u=u, k=k)
        u, k = _WIN["u"], _WIN["k"]
        hwnd = u.GetForegroundWindow()
        n = u.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(hwnd, buf, n + 1)
        pid = wintypes.DWORD()
        u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        app = ""
        h = k.OpenProcess(0x1000, False, pid.value)          # PROCESS_QUERY_LIMITED_INFORMATION
        if h:
            size = wintypes.DWORD(1024)
            pb = ctypes.create_unicode_buffer(1024)
            if k.QueryFullProcessImageNameW(h, 0, pb, ctypes.byref(size)):
                app = os.path.basename(pb.value).lower()
            k.CloseHandle(h)
        return app, buf.value
    except Exception:
        return None, None


def input_idle_seconds():
    """Seconds since the last keyboard / mouse input (Windows). None if unknown."""
    if platform.system() != "Windows":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]
        info = LASTINPUTINFO()
        info.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
            return None
        ctypes.windll.kernel32.GetTickCount.restype = wintypes.DWORD
        tick = ctypes.windll.kernel32.GetTickCount()
        return ((tick - info.dwTime) & 0xFFFFFFFF) / 1000.0
    except Exception:
        return None


def cursor_pos():
    """(x, y) of the mouse cursor (Windows) or None."""
    if platform.system() != "Windows":
        return None
    try:
        import ctypes
        from ctypes import wintypes
        p = wintypes.POINT()
        if ctypes.windll.user32.GetCursorPos(ctypes.byref(p)):
            return p.x, p.y
    except Exception:
        pass
    return None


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


# ------------------------------------------------- object / hand observer (one per camera)
OBJ_CLASSES = ["cell phone", "laptop", "keyboard", "mouse", "book", "cup", "bottle",
               "remote", "tv", "person"]          # competing classes stop keyboards turning into "phones"


def build_detector():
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
            score_threshold=0.30, max_results=15, category_allowlist=OBJ_CLASSES)
        return vision.ObjectDetector.create_from_options(opts)
    except Exception as e:
        print("WARNING: object detector unavailable (only hand tracking will run):", e)
        return None


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


class ObjectObserver:
    """Looks for phones / hands / desk objects in ONE camera. Used for both cameras."""
    WORK = {"laptop", "keyboard", "mouse", "book"}

    def __init__(self, name, det, zones=None, period=0.3):
        self.name, self.det, self.period = name, det, period
        self.zones = [list(z) for z in (zones or [])]      # normalised boxes you marked as "not a phone"
        self.objects, self.hand_boxes, self.raw_phones = [], [], []
        self.kb_zones = []                                  # (box, time) keyboards seen in the last 10 s
        self.size = (640, 480)
        self.mouse_active, self.votes = False, 0
        self.last_run = 0.0
        self.h_use, self.h_vis, self.h_work = deque(maxlen=10), deque(maxlen=10), deque(maxlen=10)
        self.h_hand, self.h_person = deque(maxlen=10), deque(maxlen=10)
        self.hands = mp.solutions.hands.Hands(max_num_hands=2, min_detection_confidence=0.5,
                                              min_tracking_confidence=0.5)

    @staticmethod
    def _overlap(a, b):
        ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
        iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
        area = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        return ix * iy / area

    def _phone_ok(self, box, score, now):
        """'ok' if this box may be a phone, else the reason it was rejected (shown on screen)."""
        w, h = self.size
        if score < PHONE_MIN_SCORE:
            return "low score"
        bw, bh = box[2] - box[0], box[3] - box[1]
        if bw <= 0 or bh <= 0:
            return "shape"
        ar = max(bw, bh) / min(bw, bh)
        if not (PHONE_ASPECT[0] <= ar <= PHONE_ASPECT[1]):
            return "shape"
        frac = bw * bh / float(w * h)
        if frac > PHONE_MAX_AREA or frac < PHONE_MIN_AREA:
            return "size"
        if any(iou(box, kb) > KB_IOU for kb, _ in self.kb_zones):
            return "keyboard"
        nb = (box[0] / w, box[1] / h, box[2] / w, box[3] / h)
        if any(iou(nb, z) > IGNORE_IOU for z in self.zones):
            return "ignored zone"
        return "ok"

    def _vote_mouse(self, box):
        """A hand-covered 'phone' while the cursor is moving is the mouse. After a few votes, remember its spot."""
        self.votes += 1
        if self.votes >= MOUSE_VOTES_TO_LEARN:
            self.votes = 0
            w, h = self.size
            self.zones.append([box[0] / w, box[1] / h, box[2] / w, box[3] / h])
            self.zones = self.zones[-12:]
            print(f"[learned] {self.name}: a 'phone' that moves with your cursor is your mouse - ignoring that spot.")

    def mark_not_phone(self):
        """Key k: remember every phone box currently on screen as 'not a phone' for this camera."""
        w, h = self.size
        n = 0
        for b in self.raw_phones:
            self.zones.append([b[0] / w, b[1] / h, b[2] / w, b[3] / h])
            n += 1
        self.zones = self.zones[-12:]
        self.h_use.clear(); self.h_vis.clear()
        return n

    def observe(self, frame, now):
        h, w = frame.shape[:2]
        self.size = (w, h)
        if now - self.last_run >= self.period:
            self.last_run = now
            rgb = np.ascontiguousarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            raw = []
            if self.det is not None:
                try:
                    res = self.det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
                    for d in res.detections:
                        c, bb = d.categories[0], d.bounding_box
                        raw.append((c.category_name, c.score,
                                    (bb.origin_x, bb.origin_y, bb.origin_x + bb.width, bb.origin_y + bb.height)))
                except Exception:
                    pass
            self.hand_boxes = []
            hr = self.hands.process(rgb)
            for hl in (hr.multi_hand_landmarks or []):
                xs = [p.x * w for p in hl.landmark]; ys = [p.y * h for p in hl.landmark]
                self.hand_boxes.append((min(xs), min(ys), max(xs), max(ys)))
            self.kb_zones = [(bx, t) for bx, t in self.kb_zones if now - t < 10.0]
            for n, sc, bx in raw:
                if n in ("keyboard", "mouse") and sc >= 0.3:       # keyboards AND mice are never phones
                    self.kb_zones.append((bx, now))
            self.raw_phones = [bx for n, sc, bx in raw if n in PHONE_LIKE]
            self.objects, phones = [], []
            for n, sc, bx in raw:
                st = ""
                if n in PHONE_LIKE:
                    st = self._phone_ok(bx, sc, now)
                    if (st == "ok" and self.mouse_active
                            and any(self._overlap(bx, hb) > 0.10 for hb in self.hand_boxes)):
                        st = "mouse"                               # hand on it while the cursor moves
                        self._vote_mouse(bx)
                    if st == "ok":
                        phones.append((bx, sc))
                self.objects.append((n, sc, bx, st))
            in_hand = any(self._overlap(p, hb) > 0.10 for p, _ in phones for hb in self.hand_boxes)
            self.h_use.append(in_hand)
            self.h_vis.append(in_hand or any(sc >= PHONE_VIS_SCORE for _, sc in phones))
            self.h_work.append(any(o[0] in self.WORK for o in self.objects))
            self.h_hand.append(bool(self.hand_boxes))
            self.h_person.append(any(o[0] == "person" and o[1] >= 0.5 for o in self.objects))
        return {"phone_in_use": sum(self.h_use) >= 3, "phone_visible": sum(self.h_vis) >= 3,
                "work_objects": sum(self.h_work) >= 4, "hands": sum(self.h_hand) >= 3,
                "person": sum(self.h_person) >= 4}

    def draw(self, frame):
        for name, score, (x1, y1, x2, y2), st in self.objects:
            if name == "person":
                continue
            if name in PHONE_LIKE:
                ok = st == "ok"
                col = (0, 0, 255) if ok else (130, 130, 130)
                label = f"PHONE {score:.2f}" if ok else f"{name}? {score:.2f} ({st})"
            else:
                col, label = (0, 200, 0), f"{name} {score:.2f}"
            cv2.rectangle(frame, (int(x1), int(y1)), (int(x2), int(y2)), col, 2)
            put(frame, label, (int(x1), max(15, int(y1) - 6)), 0.5, col)
        for x1, y1, x2, y2 in self.hand_boxes:
            cv2.rectangle(frame, (int(x1), int(y1)), (int(x2), int(y2)), (255, 200, 0), 1)


class CameraFusion:
    """Combines both cameras + head pose + keyboard/mouse activity into ONE desk context."""
    def __init__(self):
        self.down_since = None

    def update(self, now, c1, c2, face, idle):
        cams = [c for c in (c1, c2) if c]
        if not cams:
            return None
        phone_vis = any(c["phone_visible"] for c in cams)
        in_hand = any(c["phone_in_use"] for c in cams)       # phone held in a hand, seen by either cam

        down = face is not None and abs(face["pitch"]) > LOOK_DOWN_DEG
        if down:
            self.down_since = self.down_since or now
        else:
            self.down_since = None
        down_long = self.down_since is not None and now - self.down_since >= LOOK_DOWN_SEC

        # phone lying near you + you keep looking down + you are not typing/clicking -> you are on the phone
        quiet = idle is not None and idle >= QUIET_INPUT_SEC
        in_use = in_hand or (phone_vis and down_long and quiet)
        if idle is not None and idle < TYPING_VETO_SEC:       # you are typing / clicking right now
            in_use = False
        return {"phone_in_use": in_use, "phone_visible": phone_vis or in_use,
                "work_objects": any(c["work_objects"] for c in cams),
                "presence": any(c["hands"] or c["person"] for c in cams),   # a body is at the desk
                "idle": idle}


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
        self.classifier = ActivityClassifier(saved.get("activity"))
        self.emo_learner = EmotionLearner(saved.get("emotion"))
        self.focus_model = FocusModel(saved.get("focus_w"))
        self.agent = SuggestionAgent(saved.get("Q"), saved.get("epsilon", 0.15))
        self.suggest_every = suggest_minutes * 60
        self.eval_len = suggest_minutes * 60
        self.hist_age = (2 * suggest_minutes + 12) * 60
        self.hist = deque()                       # (t, rate, focus or None, phone01)
        self.focus_s, self.score, self.timer = 0.0, 0.0, 0.0
        self.label, self.reason, self.on_task = "neutral", "", False
        self.last_real, self.dwell_key, self.dwell_s = None, None, 0.0
        self.asked, self.ask, self.ask_t = set(), None, 0.0
        self.last_store = 0.0
        self.last_break = time.time()
        self.lost_since = None                    # face missing since (any reason)
        self.away_since = None                    # truly away (no body on any camera) since
        self.tab_time, self.tab_label, self.act_stat = Counter(), {}, {}
        self.t_prod = self.t_neut = self.t_dist = self.t_phone = self.t_away = 0.0
        self.pending, self.suggestion, self.suggestion_t = None, "", 0.0
        self.next_decision = time.time() + self.suggest_every
        self.reset_window()
        self.log_w, self.log_f = None, None
        if log_path:
            new = not os.path.exists(log_path)
            self.log_f = open(log_path, "a", newline="", encoding="utf-8")
            self.log_w = csv.writer(self.log_f)
            if new:
                self.log_w.writerow(["time", "state", "focus", "emotion", "app", "tab", "label",
                                     "desk", "rate", "score", "timer_s"])

    def reset_window(self):
        self.win_feat, self.win_w = np.zeros(3), 0.0
        self.win_x, self.win_n = np.zeros(len(EMOTIONS)), 0

    def record_emotion(self, adj):
        self.win_x += EmotionLearner.feat(adj)
        self.win_n += 1

    # ---- one time step ------------------------------------------------
    def tick(self, now, dt, face, emo_label, ctx, act):
        """act = {"app", "title", "tab"} of the foreground window, or None if unavailable."""
        present = face is not None

        # ---- what is on the screen? -----------------------------------------
        if act is None:
            self.label, self.reason, key = "productive", "window tracking unavailable", "?"
            app = tab = ""
        elif "statemonitor" in (act["title"] or "").lower():       # looking at this monitor: keep last label
            key = "(this monitor)"
            app, tab = (self.last_real["app"], self.last_real["tab"]) if self.last_real else ("", "")
        else:
            app, tab = act["app"], act["tab"]
            self.label, why, _, ck = self.classifier.classify(app, tab, self.settings)
            self.reason = f"{self.label}: {why}"
            key = f"{app.replace('.exe', '')} | {tab}"[:60]
            self.last_real = {"app": app, "tab": tab, "key": key, "ckey": ck}
            if key == self.dwell_key:
                self.dwell_s += dt if present else 0.0
            else:
                self.dwell_key, self.dwell_s = key, 0.0
            if (self.label == "neutral" and tab.strip().lower() not in QUIET and self.dwell_s >= ASK_AFTER_SEC
                    and ck not in self.asked and ck not in self.classifier.override and self.ask is None):
                self.ask, self.ask_t = dict(self.last_real), now      # ask the user what this is
                self.asked.add(ck)
            if self.ask and self.ask["ckey"] != ck:
                self.ask = None
        if self.ask and now - self.ask_t > 120:
            self.ask = None
        self.on_task = self.label == "productive"

        # ---- the person ----------------------------------------------------------
        body_here = bool(ctx and ctx.get("presence"))
        if present:
            f = self.focus_model.features(face)
            raw = self.focus_model.score(f)
            self.focus_s += (1 - math.exp(-dt / 3.0)) * (raw - self.focus_s)
            self.win_feat += f * dt
            self.win_w += dt
            if self.away_since and now - self.away_since >= 120:
                self.last_break = now                 # came back after >= 2 min away = a break
            self.lost_since = self.away_since = None
            if face["closed_for"] >= SLEEP_SECONDS:
                state = "sleeping"
            elif face["ear"] < EAR_THRESH:
                state = "drowsy"
            else:
                state = "focused" if self.focus_s >= 0.6 else "distracted"
        else:
            # no verified face. Cam 2 decides: a body at the desk = "off-screen", nobody = "away".
            state = "off-screen" if body_here else "away"
            self.lost_since = self.lost_since or now
            self.away_since = None if body_here else (self.away_since or now)
            if now - self.lost_since > AWAY_AFTER_SEC:
                self.focus_s = 0.0
            else:
                self.focus_s *= math.exp(-dt / 0.3)

        mult, desk_txt = desk_multiplier(ctx)
        phone_use = bool(ctx and ctx["phone_in_use"])
        self.tab_time[key] += dt
        self.tab_label[key] = self.label
        if present:
            st = self.act_stat.setdefault(key, [0.0, 0.0])
            st[0] += dt
            st[1] += self.focus_s * dt
        if state == "away":
            self.t_away += dt
        elif not present:
            self.t_neut += dt                         # at the desk but not looking at the screen
        elif self.label == "productive":
            self.t_prod += dt
        elif self.label == "distracting":
            self.t_dist += dt
        else:
            self.t_neut += dt
        if phone_use:
            self.t_phone += dt

        productive = self.focus_s * mult if (present and self.on_task and state != "sleeping") else 0.0
        penalty = 0.5 if phone_use else 0.0
        penalty += 0.3 if (present and self.label == "distracting") else 0.0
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
                                     round(self.focus_s, 3), emo_label, app, tab, self.label,
                                     desk_txt, round(rate, 3), round(self.score, 3), round(self.timer, 1)])
                self.log_f.flush()
        return {"state": state, "focus": self.focus_s if present else 0.0, "on_task": self.on_task,
                "label": self.label, "reason": self.reason, "desk": desk_txt, "rate": rate,
                "app": app, "tab": tab, "present": present}

    def label_current(self, label):
        """User pressed p / d / o: teach the classifier about the last real activity."""
        a = self.last_real
        if not a:
            return None
        self.classifier.teach(a["app"], a["tab"], label)
        self.ask = None
        return a

    def report(self):
        out = [f"Productive {fmt_t(self.t_prod)} | Neutral {fmt_t(self.t_neut)} | "
               f"Distracting {fmt_t(self.t_dist)} | Away {fmt_t(self.t_away)} | Phone {fmt_t(self.t_phone)}"]
        dist = sorted(((v, k) for k, v in self.tab_time.items() if self.tab_label.get(k) == "distracting"),
                      reverse=True)[:5]
        if dist:
            out.append("Top distractions: " + "; ".join(f"{k} ({fmt_ms(v)})" for v, k in dist))
        good = sorted(((st[1] / st[0], k) for k, st in self.act_stat.items()
                       if st[0] >= 60 and self.tab_label.get(k) == "productive"), reverse=True)[:3]
        if good:
            out.append("Best focus on: " + "; ".join(f"{k} ({f * 100:.0f}%)" for f, k in good))
        return out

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
        return {"emotion": self.emo_learner.export(), "activity": self.classifier.export(),
                "focus_w": self.focus_model.w.tolist(),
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


def fmt_ms(sec):
    sec = int(sec)
    return f"{sec // 60:d}:{sec % 60:02d}"


def draw_dashboard(sess, info, now, next_survey, width=1280):
    """Bottom strip: current app > tab with its class, time per activity, totals, prompts."""
    d = np.full((190, width, 3), 28, np.uint8)
    lab = info["label"]
    col = LABEL_COL[lab]
    put(d, "CURRENT  (app > tab)", (10, 22), 0.5, (150, 150, 150))
    put(d, f"{(info['app'].replace('.exe', '') or '?')} > {info['tab'][:34]}", (10, 48), 0.6)
    status = {"productive": "PRODUCTIVE - counting", "neutral": "NEUTRAL - timer paused",
              "distracting": "DISTRACTING - timer paused"}[lab]
    put(d, status, (10, 72), 0.6, col, 2)
    put(d, info["reason"].split(": ", 1)[-1][:46], (10, 92), 0.45, (170, 170, 170))
    put(d, f"Timer {fmt_t(sess.timer)}   Score {sess.score:+.2f}", (10, 126), 0.8, (0, 255, 255), 2)
    put(d, f"Next check-in in {max(0, int(next_survey - now) // 60)} min", (10, 150), 0.5)

    put(d, "TIME PER ACTIVITY (this session)", (430, 22), 0.5, (150, 150, 150))
    for i, (k, v) in enumerate(sess.tab_time.most_common(5)):
        put(d, f"{fmt_ms(v)}  {k[:40]}", (430, 48 + i * 24), 0.5, LABEL_COL[sess.tab_label.get(k, "neutral")])

    put(d, "TOTALS", (880, 22), 0.5, (150, 150, 150))
    put(d, f"Productive {fmt_t(sess.t_prod)}   Neutral {fmt_t(sess.t_neut)}", (880, 44), 0.5, (0, 255, 0))
    put(d, f"Distracting {fmt_t(sess.t_dist)}   Away {fmt_t(sess.t_away)}", (880, 64), 0.5, (90, 90, 255))
    put(d, f"Phone use {fmt_t(sess.t_phone)}", (880, 84), 0.5)
    if sess.ask:
        put(d, "NEW ACTIVITY - what is it?", (880, 110), 0.55, (0, 165, 255), 2)
        put(d, f"{sess.ask['app'].replace('.exe', '')} > {sess.ask['tab'][:30]}", (880, 130), 0.5)
        put(d, "p productive   d distraction   o other", (880, 150), 0.5, (0, 165, 255))
    elif sess.suggestion and now - sess.suggestion_t < 180:
        line, y = "", 112
        for wd in sess.suggestion.split():
            if len(line) + len(wd) > 44:
                put(d, line, (880, y), 0.5, (120, 255, 255)); y += 20; line = ""
            line += wd + " "
        put(d, line, (880, y), 0.5, (120, 255, 255))
    put(d, "p/d/o label activity | k not-a-phone | x swap cams | c calibrate | s survey | g suggest | y/n | q quit",
        (10, 182), 0.42, (170, 170, 170))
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


# ------------------------------------------------------------------------- main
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

    saved = load_json(STATE_FILE, {})
    zones = saved.get("ignore_zones", {})
    det = build_detector()                                  # one detector shared by both cameras
    idx1, idx2 = args.cam1, args.cam2
    obs1 = ObjectObserver("cam1", det, zones.get(str(idx1)))
    obs2 = ObjectObserver("cam2", det, zones.get(str(idx2))) if cap2 is not None else None
    if obs2 is not None:
        obs2.last_run = time.time() + 0.15                  # stagger the two detectors
    fusion = CameraFusion()

    mesh = mp.solutions.face_mesh.FaceMesh(max_num_faces=1, refine_landmarks=True,
                                           min_detection_confidence=0.5, min_tracking_confidence=0.7)
    fd = mp.solutions.face_detection.FaceDetection(model_selection=0, min_detection_confidence=FACE_DET_CONF)
    sess = Session(settings, saved, args.suggest_minutes, LOG_FILE)
    next_survey = time.time() + args.survey_minutes * 60

    def save_all():
        data = sess.export()
        z = {str(idx1): obs1.zones}
        if obs2 is not None:
            z[str(idx2)] = obs2.zones
        data["ignore_zones"] = {**zones, **z}
        save_json(STATE_FILE, data)

    emo_hist, label_buf = deque(maxlen=EMO_SMOOTH), deque(maxlen=LABEL_SMOOTH)
    emo_label, avg_p, last_emo = "unknown", None, 0.0
    closed_since, last = None, time.time()
    base_face, base_pose, calib_until, calib_f, calib_p, want_calib = None, None, None, [], [], True
    act, last_title_t, idle = None, 0.0, None
    last_cp, mouse_until = None, 0.0
    if foreground_window()[0] is None:
        print("NOTE: app/tab tracking works on Windows only; the timer will assume you are on task.")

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

            # ---- is the mouse being used right now? (cursor moved) ------------------
            cp = cursor_pos()
            if cp and last_cp and abs(cp[0] - last_cp[0]) + abs(cp[1] - last_cp[1]) > 4:
                mouse_until = now + MOUSE_ACTIVE_SEC
            last_cp = cp
            obs1.mouse_active = now < mouse_until
            if obs2 is not None:
                obs2.mouse_active = now < mouse_until

            # ---- cam1: face (verified by a second, independent detector) -------------
            face = None
            rgb1 = cv2.cvtColor(f1, cv2.COLOR_BGR2RGB)
            out = mesh.process(rgb1)
            lm = None
            if out.multi_face_landmarks:
                cand = out.multi_face_landmarks[0].landmark
                if face_is_real(cand, fd.process(rgb1)):
                    lm = cand
            if lm is not None:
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

            # ---- both cameras look for phones / hands, then the results are fused ---------
            c1 = obs1.observe(f1, now)
            c2 = obs2.observe(f2, now) if (obs2 is not None and f2 is not None) else None
            if now - last_title_t >= 0.5:
                last_title_t = now
                app_name, ttl = foreground_window()
                act = None if app_name is None else {"app": app_name, "title": ttl,
                                                     "tab": split_title(ttl, app_name)}
                idle = input_idle_seconds()
            ctx = fusion.update(now, c1, c2, face, idle)

            info = sess.tick(now, dt, face, emo_label, ctx, act)

            text = sess.maybe_suggest(now, emo_label)
            if text:
                print(f"[suggestion] {text}")
                notify()
            learned = sess.maybe_learn(now, emo_label)
            if learned:
                print(f"[RL] '{learned[0]}' reward {learned[1]:+.3f}")
                save_all()

            # ---- HUD (cam 1) -------------------------------------------------
            col = {"focused": (0, 200, 0), "distracted": (0, 165, 255), "drowsy": (0, 0, 255),
                   "sleeping": (0, 0, 255), "off-screen": (0, 165, 255), "away": (160, 160, 160)}[info["state"]]
            put(f1, f"{info['state'].upper()}  focus {info['focus'] * 100:.0f}%", (10, 52), 0.8, col, 2)
            if info["present"]:
                put(f1, f"Emotion: {emo_label}", (10, 80), 0.7, (255, 255, 0), 2)
                if avg_p:
                    top3 = sorted(avg_p.items(), key=lambda kv: -kv[1])[:3]
                    put(f1, "  ".join(f"{k} {v:.2f}" for k, v in top3), (10, 102), 0.5, (180, 255, 180))
            put(f1, f"Desk: {info['desk']}", (10, 124), 0.55,
                (0, 0, 255) if "PHONE IN USE" in info["desk"] else (255, 255, 255))
            if calib_until is not None:
                put(f1, "CALIBRATING: look at your screen, relaxed face", (10, 152), 0.6, (0, 255, 255), 2)
            put(f1, "CAM 1 - INTERNAL (face)", (10, 22), 0.6, (255, 255, 255), 2)
            obs1.draw(f1)

            if f2 is not None:
                obs2.draw(f2)
                put(f2, info["desk"], (10, 52), 0.8,
                    (0, 0, 255) if "PHONE IN USE" in info["desk"] else (0, 255, 0), 2)
                if idle is not None:
                    put(f2, f"keyboard/mouse idle {idle:.0f}s", (10, 76), 0.5, (200, 200, 200))
            else:
                f2 = np.full((480, 640, 3), 40, np.uint8)
                put(f2, "Cam 2 not available", (180, 240), 0.9, (200, 200, 200), 2)
            put(f2, "CAM 2 - EXTERNAL (desk)", (10, 22), 0.6, (255, 255, 255), 2)

            dash = draw_dashboard(sess, info, now, next_survey, 1280)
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
                obs1, obs2 = obs2, obs1
                idx1, idx2 = idx2, idx1
                closed_since = None
                print("Swapped cameras.")
            if key == ord("c"):
                want_calib, calib_until = True, None
            if key == ord("k"):
                n = obs1.mark_not_phone() + (obs2.mark_not_phone() if obs2 is not None else 0)
                print(f"[learned] {n} box(es) marked as 'not a phone'.")
                save_all()
            if key == ord("g"):
                text = sess.maybe_suggest(now, emo_label, force=True)
                if text:
                    print(f"[suggestion] {text}")
            if key in (ord("p"), ord("d"), ord("o")):
                lab = {ord("p"): "productive", ord("d"): "distracting", ord("o"): "neutral"}[key]
                got = sess.label_current(lab)
                if got:
                    print(f"[learned] '{got['tab'][:50]}' ({got['app']}) -> {lab}")
                    save_all()
            if key == ord("y"):
                sess.feedback(True); print("Thanks - marked helpful.")
            if key == ord("n"):
                sess.feedback(False); print("Thanks - marked not helpful.")

            if key == ord("s") or now >= next_survey:
                res = ask_survey(info["focus"], emo_label)
                if res:
                    for n in sess.apply_survey(res["rating"], res["mood"]):
                        print("[survey]", n)
                    save_all()
                next_survey = time.time() + args.survey_minutes * 60
                last = time.time()
                for cap in (cap1, cap2):
                    if cap is not None:
                        for _ in range(5):
                            cap.grab()
    finally:
        save_all()
        print(f"\nSession done: on-task time {fmt_t(sess.timer)}, cumulative score {sess.score:+.2f} focused-minutes.")
        for line in sess.report():
            print(line)
        cap1.release()
        if cap2 is not None:
            cap2.release()
        mesh.close()
        fd.close()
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