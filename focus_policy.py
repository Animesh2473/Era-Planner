"""Small, local contextual Q-learning policy for focus interventions."""
from collections import deque
from datetime import datetime
import random
import time


class FocusPolicy:
    def __init__(self, monitor, agent, pending=None, title="", context_values=None):
        self.m = monitor
        self.agent = agent
        self.samples = deque(maxlen=15)
        self.pending = None
        self.last_decision = float("-inf")
        self.low_since = None
        self.negative_since = None
        self.last_trial = None
        self.context_values = dict(context_values or {})
        words = set(__import__("re").findall(r"\w+", str(title).lower()))
        categories = (("coding", {"code", "coding", "programming", "debug", "python", "build"}),
                      ("study", {"study", "learn", "read", "exam", "course", "revision"}),
                      ("writing", {"write", "writing", "essay", "report", "draft"}),
                      ("admin", {"email", "meeting", "admin", "plan", "planning"}))
        self.task_kind = next((name for name, terms in categories if words & terms), "other")
        if pending and all(k in pending for k in ("state", "action", "baseline")):
            self.pending = {**pending, "start": None}

    def quality(self, info, phone, tracking):
        if not info["present"] or info["state"] == "sleeping":
            return 0.0
        value = float(info["focus"]) * 100
        if phone:
            value -= 35
        if tracking:
            value -= {"productive": 0, "neutral": 15, "distracting": 30}.get(info["label"], 15)
        return max(0.0, min(100.0, value)) if info["state"] != "calibrating" else 0.0

    def observe(self, now, quality, phone, seconds_since_break, block_seconds=1500, force=False, mood=None):
        if not self.samples or now - self.samples[-1][0] >= 1:
            self.samples.append((now, quality))
        average = sum(q for _, q in self.samples) / max(1, len(self.samples))
        low = average < 55 or phone
        self.low_since = (self.low_since or now) if low else None
        negative = mood in ("angry", "disgust", "fear", "sad")
        mood_value = None if mood is None else -1 if negative else 1 if mood in ("happy", "surprise") else 0
        self.negative_since = (self.negative_since or now) if negative else None
        state = self.m.encode_state(0 if average < 40 else 1 if average < 70 else 2,
                                    2 if negative else 0 if mood in ("happy", "surprise") else 1,
                                    0 if seconds_since_break < block_seconds else 1 if seconds_since_break < 2 * block_seconds else 2,
                                    int(phone))
        if self.pending:
            if self.pending.get("start") is None:
                self.pending["start"] = now
            if not self.pending.get("implemented") and now - self.pending["start"] >= 180:
                self.pending = None
            elif self.pending.get("implemented") and now - self.pending["start"] >= 45:
                reward = (average - self.pending["baseline"]) / 100 + self.pending.get("feedback", 0)
                if mood_value is not None and self.pending.get("baselineMood") is not None:
                    reward += 0.2 * (mood_value - self.pending["baselineMood"])
                self.agent.update(self.pending["state"], self.pending["action"], reward, state)
                key = self.pending.get("context")
                if key:
                    entry = self.context_values.get(key, {"value": 0.0, "count": 0})
                    entry = {"value": 0.7 * entry["value"] + 0.3 * max(-1, min(1, reward)),
                             "count": min(10000, entry["count"] + 1)}
                    self.context_values[key] = entry
                self.last_trial = self.pending.copy()
                self.pending = None
        due = ((self.low_since and now - self.low_since >= 12) or
               (self.negative_since and now - self.negative_since >= 15) or seconds_since_break >= block_seconds)
        if self.pending or (not force and (not due or now - self.last_decision < 90)):
            return average, None
        names = (["phone_away", "micro_break", "easy_task"] if phone else
                 ["breathing", "micro_break", "stretch_walk", "easy_task"] if negative else
                 ["micro_break", "stretch_walk", "water"] if seconds_since_break >= block_seconds else
                 ["easy_task", "sprint", "breathing", "water"])
        allowed = [i for i, action in enumerate(self.m.ACTIONS) if action[0] in names]
        hour = datetime.fromtimestamp(now).hour
        period = "morning" if 5 <= hour < 12 else "afternoon" if hour < 17 and hour >= 12 else "evening" if 17 <= hour < 22 else "night"
        context = f"{self.task_kind}:{period}:{state}"
        def value(a):
            prior = float(self.agent.Q[state, a])
            entry = self.context_values.get(f"{context}:{a}")
            return 0.6 * prior + 0.4 * entry["value"] if entry else prior
        if random.random() < self.agent.epsilon:
            action = random.choice(allowed)
        else:
            action = max(allowed, key=value)
        self.pending = {"state": int(state), "action": int(action), "baseline": round(average, 2),
                        "start": now, "feedback": 0.0, "baselineMood": mood_value,
                        "implemented": False, "context": f"{context}:{action}"}
        self.last_decision = now
        name, message, minutes = self.m.ACTIONS[action]
        return average, {"action": name, "text": message, "minutes": minutes,
                         "reason": "expression" if negative and self.negative_since and now - self.negative_since >= 15 else "focus",
                         "learning": {k: self.pending[k] for k in ("state", "action", "baseline")}}

    def implemented(self):
        if self.pending:
            if not self.pending.get("implemented"):
                self.pending["implemented"] = True
                self.pending["start"] = time.time()
                if self.samples:
                    self.pending["baseline"] = sum(q for _, q in self.samples) / len(self.samples)

    def feedback(self, helpful):
        if self.pending:
            self.implemented()
            self.pending["feedback"] = 0.5 if helpful else -0.5

    def complete(self):
        """Give the most recent tried action a small completion reward."""
        trial = self.pending if self.pending and self.pending.get("implemented") else self.last_trial
        if not trial:
            return
        self.agent.update(trial["state"], trial["action"], 0.3, trial["state"])
        key = trial.get("context")
        if key:
            entry = self.context_values.get(key, {"value": 0.0, "count": 0})
            self.context_values[key] = {"value": min(1.0, entry["value"] + 0.09),
                                        "count": entry["count"]}
        self.last_trial = None

    def checkpoint(self):
        if not self.pending:
            return None
        return {k: self.pending.get(k) for k in ("state", "action", "baseline", "feedback", "baselineMood", "context", "implemented")}
