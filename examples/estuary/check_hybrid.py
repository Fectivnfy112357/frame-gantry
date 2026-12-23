"""Check the captured hybrid film and its camera and district records."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
import json
import math
from pathlib import Path
import re
import subprocess
import sys

import numpy as np


def scene(preview):
    city = json.loads((preview / 'districts.json').read_text(encoding='utf8'))
    sites = city['sites']
    kinds = Counter(s['kind'] for s in sites)
    expected = {(125*i+62.5, 125*j+62.5) for i in range(-25, 25) for j in range(-32, 32)
                if not (-4 <= i < 4 and -8 <= j < 2)}
    if ({(s['x'], s['z']) for s in sites} != expected or len(sites) != len(expected)
            or kinds['block']*4 != len(sites) or city['width']*city['length'] != 50_000_000):
        raise ValueError('unexpected district layout')
    flight = json.loads((preview / 'flight.json').read_text(encoding='utf8'))
    lines = (preview / 'views.log').read_text(encoding='utf8').splitlines()
    prefix = '__renderSdk:adopted-view '
    views = [json.loads(line[len(prefix):]) for line in lines if line.startswith(prefix)]
    if len(views) != 1320 or len(flight['path']) != 1320 or flight['times'] != [i/60 for i in range(1320)]:
        raise ValueError('incomplete flight')
    for i, (view, pos) in enumerate(zip(views, flight['path'])):
        error = math.dist(view['matrix'][12:15], [pos[k] for k in 'xyz'])
        if view['frame'] != i or not error <= 1e-5:
            raise ValueError(f'wrong camera at frame {i}')
    return dict(kinds=kinds, views=len(views))


def probe(film):
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_entries',
        'stream=codec_type,width,height,avg_frame_rate,channels,sample_rate,pix_fmt,duration,channel_layout:format=duration',
        '-of', 'json', str(film)]))
    video = next(s for s in info['streams'] if s['codec_type'] == 'video')
    audio = next(s for s in info['streams'] if s['codec_type'] == 'audio')
    if (video['width'], video['height'], Fraction(video['avg_frame_rate'])) != (1920, 1080, 60):
        raise ValueError(f'unexpected video stream {video}')
    if (audio['channels'], audio['channel_layout'], int(audio['sample_rate'])) != (2, 'stereo', 48000):
        raise ValueError(f'unexpected audio stream {audio}')
    for stream in (info['format'], video, audio):
        if not abs(float(stream['duration']) - 22) <= 0.001:
            raise ValueError(f'unexpected duration {stream}')
    return dict(video=video, audio=audio)


def pictures(film):
    # Retain input timestamps and emit one PTS record per raw frame in the same decode.
    p = subprocess.run([
        'ffmpeg', '-v', 'error', '-xerror', '-copyts', '-i', str(film), '-map', '0:v:0',
        '-vf', 'scale=160:90:flags=area,format=gray', '-fps_mode', 'passthrough',
        '-stats_enc_pre:v', 'pipe:2', '-stats_enc_pre_fmt:v', '{ptsi} {tbi}',
        '-f', 'rawvideo', 'pipe:1'], capture_output=True, check=True)
    pts = np.array([int(t)*float(Fraction(tb)) for t, tb in
                    (line.split() for line in p.stderr.decode().splitlines())])
    if len(pts) != 1320 or len(p.stdout) != 1320*90*160:
        raise ValueError(f'incomplete video decode: {len(pts)} frames')
    errors = np.abs(pts - np.arange(1320)/60)
    if not errors.max() <= 1e-6:
        raise ValueError(f'wrong timestamp at frame {errors.argmax()}')
    luma = np.frombuffer(p.stdout, dtype=np.uint8).reshape(1320, 90, 160)
    avg = luma.mean(axis=(1, 2))
    deltas = np.abs(np.diff(luma.astype('int16'), axis=0)).mean(axis=(1, 2))
    if np.any(deltas == 0) or np.any(luma.max(axis=(1, 2)) == 0):
        raise ValueError('frozen or black frame')
    return dict(timestamps=len(pts), maxTimeError=float(errors.max()),
                minLumaFrame=int(avg.argmin()), maxLumaFrame=int(avg.argmax()),
                meanRange=[float(avg.min()), float(avg.max())],
                largestChanges=(1+np.argsort(deltas)[-10:]).tolist(),
                maxChange=float(deltas.max()), minChange=float(deltas.min()))


def sound(film):
    p = subprocess.run([
        'ffmpeg', '-hide_banner', '-nostats', '-xerror', '-i', str(film), '-map', '0:a:0',
        '-af', 'silencedetect=noise=-50dB:d=0.5,astats=metadata=0:measure_perchannel=Peak_level:'
        'measure_overall=Number_of_samples,loudnorm=print_format=json', '-f', 'null', '-'],
        capture_output=True, check=True)
    log = p.stderr.decode(errors='replace')
    loudness, _ = json.JSONDecoder().raw_decode(log[log.rindex('{'):])
    peak = float(loudness['input_tp'])
    integrated = float(loudness['input_i'])
    # A final AAC frame may include padding beyond the declared track duration.
    samples = int(re.search(r'Number of samples: (\d+)', log).group(1))
    if samples/48000 < 22 - 0.001:
        raise ValueError(f'incomplete audio decode: {samples} samples')
    levels = [float(x) for x in re.findall(r'Peak level dB: (\S+)', log)]
    silences = [float(x) for x in re.findall(r'silence_start: (\S+)', log)]
    if len(levels) != 2 or not all(map(math.isfinite, levels)) or silences:
        raise ValueError(f'silent audio: peaks={levels}, silence starts={silences}')
    if not all(map(math.isfinite, (integrated, peak))) or peak >= 0:
        raise ValueError(f'unexpected true peak {peak}')
    return dict(truePeakDbtp=peak, integratedLufs=integrated, decodedSamples=samples,
                channelPeaksDb=levels, silenceStarts=silences)


def main(root):
    film = root / 'Neon-Estuary-hybrid.mp4'
    result = probe(film)
    with ThreadPoolExecutor(max_workers=1) as pool:
        audio = pool.submit(sound, film)
        result.update(scene(root / 'preview'))
        result.update(pictures(film))
        result['audio'].update(audio.result())
    report = json.dumps(result, ensure_ascii=False, separators=(',', ':'))
    (root / 'hybrid-review.json').write_text(report, encoding='utf8')
    print(report)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
