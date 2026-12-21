"""Briefly verify the two preferred physical webcams. Does not save frames."""
from camera_devices import list_devices, open_selected
import time

devices = list_devices()
physical = [d for d in devices if not d["virtual"]]
if len(physical) < 2:
    raise SystemExit("Two physical webcams are not available.")
cameras = []
try:
    for device in physical[:2]:
        cameras.append(open_selected(device["index"], device["id"], devices, None))
    for _ in range(5):
        for device, camera in zip(physical, cameras):
            ok, frame = camera.read()
            if not ok:
                raise RuntimeError("No frames from " + device["name"])
        time.sleep(0.15)
    print("Both named webcams returned frames: " + ", ".join(d["name"] for d in physical[:2]))
finally:
    for camera in cameras:
        camera.release()
