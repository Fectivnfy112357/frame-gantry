import json
from pathlib import Path
import subprocess
import sys
import numpy as np

root = Path(sys.argv[1])
out = root / 'release'
film = out / 'Neon-Estuary.mp4'
city = json.loads((root/'districts.json').read_text())
sites = city['sites']
by_kind = {}
for site in sites:
    k = site['kind']
    by_kind[k] = by_kind.get(k, 0) + 1
coordinates = {(s['x'], s['z']) for s in sites}
expected = {(125*i+62.5, 125*j+62.5) for i in range(-25,25) for j in range(-32,32)
            if not (-4<=i<4 and -8<=j<2)}
if coordinates != expected or len(sites)!=len(expected) or by_kind['block']*4!=len(sites):
    raise ValueError('inconsistent site count or position')
if city['width']*city['length']!=50_000_000:
    raise ValueError('unexpected land and water extent')
probe = json.loads(subprocess.check_output(['ffprobe','-loglevel','error','-select_streams','v:0',
    '-show_entries','stream=width,height,avg_frame_rate,pix_fmt:frame=best_effort_timestamp_time','-of','json',str(film)]))
pts = np.array([float(f['best_effort_timestamp_time']) for f in probe['frames']])
if len(pts)!=1320 or not np.allclose(pts,np.arange(1320)/60,atol=1e-6,rtol=0):
    raise ValueError('unexpected output timestamps')

# 全片缩小后检查相邻帧差，挑出亮度极值与变化最快的时刻，供回看原片。
raw = subprocess.check_output(['ffmpeg','-loglevel','error','-xerror','-i',str(film),'-vf','scale=160:90:flags=area,format=gray','-f','rawvideo','-'])
luma = np.frombuffer(raw,dtype=np.uint8).reshape(1320,90,160)
avg = luma.mean(axis=(1,2))
deltas = np.abs(np.diff(luma.astype('int16'),axis=0)).mean(axis=(1,2))
if np.any(deltas==0) or np.any(luma.max(axis=(1,2))==0):
    raise ValueError('frozen or black frame')
result = dict(kinds=by_kind,video=probe['streams'][0],timestamps=len(pts),maxTimeError=float(np.max(np.abs(pts-np.arange(1320)/60))),
    minLumaFrame=int(avg.argmin()),maxLumaFrame=int(avg.argmax()),meanRange=[float(avg.min()),float(avg.max())],
    largestChanges=(1+np.argsort(deltas)[-10:]).tolist(),maxChange=float(deltas.max()),minChange=float(deltas.min()))
print(json.dumps(result,indent=2))
(out/'review.json').write_text(json.dumps(result,indent=2))
