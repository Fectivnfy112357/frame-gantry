import json
import subprocess
import sys
import wave
from pathlib import Path
import numpy as np

here = Path(__file__).resolve().parent
path = here / (sys.argv[1] if len(sys.argv)>1 else 'VEYRA-PULSE-01-Engine.mp4')
def decode(*args):
    return subprocess.check_output(['ffmpeg','-v','error','-xerror','-i',str(path),*args,'pipe:1'])
def probe(*args):
    return json.loads(subprocess.check_output(['ffprobe','-v','error',*args,'-of','json',str(path)]))
streams = probe('-show_streams')['streams']
assert len(streams)==2
assert all(float(s['start_time'])==0 and float(s['duration'])==30 for s in streams)
pts = probe('-select_streams','v:0','-show_frames','-show_entries','frame=best_effort_timestamp_time')['frames']
assert len(pts)==720
assert max(abs(float(s['best_effort_timestamp_time'])-i/24) for i,s in enumerate(pts))<.000001
rgb = np.frombuffer(decode('-map','0:v:0','-vf','scale=320:180','-pix_fmt','rgb24','-f','rawvideo'),np.uint8).reshape(-1,180,320,3)
assert len(rgb)==720
deltas = np.mean(np.abs(np.diff(rgb.astype(np.int16),axis=0)),axis=(1,2,3))
assert np.min(rgb.max(axis=(1,2,3)))>0
with wave.open(str(here/'pulse.wav')) as w:
    ref=np.frombuffer(w.readframes(w.getnframes()),'<i2').astype(float).reshape(-1,2)/32768
pcm = np.frombuffer(decode('-map','0:a:0','-f','f32le'),'<f4').reshape(-1,2)
assert len(pcm)>=len(ref)==1440000
# 每秒独立复核左右声道音画原点
lags=[]
similarity=[]
for j in range(30):
    a,b=j*48000,(j+1)*48000
    for k in (0,1):
        x=ref[a:b,k]
        y=pcm[a:b,k]
        r=np.fft.irfft(np.fft.rfft(x)*np.fft.rfft(y).conj())
        shift=int(r.argmax())
        if shift>24000:shift-=48000
        lags.append(shift)
        similarity.append(float(np.corrcoef(x,y)[0,1]))
print('earliest/latest PCM peak shift, samples',min(lags),max(lags),'weakest correlation',min(similarity))
print('frame mean change min/max, zero pairs',deltas.min(),deltas.max(),(deltas==0).sum())
cuts=[0,72,144,216,288,348,408,492,564,636,720]
stats=[]
for a,b in zip(cuts,cuts[1:]):
    d=deltas[a:b-1]
    stats.append(dict(first=a,last=b-1,difference_at_cut=round(float(deltas[a-1]),3) if a else None,within_min=round(float(d.min()),4),within_median=round(float(np.median(d)),3),within_max=round(float(d.max()),3),max_at=int(a+d.argmax()+1)))
print(*stats,sep='\n')
report=dict(frames=len(rgb),fps=24,reference_samples=len(ref),decoded_samples=len(pcm),extra_padding=len(pcm)-len(ref),lags=lags,minimum_correlation=min(similarity),zero_pairs=int((deltas==0).sum()),shots=stats)
path.with_suffix('.review.json').write_text(json.dumps(report,indent=2))
assert max(map(abs,lags))<2 and min(similarity)>.95
assert not np.any(deltas==0)
