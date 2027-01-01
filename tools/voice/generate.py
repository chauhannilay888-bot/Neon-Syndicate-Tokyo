# Synthesises every line with Kokoro-82M (Apache-2.0, offline AI voices, not human actors).
# pip install kokoro-onnx soundfile ; MODEL_DIR holds kokoro int8 model (k.onnx) + voices (v.bin); needs ffmpeg.
import json, os, subprocess, hashlib, soundfile as sf
from kokoro_onnx import Kokoro
here = os.path.dirname(os.path.abspath(__file__)); root = here + "/../.."
d = os.environ.get("MODEL_DIR", "/tmp/tts"); k = Kokoro(d + "/k.onnx", d + "/v.bin")
# speaker: voice, speed, pitch, accent
V = {"ren": ("am_michael", .98, .96, "en-us"), "goro": ("am_onyx", .9, .92, "en-us"), "mika": ("af_bella", 1.08, 1.0, "en-us"),
     "kuroi": ("bf_emma", .9, .95, "en-gb"), "sato": ("bm_george", .88, .93, "en-gb"), "kenji": ("am_fenrir", .92, .9, "en-us"),
     "emi": ("af_heart", 1.0, 1.03, "en-us"), "hiroshi": ("bm_lewis", .92, 1.0, "en-gb"), "daichi": ("am_eric", .95, .9, "en-us"),
     "thug": ("am_puck", 1.05, .95, "en-us"), "tv": ("af_nicole", 1.1, 1.0, "en-us"), "unknown": ("bm_fable", .85, .86, "en-gb"), "civilian": ("af_sarah", 1.0, 1.0, "en-us")}
lines = json.load(open(root + "/src/game/story/lines.json")); out = root + "/public/voice"; os.makedirs(out, exist_ok=True)
mf = here + "/manifest.json"; man = json.load(open(mf)) if os.path.exists(mf) else {}
for i, (who, text) in lines.items():
    voice, speed, pitch, lang = V[who]; h = hashlib.md5(f"{who}{text}{V[who]}".encode()).hexdigest()
    if man.get(i) == h and os.path.exists(f"{out}/{i}.mp3"): continue
    s, r = k.create(text, voice=voice, speed=max(.75, min(1.3, speed / pitch)), lang=lang); sf.write("/tmp/line.wav", s, r)
    af = f"asetrate={int(r*pitch)},aresample={r},loudnorm=I=-18:TP=-2"
    if who == "unknown": af += ",highpass=f=250,lowpass=f=3200"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "/tmp/line.wav", "-af", af, "-ac", "1", "-ar", "24000", "-b:a", "48k", f"{out}/{i}.mp3"], check=True)
    man[i] = h; json.dump(man, open(mf, "w")); print(i, flush=True)
for f in os.listdir(out):
    if f[:-4] not in lines: os.remove(out + "/" + f)
print("done", len(lines))
