"""Windows DirectShow camera discovery and named capture using local FFmpeg."""
import argparse
import json
import os
import re
import shutil
import subprocess
import threading
import time

FLAGS = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def list_devices():
    ffmpeg = shutil.which("ffmpeg")
    if os.name != "nt" or not ffmpeg:
        return []
    result = subprocess.run([ffmpeg, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=12, creationflags=FLAGS, stdin=subprocess.DEVNULL)
    devices = []
    pending = False
    for line in (result.stderr + "\n" + result.stdout).splitlines():
        match = re.search(r'\]\s+"(.*)"\s+\(video\)', line)
        if match:
            name = match.group(1)
            devices.append({"index": len(devices), "name": name.strip(), "id": name,
                            "virtual": bool(re.search(r"virtual|\bobs\b|manycam|snap camera", name, re.I))})
            pending = True
            continue
        match = re.search(r'Alternative name "(.*)"', line)
        if match and pending:
            devices[-1]["id"] = match.group(1)
            pending = False
        elif "(audio)" in line:
            pending = False
    # Named capture lets us put the built-in person camera first without relying
    # on OpenCV's backend-specific numeric ordering.
    devices.sort(key=lambda d: (d["virtual"], not bool(re.search(
        r"user facing|integrated|built.in|front camera", d["name"], re.I))))
    for index, device in enumerate(devices):
        device["index"] = index
    return devices


class NamedCamera:
    """Expose the read/release interface used by the monitor."""
    def __init__(self, device):
        import numpy as np
        self.np = np
        self.frame = None
        self.last_frame = 0
        self.lock = threading.Lock()
        self.errors = ""
        ffmpeg = shutil.which("ffmpeg")
        args = [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "dshow",
                "-rtbufsize", "64M", "-i", "video=" + device["id"], "-an",
                "-vf", "fps=12,scale=640:480", "-pix_fmt", "bgr24", "-threads", "1",
                "-f", "rawvideo", "pipe:1"]
        self.process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, creationflags=FLAGS)
        self.reader = threading.Thread(target=self._read_frames, daemon=True)
        self.err_reader = threading.Thread(target=self._read_errors, daemon=True)
        self.reader.start()
        self.err_reader.start()

    def _read_frames(self):
        size = 640 * 480 * 3
        while True:
            data = self.process.stdout.read(size)
            if len(data) != size:
                return
            frame = self.np.frombuffer(data, dtype=self.np.uint8).reshape((480, 640, 3))
            with self.lock:
                self.frame, self.last_frame = frame, time.monotonic()

    def _read_errors(self):
        for line in self.process.stderr:
            self.errors = (self.errors + line.decode("utf-8", "replace"))[-800:]

    def read(self):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            with self.lock:
                if self.frame is not None and time.monotonic() - self.last_frame < 5:
                    return True, self.frame
            if self.process.poll() is not None:
                break
            time.sleep(0.05)
        return False, None

    def release(self):
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.reader.join(timeout=1)
        self.err_reader.join(timeout=1)
        self.process.stdout.close()
        self.process.stderr.close()


def open_selected(index, device_id, devices, fallback):
    if devices:
        device = next((d for d in devices if d["id"] == device_id), None) if device_id else next(
            (d for d in devices if d["index"] == index), None)
        if not device:
            raise RuntimeError("Selected webcam is no longer available. Choose it again in Settings.")
        camera = NamedCamera(device)
        if not camera.read()[0]:
            camera.release()
            raise RuntimeError("Could not read from " + device["name"] + ". Check whether another app is using it.")
        return camera
    if device_id:
        raise RuntimeError("Could not find the selected webcam. Check FFmpeg and the camera connection.")
    return fallback(index)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()
    if args.list:
        print(json.dumps(list_devices(), ensure_ascii=True))
