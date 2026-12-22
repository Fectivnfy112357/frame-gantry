import hashlib
import json
import subprocess
import sys
from fractions import Fraction
from pathlib import Path

import numpy as np

movie = Path(sys.argv[1])


def probe(*args):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-of", "json", *args, str(movie)]))


meta = probe("-show_streams", "-show_format")
video, audio = meta["streams"]
if (video["codec_name"], audio["codec_name"]) != ("h264", "aac"):
    raise ValueError("应为 H.264 视频和 AAC 音频")
if (video["width"], video["height"]) != (1080, 1920) or video.get("sample_aspect_ratio", "1:1") != "1:1":
    raise ValueError("画幅或像素宽高比异常")
if not (Fraction(video["avg_frame_rate"]) == Fraction(video["r_frame_rate"]) == 30):
    raise ValueError("帧率应为 30 fps")
if any(Fraction(stream["duration"]) != 15 for stream in [video, audio, meta["format"]]):
    raise ValueError("音频、视频和容器时长应均为 15 秒")
if audio["channels"] != 2 or int(audio["sample_rate"]) != 48000:
    raise ValueError("音频应为 48 kHz 立体声")

packets = probe("-select_streams", "v", "-show_packets", "-show_entries", "packet=pts,duration")["packets"]
tb = Fraction(video["time_base"])
# H.264 的包可能按解码顺序排列，按显示时刻检查缺帧、重复帧和最后一帧的长度。
if sorted(int(p["pts"]) * tb for p in packets) != [Fraction(i, 30) for i in range(450)]:
    raise ValueError("视频帧时间戳不连续")
if any(int(p["duration"]) * tb != Fraction(1, 30) for p in packets):
    raise ValueError("视频帧时长不一致")

decode = ["ffmpeg", "-v", "error", "-xerror", "-i", str(movie)]
subprocess.run([*decode, "-map", "0:v", "-f", "null", "-"], check=True)
pcm = subprocess.check_output([*decode, "-vn", "-f", "f32le", "-"])
# AAC 解码可能包含尾部填充，只统计片长覆盖的样本。
samples = np.frombuffer(pcm, "<f4").reshape(-1, 2)[:720000]
if samples.shape != (720000, 2):
    raise ValueError("音频采样不足")
rms = np.sqrt(np.mean(samples.reshape(15, 48000, 2) ** 2, axis=1))
peak = float(np.max(np.abs(samples)))
if not ((rms > 0).all() and peak < 1 and np.std(samples[:, 0] - samples[:, 1]) > 0):
    raise ValueError("检测到整秒静音、削波或左右声道完全相同")
result = {
    "file": movie.name,
    "bytes": movie.stat().st_size,
    "sha256": hashlib.sha256(movie.read_bytes()).hexdigest(),
    "duration": 15,
    "video": video["codec_name"],
    "frames": len(packets),
    "size": [1080, 1920],
    "fps": 30,
    "audio": audio["codec_name"],
    "rate": 48000,
    "channels": 2,
    "samplePeak": peak,
    "rmsDB": np.round(20 * np.log10(rms.astype(float)), 2).tolist(),
}
print(json.dumps(result, ensure_ascii=False, indent=2))
