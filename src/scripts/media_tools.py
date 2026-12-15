"""Speech-to-text and beat detection for the After Effects MCP server.

Run as: python media_tools.py <command>, with JSON arguments on stdin.
Writes "PROGRESS <json>" lines while working and one "RESULT <json>" line at the end.
Commands: check, transcribe, beats.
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


COMMANDS = {"check": check, "transcribe": transcribe, "beats": beats}

if __name__ == "__main__":
    add_cuda_dlls()
    command = sys.argv[1] if len(sys.argv) > 1 else "check"
    try:
        raw = sys.stdin.read() if command != "check" else ""
        emit("RESULT", {"ok": True, "data": COMMANDS[command](json.loads(raw) if raw.strip() else {})})
    except Exception as error:  # noqa: BLE001
        emit("RESULT", {"ok": False, "error": "%s: %s" % (type(error).__name__, error)})
