import json
import wave
import subprocess
from pathlib import Path

import numpy as np
from numpy import exp, pi, sin

rng = np.random.default_rng(519)
sr = 48000
n = sr * 15
t = np.arange(n) / sr
bell = json.loads(Path("take.json").read_text())["bell"]
mix = np.zeros((2, n))
bus = mix.copy()


control = subprocess.Popen(
    ["node", str(Path(__file__).with_name("envelope.mjs"))],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE
)
tracks = []


def env(a, b, c, d):
    control.stdin.write((json.dumps([a, b, c, d, sr, n]) + "\n").encode())
    control.stdin.flush()
    return np.frombuffer(control.stdout.read(n * 4), dtype="<f4", count=n)


def s(a, b):
    return env(a, b, 15, 15)


def stem(name):
    # 分轨定标只保护 PCM 存储精度，回放增益与淡化由引擎统一处理。
    scale = max(0.001, float(np.abs(mix).max()) * 1.02)
    with wave.open(name + ".wav", "wb") as w:
        w.setparams((2, 2, sr, n, "NONE", ""))
        w.writeframes(np.rint(mix.T * (32767 / scale)).astype("<i2").tobytes())
    tracks.append({"src": name + ".wav", "gain": scale})
    mix.fill(0)


def osc(h):
    return sin(2 * pi * h)


def send(x, pan=0, wet=0.4):
    for ch, k in enumerate([1 - pan, 1 + pan]):
        mix[ch] += k**0.5 * x
        bus[ch] += wet * k**0.5 * x


def noise(lo, hi):
    f = np.fft.rfftfreq(n, 1 / sr)
    a = np.fft.rfft(rng.normal(size=n))
    v = np.fft.irfft(a / (1 + (f / hi) ** 4) / (1 + (lo / (f + 0.001)) ** 4))
    return v / v.std()


# 循环的风底、低音
for pan in [-0.88, 0.88]:
    send(0.018 * noise(95, 630) * (0.69 + 0.22 * osc(t * 0.2 + pan)) + 0.004 * noise(1100, 4200), pan, 0)
send(0.044 * osc(73.4 * t) + 0.026 * osc(110 * t), 0, 0)
stem("wind")
# 铜钟的基模、非整数分音和成对拍频
u = np.maximum(t - bell, 0)
attack = s(bell, bell + 0.011)
for hz, a, dec in [
    (73.42, 0.24, 4.6),
    (147, 0.355, 3.8),
    (193.6, 0.135, 3),
    (222, 0.11, 2.76),
    (304.1, 0.198, 3.7),
    (393.7, 0.169, 3.4),
    (476, 0.094, 1.6),
    (623.4, 0.066, 1.7),
    (802, 0.073, 1.3),
    (1085, 0.07, 1.1),
    (1355, 0.052, 0.94),
    (1726, 0.043, 0.68),
    (2381, 0.043, 0.34),
    (3482, 0.035, 0.14),
]:
    ph = rng.random()
    x = (
        attack
        * a
        * exp(-u / dec)
        * (osc(hz * u + ph) + 0.61 * osc((hz + hz**0.48 * 0.054) * u + ph))
    )
    send(x, rng.uniform(-0.18, 0.18), 0.55)
send((noise(127, 1680) * 0.13 + noise(3000, 8200) * 0.028) * exp(-u * 21) * s(bell, bell + 0.002), 0, 0.48)
stem("bell")
# 雪崩落、石木低鸣、从山门往外掠过的风
for pan in [-0.76, 0.76]:
    send(
        (noise(150, 520) * 0.049 + noise(1800, 5700) * 0.024) * env(1.98, 2.61 + pan * 0.18, 2.91, 3.93),
        pan,
        0.44,
    )
    send(noise(33, 86) * env(2.1, 2.73, 3.12, 4.23) * 0.126, pan * 0.4, 0.36)
    send(
        (noise(51, 162) * 0.076 + noise(550, 1450) * 0.018) * env(3.48, 4.12 - pan * 0.12, 4.23, 5.36),
        pan,
        0.43,
    )
    send((noise(50, 250) * 0.057 + noise(340, 650) * 0.021) * env(5.19, 6.95, 7.1, 8.9), pan, 0.34)
    send(
        (noise(86, 372) * 0.05 + noise(680, 4150) * 0.019) * env(9.39, 9.82, 10.06, 11.58),
        pan * 0.4 - 0.25,
        0.65,
    )
    send(noise(156, 740) * env(12.54, 13.47, 13.55, 14.89) * 0.062, pan, 0.3)
for i in range(307):
    at = rng.uniform(2.23, 3.51)
    j = int(at * sr)
    ln = int(rng.uniform(0.012, 0.08) * sr)
    q = np.arange(ln) / sr
    p = exp(-q * 5 / (ln / sr)) * rng.uniform(0.014, 0.072) * rng.standard_normal(ln)
    mix[:, j : j + ln] += p * np.array([[rng.random()], [rng.random()]])
stem("snow")
# 呼吸式弓弦和声，D 小调转到开放五度
for start, peak, hold, end, freqs, amp in [
    (0.1, 1.47, 1.55, 2.16, [146.83, 220, 293.66], 0.024),
    (2.8, 5.74, 6.48, 7.81, [55, 110, 164.81, 220, 261.63, 329.63], 0.047),
    (4.69, 6.87, 7.15, 8.53, [87.31, 174.61, 349.23, 440], 0.049),
    (6.63, 8.47, 9.86, 12.7, [36.71, 73.42, 110, 146.83, 220, 293.66, 440], 0.085),
    (8.09, 9.88, 10.65, 12.22, [174.61, 261.63, 349.23, 523.25], 0.039),
    (10.47, 11.9, 12.44, 14.5, [48.999, 98, 146.83, 196.0, 246.94, 293.66, 392], 0.062),
    (11.75, 13.06, 13.19, 14.83, [73.42, 110.0, 146.83, 220, 293.66], 0.042),
]:
    level = env(start, peak, hold, end)
    for f in freqs:
        for j in range(4):
            phase = (
                t * f * (1 + rng.normal() * 0.00165)
                + rng.random()
                + 0.026 * sin(t * 29 + rng.random() * 6)
                + 0.061 * sin(t * 5 + rng.random() * 6)
            )
            y = (
                osc(phase)
                + 0.39 * osc(2 * phase)
                + 0.225 * osc(phase * 3)
                + 0.088 * osc(phase * 4)
                + 0.065 * osc(phase * 5)
                + 0.041 * osc(phase * 6)
            )
            send(level * y * amp * 0.49 * (110 / f) ** 0.28, (-0.81 + 0.54 * j) * min(1, f / 139), 0.66)
stem("strings")
# 古琴泛音
for at, f, a in [
    (0.34, 587.33, 0.061),
    (1.08, 440, 0.049),
    (5.2, 293.66, 0.048),
    (5.95, 440, 0.048),
    (7.6, 587.33, 0.065),
    (8.72, 880, 0.045),
    (10.97, 659.25, 0.058),
    (12.12, 440, 0.059),
    (12.93, 587.33, 0.05),
]:
    u = np.maximum(0, t - at)
    chord = sum(
        osc(u * f * i * stretch) * exp(-u * (0.94 + 0.61 * i)) / i**1.21
        for i, stretch in [(1, 1), (2, 1.0004), (3, 1.0009), (4, 1.0016), (6, 1.0036)]
    )
    send(chord * a * s(at, at + 0.006), 0.28, 0.89)
stem("qin")
# 揭晓时的低频与鲸歌
for at, vol in [(2.66, 0.18), (7.76, 0.41)]:
    u = np.maximum(0, t - at)
    send(s(at, at + 0.022) * vol * exp(-u * 1.72) * osc(36.71 * u + 3.1 * (1 - exp(-u * 10))), 0, 0.47)
phase = np.cumsum(132 + 82 * s(7.6, 8.71) - 66 * s(8.72, 10.21) + 1.82 * sin(16 * t)) / sr
send(
    (osc(phase) + 0.44 * osc(phase * 2) + 0.13 * osc(phase * 3)) * 0.113 * env(7.65, 8.49, 8.76, 10.44),
    -0.28,
    1.3,
)
stem("whale")
control.stdin.close()
if control.wait() != 0:
    raise RuntimeError("引擎包络求值失败")
# 山谷中的早反射和扩散混响
for ch in range(2):
    z = np.arange(3 * sr) / sr
    h = rng.normal(size=len(z)) * exp(-z * 1.89) * (1 - exp(-z * 12))
    h[: int(0.045 * sr)] = 0
    h *= 0.44 / np.linalg.norm(h)
    for delay, a in [(0.082, 0.22), (0.159, 0.17), (0.247, 0.13), (0.429, 0.092), (0.56, 0.061)]:
        h[int((delay + rng.uniform(-0.014, 0.014)) * sr)] += a
    mix[ch] += np.fft.irfft(
        np.fft.rfft(bus[ch] * 0.67 + bus[1 - ch] * 0.33, n * 2) * np.fft.rfft(h, n * 2)
    )[:n]
stem("valley")
Path("stems.json").write_text(json.dumps(tracks))
