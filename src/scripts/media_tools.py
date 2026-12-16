"""Speech-to-text and beat detection for the After Effects MCP server.

Run as: python media_tools.py <command>, with JSON arguments on stdin.
Writes "PROGRESS <json>" lines while working and one "RESULT <json>" line at the end.
Commands: check, transcribe, beats, and serve (a long-running worker for faces and image search).
"""
import glob
import json
import os
import sys


def emit(kind, payload):
    sys.stdout.write(kind + " " + json.dumps(payload) + "\n")
    sys.stdout.flush()


def add_cuda_dlls():
    """Make pip-installed CUDA libraries (nvidia-cublas-cu12, nvidia-cudnn-cu12) loadable on Windows."""
    if os.name != "nt":
        return
    for site in sys.path:
        for bin_dir in glob.glob(os.path.join(site, "nvidia", "*", "bin")):
            try:
                os.add_dll_directory(bin_dir)
            except OSError:
                pass
            os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")


def cuda_available():
    try:
        import ctranslate2

        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def check(_args):
    result = {"python": sys.version.split()[0]}
    for name in ("faster_whisper", "librosa", "soundfile", "numpy"):
        try:
            module = __import__(name)
            result[name] = getattr(module, "__version__", "installed")
        except Exception as error:  # noqa: BLE001
            result[name] = None
            result[name + "Error"] = str(error)
    result["cuda"] = cuda_available()
    return result


def load_audio(path):
    """16 kHz mono float32 samples. The server always hands over a WAV made by ffmpeg, so PyAV is not needed."""
    import numpy as np
    import soundfile

    samples, rate = soundfile.read(path, dtype="float32", always_2d=True)
    samples = samples.mean(axis=1)
    if rate != 16000:
        import librosa

        samples = librosa.resample(samples, orig_sr=rate, target_sr=16000)
    return np.ascontiguousarray(samples, dtype=np.float32)


def transcribe(args):
    from faster_whisper import WhisperModel

    device = args.get("device") or "auto"
    if device == "auto":
        device = "cuda" if cuda_available() else "cpu"
    model_name = args.get("model") or ("large-v3" if device == "cuda" else "small")

    def run(dev):
        compute = args.get("computeType") or ("float16" if dev == "cuda" else "int8")
        emit("PROGRESS", {"message": "Loading %s on %s" % (model_name, dev)})
        model = WhisperModel(model_name, device=dev, compute_type=compute)
        options = {
            "language": args.get("language") or None,
            "task": args.get("task") or "transcribe",
            "word_timestamps": True,
            "vad_filter": args.get("vad", True),
            "beam_size": int(args.get("beamSize", 5)),
            "initial_prompt": args.get("prompt") or None,
            "condition_on_previous_text": False,
        }
        if args.get("clip"):
            options["clip_timestamps"] = args["clip"]
        segments, info = model.transcribe(load_audio(args["input"]), **options)
        out = []
        for seg in segments:
            words = [[round(w.start, 3), round(w.end, 3), w.word, round(w.probability, 3)] for w in (seg.words or [])]
            out.append({"start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text.strip(), "words": words})
            emit("PROGRESS", {"done": seg.end, "total": info.duration, "message": seg.text.strip()[:60]})
        return {
            "language": info.language,
            "languageProbability": round(info.language_probability, 3),
            "duration": info.duration,
            "device": dev,
            "model": model_name,
            "segments": out,
        }

    if device == "cuda":
        try:
            return run("cuda")
        except Exception as error:  # noqa: BLE001 - missing CUDA libraries surface as generic errors
            emit("PROGRESS", {"message": "GPU failed (%s); using the CPU" % str(error)[:120]})
            result = run("cpu")
            result["gpuError"] = str(error)[:300]
            return result
    return run(device)


def beats(args):
    import librosa
    import numpy as np

    y, sr = librosa.load(args["input"], sr=22050, mono=True)
    offset = float(args.get("offset", 0))
    hop = 256
    emit("PROGRESS", {"message": "Analysing %.1f s of audio" % (len(y) / sr)})
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    tempo, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env,
        sr=sr,
        hop_length=hop,
        start_bpm=float(args.get("bpmHint") or 120),
        tightness=float(args.get("tightness", 100)),
    )
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    # The median beat interval is more precise than the tempo grid beat_track reports.
    tempo = 60.0 / float(np.median(np.diff(beat_times))) if len(beat_times) > 2 else float(np.atleast_1d(tempo)[0])

    # Downbeats: the bar phase whose beats carry the most low-frequency (kick) energy.
    per_bar = int(args.get("beatsPerBar", 4))
    low_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, fmax=200, n_mels=32)
    downbeats = []
    if len(beat_frames) >= per_bar:
        scores = []
        for phase in range(per_bar):
            frames = beat_frames[phase::per_bar]
            scores.append(float(np.mean(low_env[frames])) if len(frames) else 0.0)
        phase = int(np.argmax(scores))
        downbeats = beat_times[phase::per_bar]

    peak = float(onset_env.max()) or 1.0
    beat_strength = [round(float(onset_env[f]) / peak, 3) for f in beat_frames]
    onset_frames = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, hop_length=hop)
    onsets = [[round(float(t) + offset, 3), round(float(onset_env[f]) / peak, 3)]
              for f, t in zip(onset_frames, librosa.frames_to_time(onset_frames, sr=sr, hop_length=hop))]

    # Loudness per second, for finding drops and quiet sections.
    rms = librosa.feature.rms(y=y, hop_length=sr)[0]
    loud = float(rms.max()) or 1.0
    return {
        "tempo": round(tempo, 2),
        "duration": round(len(y) / sr, 3),
        "beats": [round(float(t) + offset, 3) for t in beat_times],
        "beatStrength": beat_strength,
        "downbeats": [round(float(t) + offset, 3) for t in downbeats],
        "onsets": onsets,
        "loudnessPerSecond": [round(float(v) / loud, 2) for v in rms],
    }


# ---------------------------------------------------------------------------
# Faces (OpenCV YuNet) and image search embeddings (open_clip)
# ---------------------------------------------------------------------------

MODELS_DIR = os.path.join(os.path.expanduser("~"), ".cache", "ae-mcp", "models")
YUNET = ("face_detection_yunet_2023mar.onnx",
         "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx")
CLIP_MODELS = {
    "siglip-b16": ("ViT-B-16-SigLIP", "webli"),
    "clip-b32": ("ViT-B-32", "laion2b_s34b_b79k"),
    "clip-l14": ("ViT-L-14", "laion2b_s32b_b82k"),
}
_cache = {}


def model_file(name, url):
    path = os.path.join(MODELS_DIR, name)
    if not os.path.exists(path):
        import urllib.request

        os.makedirs(MODELS_DIR, exist_ok=True)
        emit("PROGRESS", {"message": "Downloading " + name})
        urllib.request.urlretrieve(url, path + ".part")
        os.replace(path + ".part", path)
    return path


def detect_faces(frame, threshold=0.6, max_width=640):
    """Faces as [x, y, w, h, 10 landmark coords (right eye, left eye, nose, right/left mouth corner), score] in frame pixels."""
    import cv2

    h, w = frame.shape[:2]
    s = min(1.0, max_width / float(w))
    small = cv2.resize(frame, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA) if s < 1 else frame
    det = _cache.get("yunet")
    if det is None:
        det = cv2.FaceDetectorYN.create(model_file(*YUNET), "", (small.shape[1], small.shape[0]), threshold, 0.3, 50)
        _cache["yunet"] = det
    det.setInputSize((small.shape[1], small.shape[0]))
    det.setScoreThreshold(threshold)
    _, faces = det.detect(small)
    out = []
    if faces is not None:
        for f in faces:
            out.append([float(v) / s for v in f[:14]] + [float(f[14])])
    return out


def frames_at(path, start=0.0, end=None, step=1, times=None):
    """Yields (time, frame) every `step` frames from start to end, or the frame nearest each of the sorted `times`."""
    import cv2

    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError("OpenCV could not open " + path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    if times:
        start = max(0.0, times[0] - 1.0)
    if start:
        cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000.0)
    n = 0
    ti = 0
    first_t = None
    try:
        while True:
            if not cap.grab():
                break
            t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
            if first_t is None:
                first_t = t
            if t <= 0 and n > 0:
                t = (first_t or 0) + n / fps
            n += 1
            if end is not None and t > end:
                break
            if times is not None:
                if ti >= len(times):
                    break
                if t + 0.5 / fps < times[ti]:
                    continue
                ok, frame = cap.retrieve()
                while ti < len(times) and t + 0.5 / fps >= times[ti]:
                    if ok:
                        yield times[ti], frame
                    ti += 1
            elif (n - 1) % step == 0:
                ok, frame = cap.retrieve()
                if ok:
                    yield t, frame
    finally:
        cap.release()
    _cache["last_fps"] = fps
    _cache["last_total"] = total


def iou(a, b):
    ax2, ay2, bx2, by2 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    iw = max(0.0, min(ax2, bx2) - max(a[0], b[0]))
    ih = max(0.0, min(ay2, by2) - max(a[1], b[1]))
    inter = iw * ih
    union = a[2] * a[3] + b[2] * b[3] - inter
    return inter / union if union > 0 else 0.0


def smooth_series(values, amount):
    """Zero-lag smoothing: exponential forwards then backwards."""
    if amount <= 0 or len(values) < 3:
        return values
    alpha = max(0.05, 1.0 - amount * 0.9)
    fwd = []
    acc = values[0]
    for v in values:
        acc = acc + alpha * (v - acc)
        fwd.append(acc)
    out = [0.0] * len(fwd)
    acc = fwd[-1]
    for i in range(len(fwd) - 1, -1, -1):
        acc = acc + alpha * (fwd[i] - acc)
        out[i] = acc
    return out


def faces(args):
    """Detects faces through a video and links them into tracks (one ID per person per continuous appearance)."""
    path = args["input"]
    step = int(args.get("step", 1))
    max_gap = float(args.get("maxGap", 0.5))
    min_track = float(args.get("minTrack", 0.3))
    smoothing = float(args.get("smoothing", 0.5))
    threshold = float(args.get("threshold", 0.6))
    tracks = []
    active = []
    width = height = 0
    count = 0
    for t, frame in frames_at(path, float(args.get("start") or 0), args.get("end"), step):
        height, width = frame.shape[:2]
        dets = detect_faces(frame, threshold)
        count += 1
        if count % 30 == 0:
            emit("PROGRESS", {"done": t, "message": "%d faces at %.1fs" % (len(dets), t)})
        active = [tr for tr in active if t - tr["samples"][-1][0] <= max_gap]
        pairs = []
        for ti, tr in enumerate(active):
            last = tr["samples"][-1]
            vx, vy = tr.get("v", (0.0, 0.0))
            dt = t - last[0]
            pred = [last[1] - last[3] / 2 + vx * dt, last[2] - last[4] / 2 + vy * dt, last[3], last[4]]
            for di, d in enumerate(dets):
                overlap = iou(pred, d[:4])
                dist = ((pred[0] + pred[2] / 2 - d[0] - d[2] / 2) ** 2 + (pred[1] + pred[3] / 2 - d[1] - d[3] / 2) ** 2) ** 0.5
                near = dist < 0.6 * max(pred[2], d[2])
                if overlap > 0.1 or near:
                    pairs.append((overlap - dist / max(1.0, pred[2]) * 0.1, ti, di))
        pairs.sort(reverse=True)
        used_t, used_d = set(), set()
        for _, ti, di in pairs:
            if ti in used_t or di in used_d:
                continue
            used_t.add(ti)
            used_d.add(di)
            tr = active[ti]
            d = dets[di]
            sample = [t, d[0] + d[2] / 2, d[1] + d[3] / 2, d[2], d[3], d[14]] + d[4:14]
            last = tr["samples"][-1]
            dt = max(1e-3, t - last[0])
            tr["v"] = ((sample[1] - last[1]) / dt, (sample[2] - last[2]) / dt)
            tr["samples"].append(sample)
        for di, d in enumerate(dets):
            if di not in used_d:
                tr = {"id": len(tracks) + 1, "samples": [[t, d[0] + d[2] / 2, d[1] + d[3] / 2, d[2], d[3], d[14]] + d[4:14]]}
                tracks.append(tr)
                active.append(tr)

    result = []
    for tr in tracks:
        s = tr["samples"]
        if s[-1][0] - s[0][0] < min_track or len(s) < 3:
            continue
        # Fill short gaps by interpolation so keyframes stay evenly spaced.
        filled = [s[0]]
        frame_dt = min((b[0] - a[0]) for a, b in zip(s, s[1:])) if len(s) > 1 else 0
        for a, b in zip(s, s[1:]):
            gap = b[0] - a[0]
            if frame_dt > 0 and gap > frame_dt * 1.5:
                steps = int(round(gap / frame_dt))
                for k in range(1, steps):
                    f = k / float(steps)
                    filled.append([a[i] + (b[i] - a[i]) * f for i in range(len(a))])
            filled.append(b)
        cols = list(zip(*filled))
        cols = [cols[0]] + [smooth_series(list(c), smoothing) if i not in (0, 5) else list(c) for i, c in enumerate(cols) if i > 0]
        samples = [[round(v, 3) if i == 0 else round(v, 1) for i, v in enumerate(row)] for row in zip(*cols)]
        sizes = [r[4] for r in samples]
        result.append({
            "id": len(result) + 1,
            "start": samples[0][0],
            "end": samples[-1][0],
            "samples": samples,
            "size": round(sum(sizes) / len(sizes) / max(1, height), 3),
            "center": [round(sum(r[1] for r in samples) / len(samples), 1), round(sum(r[2] for r in samples) / len(samples), 1)],
        })
    return {"width": width, "height": height, "sampled": count, "tracks": result,
            "sampleColumns": ["t", "cx", "cy", "w", "h", "score", "rEyeX", "rEyeY", "lEyeX", "lEyeY", "noseX", "noseY", "rMouthX", "rMouthY", "lMouthX", "lMouthY"]}


def clip_model(name):
    import open_clip
    import torch

    name = name or "siglip-b16"
    if name not in _cache:
        arch, pretrained = CLIP_MODELS[name]
        emit("PROGRESS", {"message": "Loading image search model " + name})
        model, _, preprocess = open_clip.create_model_and_transforms(arch, pretrained=pretrained)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        model = model.to(device).eval()
        _cache[name] = (model, preprocess, open_clip.get_tokenizer(arch), device)
    return _cache[name]


def embed_images(images, name):
    import torch

    model, preprocess, _, device = clip_model(name)
    out = []
    with torch.no_grad(), torch.autocast(device_type=device, enabled=device == "cuda"):
        for i in range(0, len(images), 32):
            batch = torch.stack([preprocess(im) for im in images[i:i + 32]]).to(device)
            feats = model.encode_image(batch).float()
            out.append(torch.nn.functional.normalize(feats, dim=-1).cpu())
    return torch.cat(out).numpy()


def to_pil(frame):
    import cv2
    from PIL import Image

    return Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))


def embed(args):
    """Embeds the frames at the given times into args.output (float32 rows) and measures faces and sharpness."""
    import cv2
    import numpy as np

    times = sorted(args["times"])
    images, info = [], []
    for t, frame in frames_at(args["input"], times=times):
        h, w = frame.shape[:2]
        found = detect_faces(frame, 0.7) if args.get("faces", True) else []
        gray = cv2.cvtColor(cv2.resize(frame, (256, max(1, round(256 * h / w)))), cv2.COLOR_BGR2GRAY)
        info.append({
            "t": round(t, 3),
            "faces": len(found),
            "faceSize": round(max([f[3] for f in found], default=0) / h, 3),
            "sharp": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 1),
        })
        images.append(to_pil(frame))
        if len(images) % 64 == 0:
            emit("PROGRESS", {"done": t, "message": "frame %d/%d" % (len(images), len(times))})
    if not images:
        raise RuntimeError("No frames could be read.")
    vectors = embed_images(images, args.get("model")).astype(np.float32)
    vectors.tofile(args["output"])
    return {"frames": info, "dim": int(vectors.shape[1]), "count": int(vectors.shape[0])}


def embed_text(args):
    import torch

    model, _, tokenizer, device = clip_model(args.get("model"))
    with torch.no_grad():
        feats = model.encode_text(tokenizer(args["texts"]).to(device)).float()
    return {"vectors": torch.nn.functional.normalize(feats, dim=-1).cpu().numpy().round(5).tolist()}


def embed_frame(args):
    frames = list(frames_at(args["input"], times=[float(args["time"])]))
    if not frames:
        raise RuntimeError("No frame at %ss." % args["time"])
    return {"vector": embed_images([to_pil(frames[0][1])], args.get("model"))[0].round(5).tolist()}


def serve(_args):
    """Keeps models loaded: one JSON request per stdin line, answers tagged with the request id."""
    global emit
    plain_emit = emit
    for line in sys.stdin:
        if not line.strip():
            continue
        request = json.loads(line)
        rid = request.get("id")

        def tagged(kind, payload, rid=rid):
            payload = dict(payload)
            payload["id"] = rid
            plain_emit(kind, payload)

        emit = tagged
        try:
            data = WORKER_COMMANDS[request["command"]](request.get("args") or {})
            tagged("RESULT", {"ok": True, "data": data})
        except Exception as error:  # noqa: BLE001
            tagged("RESULT", {"ok": False, "error": "%s: %s" % (type(error).__name__, error)})
        finally:
            emit = plain_emit


WORKER_COMMANDS = {"faces": faces, "embed": embed, "text": embed_text, "frame": embed_frame}


COMMANDS = {"check": check, "transcribe": transcribe, "beats": beats, "serve": serve}

if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "check"
    if command == "serve":
        serve({})
        sys.exit(0)
    # PyTorch ships its own CUDA libraries; only faster-whisper needs the pip ones on the path.
    add_cuda_dlls()
    try:
        raw = sys.stdin.read() if command != "check" else ""
        emit("RESULT", {"ok": True, "data": COMMANDS[command](json.loads(raw) if raw.strip() else {})})
    except Exception as error:  # noqa: BLE001
        emit("RESULT", {"ok": False, "error": "%s: %s" % (type(error).__name__, error)})
