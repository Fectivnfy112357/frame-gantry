from pathlib import Path
import json
import sys
import wave
import numpy as np

root = Path(sys.argv[1])
doc = json.loads((root / 'flight.json').read_text())
fps = doc['doc']['composition']['fps']
path = doc['path']
duration = len(path) / fps
rate = 48000
rng = np.random.default_rng(516)
tau = 2*np.pi
bus = np.zeros((round(duration*rate), 2))
wet = bus.copy()

def time(d):
    return np.arange(round(d*rate))/rate

def ease(x):
    v = np.clip(x, 0, 1)
    return v*v*(3-2*v)

def noise(t, low, high):
    f = np.fft.rfftfreq(len(t), 1/rate)
    band = (1-1/(1+(f/low)**6))/(1+(f/high)**6)
    v = np.fft.irfft(np.fft.rfft(rng.normal(size=len(t)))*band, n=len(t))
    return v/np.std(v)

def add(when, sound, pan=0, echo=.0):
    start = round(when*rate)
    stop = min(len(bus), start+len(sound))
    if stop<=0 or start>=stop:
        return
    gain = np.sqrt(np.array([1-pan,1+pan]).T)
    sample = sound[:,None]*gain
    target = slice(max(start,0),stop)
    src = sample[max(0,-start):stop-start]
    bus[target] += src
    wet[target] += echo*src

def freq(midi):
    return 440*2**((midi-69)/12)

# 每一座临近梁桥按相机轨迹解算经过时刻，近处的破风声和低频冲击分别定位。
distance = np.array([p['z'] for p in path])
def pass_at(z):
    return np.interp(z, distance[::-1], np.array(doc['times'])[::-1])

def flyby(at, duration, hz, amp, side):
    t = time(duration*2)-duration
    x = t/duration
    env = np.exp(-np.abs(x)*5)*ease(6*(1-np.abs(x)))
    angle = tau*hz*(t-.32*np.sqrt(t*t+(.1*duration)**2))
    tonal = np.sin(angle)+.22*np.sin(2.003*angle)
    wind = noise(t,91,840)+.27*noise(t,1150,5200)
    add(at-duration,amp*env*(.48*tonal+.78*wind),side*np.tanh(x*6),.16)

for i,z in enumerate([2417,2120,1937.5,1825,1692,1444,1222,990,789,652,535,284]):
    flyby(pass_at(z),.86 if z>1600 else .64,106+i*7,.081 if z>1444 else .136,(-1)**i*.86)
for k,z in enumerate(np.arange(1320,901,-36)):
    flyby(pass_at(z),.29,230+k*13,.048,-.64)
for k in range(17):
    flyby(pass_at(1126.4-k*5.4),.064,372,.027,.42)

t = time(duration)
speed = np.interp(t,doc['times'],np.abs(np.gradient(distance))*fps)
height = np.interp(t,doc['times'],[p['y'] for p in path])
for side in [-1,1]:
    air = .023*noise(t,32,154)+.006*noise(t,460,2750)+.0028*noise(t,2100,7700)
    add(0,air*(.59+speed/214+.18*np.sin(3*t+side)),side*.86)
    add(0,.011*noise(t,730,5600)*np.exp(-height*.075),side*.72)
phase = tau*np.cumsum(44+speed*.19)/rate
add(0,(np.sin(phase)+.37*np.sin(phase*2.007)+.077*np.sin(phase*7))*.028)

# 电声低音和短促金属琶音。过舱门后撤掉鼓点，留出港池的空间声。
chords = [[26,45,52,53,60,64],[22,41,48,53,57,60],[24,43,50,55,60,64],[21,40,48,52,55,60]]
for bar in range(11):
    at=bar*2
    chord=chords[[0,1,2,0,0,3,1,2,3,1,0][bar]]
    a=time(2.58)
    pad=ease(a/.44)*ease((2.57-a)/.65)
    for j,key in enumerate(chord[1:]):
        for side in [-1,1]:
            p=tau*freq(key)*(1+.0024*side)*a+side*j
            tone=sum(np.sin(p*m+.27*np.sin(a*(j+1)*.4))/m**1.57 for m in range(1,8))
            add(at-.14,.017*pad*tone,side*.72,.59)
    for sub in range(8):
        onset=at+sub*.25
        a=time(.33)
        p=tau*freq(chord[0]+(12 if sub in (3,6) else 0))*a
        amp=(.112 if sub%2==0 else .061) if bar<9 else .047
        bass=np.sin(p)+.38*np.sin(2*p)+.23*np.sin(3*p)+.15*np.sin(5*p)
        add(onset,bass*ease(a/.016)*np.exp(-a*6)*ease((.33-a)/.09)*amp)
        if 3<=bar<9 and sub%2==0:
            a=time(.4)
            thump=np.sin(tau*(48*a+4.3*(1-np.exp(-a*36))))
            add(onset,.239*thump*ease(a/.002)*np.exp(-9*a))
            if sub%4==2:
                a=time(.25)
                add(onset,.086*noise(a,860,7600)*np.exp(-a*23),0,.51)
        if 3<=bar<9:
            a=time(.122)
            add(onset+.125,noise(a,5600,12000)*np.exp(-a*62)*(.02 if sub%2 else .011),.53*(-1)**sub)
        if sub in ([0,3] if bar<3 or bar>=9 else [0,1,3,4,6,7]):
            a=time(1.34)
            note=chord[[3,4,2,5,1,2,4,3][sub]]+12
            p=tau*freq(note)*a
            bell=np.sin(p+.89*np.sin(p*2.007)*np.exp(-a*16))+.19*np.sin(p*3.011)
            add(onset,bell*np.exp(-a*5.93)*ease(a/.006)*.041,.55*np.sin(onset*6),.8)

for j,d in enumerate([.248,.371,.506,.743,1.123,1.498]):
    i=round(rate*d)
    bus[i:] += wet[:-i,::(-1 if j%2 else 1)]*.43*np.exp(-d*1.52)
bus*= (ease(t/.31)*ease((duration-t)/.76))[:,None]
bus=np.tanh(bus*1.63)
bus*=.84/np.max(np.abs(bus))
with wave.open(str(root/'transit.wav'),'wb') as handle:
    handle.setparams((2,2,rate,0,'NONE','NONE'))
    handle.writeframes((bus*32767).astype('<i2').tobytes())
print(len(bus),'samples per channel')
