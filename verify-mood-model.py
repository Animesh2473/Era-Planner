"""Verify local mood learning. Pass --expression to test installed DeepFace weights."""
import argparse
from datetime import datetime
from pathlib import Path
import tempfile
import time
import json

from mood_model import EmotionWeights, ExpressionWorker, MoodModel, feedback_file

parser = argparse.ArgumentParser()
parser.add_argument("--expression", action="store_true")
args = parser.parse_args()
learner = EmotionWeights()
model = MoodModel(learner, {})
raw = [0.02, 0.02, 0.02, 0.05, 0.8, 0.02, 0.07]
now = time.time()
day = datetime.fromtimestamp(now).date().isoformat()
for _ in range(4):
    model.observe(raw, now)
before = model.q.copy()
model.feedback("happy")
assert (model.q != before).any()
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "state.json"
    path.write_text(json.dumps({"emotion": learner.export(), **model.export()}), encoding="utf-8")
    result = feedback_file(path, day, "neutral")
    assert result["confirmed"] == "neutral"
    assert json.loads(path.read_text(encoding="utf-8"))["mood_days"][day]["confirmed"] == "neutral"
print("Mood correction, reward updates and daily persistence verified.")

if args.expression:
    import cv2
    import matplotlib
    image = cv2.imread(str(Path(matplotlib.get_data_path()) / "sample_data" / "grace_hopper.jpg"))
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    faces = cascade.detectMultiScale(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), 1.1, 4)
    assert len(faces), "Sample face not detected"
    x, y, w, h = faces[0]
    worker = ExpressionWorker()
    try:
        deadline = time.time() + 90
        while worker.status == "loading" and time.time() < deadline:
            time.sleep(0.2)
        assert worker.status == "ready", worker.status
        worker.offer(time.time(), image[y:y+h, x:x+w], [0, 0, 0], None, lambda p, *_: p)
        result = None
        while not result and time.time() < deadline:
            result = worker.take()
            if worker.status != "ready":
                raise RuntimeError(worker.status)
            time.sleep(0.2)
        assert result and len(result[1]) == 7, "No expression result"
        print("Installed facial-expression model verified.")
    finally:
        worker.close()
        worker.thread.join(timeout=5)
