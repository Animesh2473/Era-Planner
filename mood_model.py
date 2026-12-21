"""Local expression estimates, feedback and daily summaries."""
import argparse
from collections import deque
from datetime import date
import importlib.util
import json
import os
from pathlib import Path
import queue
import threading
import time

import numpy as np

LABELS = ("angry", "disgust", "fear", "happy", "sad", "surprise", "neutral")
NEGATIVE = {"angry", "disgust", "fear", "sad"}


def distribution(values):
    a = np.maximum(np.asarray(values, dtype=float), 0)
    return a / max(float(a.sum()), 1e-9)


def softmax(values):
    a = np.asarray(values, dtype=float)
    e = np.exp(a - np.max(a))
    return e / e.sum()


class EmotionWeights:
    """The same log-probability correction used by StateMonitor."""
    def __init__(self, saved=None):
        n = len(LABELS)
        self.W = np.asarray(saved["W"], dtype=float) if saved else np.eye(n)
        self.b = np.asarray(saved["b"], dtype=float) if saved else np.zeros(n)

    def apply(self, probabilities):
        x = np.log(np.clip([probabilities[k] for k in LABELS], 1e-3, 1))
        return dict(zip(LABELS, softmax(self.W @ x + self.b)))

    def update(self, x, target):
        for _ in range(3):
            g = softmax(self.W @ x + self.b)
            g[LABELS.index(target)] -= 1
            self.W = np.clip(self.W - 0.004 * np.outer(g, x), -0.5, 2.5)
            self.b = np.clip(self.b - 0.03 * g, -2, 2)

    def export(self):
        return {"W": self.W.tolist(), "b": self.b.tolist()}


class MoodModel:
    def __init__(self, learner, saved):
        self.learner = learner
        self.q = np.asarray(saved.get("mood_q", np.eye(len(LABELS)).tolist()), dtype=float)
        if self.q.shape != (len(LABELS), len(LABELS)):
            self.q = np.eye(len(LABELS))
        self.days = saved.get("mood_days", {})
        self.recent = deque(maxlen=5)
        self.live = None
        self.last_at = 0

    def predict(self, raw):
        raw = distribution(raw)
        row = int(np.argmax(raw))
        corrected = self.learner.apply(dict(zip(LABELS, raw)))
        p = softmax(np.log(np.clip([corrected[k] for k in LABELS], 1e-3, 1)) + 0.35 * self.q[row])
        i = int(np.argmax(p))
        return {"label": LABELS[i], "confidence": round(float(p[i]), 3),
                "uncertain": bool(p[i] < 0.42), "probabilities": p.tolist()}

    def observe(self, raw, at):
        a = distribution(raw)
        self.recent.append(a)
        mean = distribution(np.mean(self.recent, axis=0))
        self.live = self.predict(mean)
        self.last_at = at
        day = date.fromtimestamp(at).isoformat()
        item = self.days.setdefault(day, {"sum": [0.0] * len(LABELS), "count": 0})
        item["sum"] = (np.asarray(item["sum"]) + a).tolist()
        item["count"] += 1
        return {k: v for k, v in self.live.items() if k != "probabilities"} | {"updatedAt": int(at * 1000)}

    def summary(self, day):
        item = self.days.get(day)
        if not item or not item.get("count"):
            return None
        p = self.predict(item["sum"])
        return {k: v for k, v in p.items() if k != "probabilities"} | {
            "day": day, "samples": item["count"], "confirmed": item.get("confirmed")}

    def feedback(self, label, day=None):
        if label not in LABELS:
            raise ValueError("Unknown mood")
        if day:
            item = self.days.get(day)
            if not item or not item.get("count"):
                raise ValueError("No mood samples for this day")
            if item.get("confirmed") == label:
                return self.summary(day)
            raw = distribution(item["sum"])
            predicted = self.predict(raw)["label"]
            item["confirmed"] = label
        else:
            if not self.recent or not self.live:
                raise ValueError("No recent expression estimate")
            raw = distribution(np.mean(self.recent, axis=0))
            predicted = self.live["label"]
        row, old, target = int(np.argmax(raw)), LABELS.index(predicted), LABELS.index(label)
        reward = 1.0 if old == target else -1.0
        self.q[row, old] += 0.3 * (reward - self.q[row, old])
        if old != target:
            self.q[row, target] += 0.3 * (1.0 - self.q[row, target])
        self.learner.update(np.log(np.clip(raw, 1e-3, 1)), label)
        return self.summary(day) if day else self.predict(raw)

    def export(self):
        days = dict(sorted(self.days.items())[-60:])
        days = {day: {**item, "summary": self.summary(day)} for day, item in days.items()}
        return {"mood_q": self.q.tolist(), "mood_days": days}


class ExpressionWorker:
    """Run expensive inference off the camera loop, keeping only the latest crop."""
    def __init__(self):
        self.jobs = queue.Queue(maxsize=1)
        self.lock = threading.Lock()
        self.result = None
        self.status = "loading"
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        try:
            weights = Path(os.environ.get("DEEPFACE_HOME", str(Path.home()))) / ".deepface" / "weights" / "facial_expression_model_weights.h5"
            if not importlib.util.find_spec("deepface") or not weights.is_file():
                raise RuntimeError("Expression model is not installed. See README.md.")
            os.environ.setdefault("TF_NUM_INTRAOP_THREADS", "2")
            os.environ.setdefault("TF_NUM_INTEROP_THREADS", "2")
            from deepface import DeepFace
            self.status = "ready"
            while not self.stop.is_set():
                try:
                    at, face, metrics, baseline, adjust = self.jobs.get(timeout=0.5)
                except queue.Empty:
                    continue
                result = DeepFace.analyze(face, actions=["emotion"], detector_backend="skip",
                                          enforce_detection=False, silent=True)
                result = result[0] if isinstance(result, list) else result
                raw = {k: float(result["emotion"].get(k, 0)) / 100 for k in LABELS}
                adjusted = adjust(raw, metrics, baseline)
                with self.lock:
                    self.result = (at, [adjusted[k] for k in LABELS])
        except Exception as exc:
            self.status = str(exc)[:160] or "Expression model unavailable"

    def offer(self, at, face, metrics, baseline, adjust):
        if self.status != "ready" or face is None:
            return
        try:
            self.jobs.put_nowait((at, face.copy(), metrics.copy(), baseline, adjust))
        except queue.Full:
            pass

    def take(self):
        with self.lock:
            result, self.result = self.result, None
        return result

    def close(self):
        self.stop.set()
        self.thread.join(timeout=4)


def feedback_file(path, day, label):
    path = Path(path)
    saved = json.loads(path.read_text(encoding="utf-8"))
    learner = EmotionWeights(saved.get("emotion"))
    model = MoodModel(learner, saved)
    result = model.feedback(label, day)
    saved.update(model.export())
    saved["emotion"] = learner.export()
    temp = path.with_suffix(".mood.tmp")
    temp.write_text(json.dumps(saved), encoding="utf-8")
    os.replace(temp, path)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--feedback", nargs=3, metavar=("FILE", "DAY", "LABEL"), required=True)
    args = parser.parse_args()
    print(json.dumps(feedback_file(*args.feedback)))
