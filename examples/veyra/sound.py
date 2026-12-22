import wave
import numpy as np
from pathlib import Path

# 120 BPM，逐样本生成，剪辑点采用半秒拍或整拍
rate = 48000
samples = 30 * rate
target = np.zeros((samples, 2))
air = target.copy()
music = air.copy()
rhythm = air.copy()
rng = np.random.default_rng(33819)
tau = np.pi*2
def hz(n):
    return 440*2**((n-69)/12)
def clock(duration):
    return np.arange(round(duration*rate))/rate
def rise(t,d):
    x=np.clip(t/d,0,1)
    return x*x*(3-2*x)
def add(bus,start,y,pan=0,wet=0):
    p=int(round(rate*start))
    n=min(samples-p,len(y))
    if n<=0 or p<0:return
    g=np.sqrt(np.array([1-pan,1+pan]))
    x=y[:n,None]*g
    bus[p:p+n]+=x
    air[p:p+n]+=x*wet
def noise(t,lo,hi):
    a=rng.standard_normal(len(t))
    f=np.fft.rfftfreq(len(t),1/rate)
    filt=1/(1+(f/hi)**6)*(1-1/(1+(f/lo)**6))
    v=np.fft.irfft(np.fft.rfft(a)*filt,len(t))
    return v/np.std(v)
def pluck(at,note,amp,pan=0,d=.42,metal=0):
    t=clock(d*4);x=hz(note)*tau*t
    m=np.exp(-t*11)
    y=np.sin(x+.77*m*np.sin(2.003*x))
    y+=.38*np.sin(2.002*x)*np.exp(-t/d)+.31*np.sin(3.005*x)*np.exp(-t/d*1.4)
    y+=.18*np.sin(4.997*x)*m+.12*np.sin(7.01*x)*np.exp(-t*27)
    if metal:
        y+=metal*(np.sin(2.73*x)*np.exp(-t*7)+.52*np.sin(6.18*x)*np.exp(-t*22))
    y*=np.exp(-t/d)*rise(t,.0025)*rise(4*d-t,.06)
    add(music,at,amp*y,pan,.65)
    add(music,at+.375,.23*amp*y,-pan*.6,.54)
    add(music,at+.75,.088*amp*y,pan,.41)
def kick(at,a):
    t=clock(.49)
    p=tau*(50*t+97*.034*(1-np.exp(-t/.034))+3.9*(1-np.exp(-t*850))*.095)
    y=np.tanh(1.55*np.sin(p)+.22*np.sin(2*p)*np.exp(-t*13))*.84
    y*=rise(t,.001)*np.exp(-7.7*t)*rise(.455-t,.1)
    y+=noise(t,950,7900)*np.exp(-520*t)*.24
    add(rhythm,at,a*y)
def bass(at,n,amp,d):
    t=clock(d)
    x=tau*hz(n)*t
    y=np.sin(x)+.35*np.sin(x*2)*np.exp(-2*t)+.22*np.sin(3*x)+.14*np.sin(5*x)*np.exp(-8*t)+.085*np.sin(6*x)*np.exp(-10*t)
    y*=np.exp(-1.6*t)*rise(t,.017)*rise(d-t,.068)
    add(music,at,amp*y)
def tick(at,a,pan,p=1.):
    t=clock(.095)
    y=noise(t,2200,11100)*np.exp(-t*190)+.45*np.sin(tau*p*1731*t)*np.exp(-t*132)+.35*np.sin(tau*p*517*t)*np.exp(-t*61)
    add(rhythm,at,a*y*rise(.095-t,.016),pan,.53)
def pad(at,chord,d,a):
    t=clock(d+.9)
    w=rise(t,.42)*rise(d+.9-t,1.02)
    for j,k in enumerate(chord):
        for det,pan in [(-.0032,-.74),(.0021,.74)]:
            x=tau*t*hz(k)*(1+det)+rng.random()*tau
            y=sum(np.sin(h*x+.24*np.sin(tau*t*.28*h))/h**1.79 for h in range(1,7))
            add(music,at,a*w*y*(1+.28*np.cos(4*t+j)),pan,.66)
def sweep(end,d,a,lo=100,hi=3100,tail=.47):
    t=clock(d+tail)
    amp=rise(t,d)**2*np.exp(-np.maximum(0,t-d)*4/tail)*rise(d+tail-t,.09)
    for side in (-1,1):
        y=noise(t,lo,hi)*.58+noise(t,hi,hi*2.4)*.18
        add(rhythm,end-d,y*amp*a,.74*side,.36)
def snap(at,a):
    t=clock(.22)
    n=noise(t,810,9700)
    y=sum(np.where(t>q,np.exp(-(t-q)*110),0) for q in (0,.007,.017))
    y+=.35*np.exp(-20*t)
    y*=n+.43*np.sin(t*tau*216)
    add(rhythm,at,a*y*rise(.22-t,.032),.13,.43)
def hat(at,a,tail,pan):
    t=clock(tail*7)
    y=noise(t,6400,14300)*np.exp(-t/tail)
    add(rhythm,at,a*y,pan,.17)
# F#m9 / Dmaj9 / Aadd9 / E6 的疏密变化
chords=[[45,52,56,61,68],[50,54,57,61,64],[45,52,59,61,64],[47,52,56,59,61]]
roots=[30,26,33,28]
for a,c,d,b in [(0,0,3,.017),(3,1,3,.024),(6,2,2,.034),(8,3,1,.028),(9,0,2,.023),(11,1,1,.021),(12,0,2.5,.009),(14.5,3,1,.022),(15.5,0,1.5,.023),(17,1,2,.038),(19,3,1.5,.038),(20.5,2,1.5,.027),(22,3,1.5,.026),(23.5,1,1.5,.031),(25,3,1.5,.03),(26.5,2,2.66,.03)]:
    pad(a,chords[c],d,b)
    if a in (0,3,9,11,14.5,26.5):bass(a,roots[c],.17 if a!=26.5 else .29,d*.87)
for a,d,g in [(1,.94,.063),(3,.59,.093),(6,1.1,.12),(9,.68,.097),(12,.7,.091),(15.38,.88,.128),(17,.7,.06),(20.48,1.08,.132),(23.5,.6,.071),(26.5,1.02,.09)]:
    sweep(a,d,g)
# 启动提示音与旋钮的细密咔哒
tick(.12,.088,-.34,.55)
kick(.12,.25)
tick(.91,.14,-.03,.8)
pluck(.96,73,.118,-.18,.41,.19)
pluck(1.1,80,.074,.29,.5,.16)
bass(1.08,30,.2,1.57)
for i in range(22):
    phase=np.interp((i+.5)/22, np.linspace(0,1,500)**2*(3-2*np.linspace(0,1,500)),np.linspace(0,1,500))
    tick(3.25+phase*2.39,.036+(.019 if i%4==0 else 0),.59-phase, .59+i*.032)
for a in (3,6,9,15.38,20.5,23.5,26.5):
    kick(a,.48 if a!=15.38 else .14)
for t,n in [(3,66),(3.75,69),(4.5,73),(5.25,76),(5.75,80),(6,81),(6.75,76),(7.25,73),(7.75,71),(8,68),(8.75,64),(9,66),(9.75,73),(10.5,76),(11,78),(11.75,76)]:
    pluck(t,n,.09,.38*np.sin(t*3),.34,.11)
for at,n in [(6,33),(7,33),(8,28),(20.5,33),(21.5,33),(22,28),(23.5,26),(24.5,26),(25,28),(26,28)]:
    bass(at+.055,n,.24,.453)
    bass(at+.57,n+12,.11,.235)
    if at not in (6,20.5,23.5):kick(at,.414)
for at in (6.5,7.5,8.5,9.5,10.5,11.5,21,22.5,24,25.5):
    snap(at,.075)
    tick(at,.06,-.43,.74)
for at in np.arange(6.25,11.8,.5):
    hat(at,.034,.045,-.41)
    hat(at+.128,.018,.02,.32)
# 爆炸图与振膜实动，逐拍 500ms
for a in (9.22,9.49,9.82,10.18,10.63):
    tick(a,.085,np.sin(a*8)*.43,.77)
    pluck(a,49,.048,.58,.12,.27)
for j in range(17):
    a=12+j*.5
    if j==5:continue
    n=30 if j<=9 else 26 if j<14 else 28
    kick(a,.5 if j<5 else .41)
    if j<5:
        tick(a+.015,.078,.38*(-1)**j,.53)
        pluck(a+.008,[42,49,54,61,54][j],.12,.28*np.cos(j),.132,.24)
    bass(a+.053,n,.28,.435)
    if j%2==1 and j>5:snap(a,.078)
    if j>5:
        hat(a+.25,.033,.05,.42)
        hat(a+.373,.015,.028,-.47)
        pluck(a+.25,[68,66,73,71][j%4],.045,.62*np.sin(j),.24)
for a in (15.31,15.36,15.41,20.5,20.58,21.03,22.05,23.55,24.37,26.5):
    tick(a,.096,np.sin(a*2)*.49,.68)
for t,n in [(17,78),(17.375,81),(18,85),(18.75,80),(19.25,78),(19.75,76),(20.5,73),(21.25,76),(21.625,73),(22,71),(22.75,68),(23.5,69),(24.25,73),(24.75,76),(25,80),(25.75,76),(26.5,73),(26.875,76),(27.25,81)]:
    pluck(t,n,.078 if t<26 else .104,.42*np.sin(1.9*t),.34 if t<26 else .58,.12)
# 构造有早期反射和高频衰减的立体声尾音
for j in range(2):
    t=clock(2.7)
    ir=(noise(t,220,5400)*np.exp(-t*5.7)+noise(t,160,2400)*np.exp(-t*3.6))
    ir*=rise(t-.029,.037)
    ir*=.43/np.linalg.norm(ir)
    ir[int((.074+.011*j)*rate)]+=.24
    L=1<<(samples+len(t)-1).bit_length()
    air[:,j]=np.fft.irfft(np.fft.rfft(air[:,j],L)*np.fft.rfft(ir,L),L)[:samples]
t=clock(30)
duck=1-.26*np.exp(-10*(t%.50))*(t>=6)*(t<26.5)
target=music*duck[:,None]+rhythm+air
target=np.tanh(target*1.67)*.755
target*=rise(29.985-t,.97)[:,None]
print('peak, rms',np.max(abs(target)),np.std(target))
with wave.open(str(Path(__file__).with_name("pulse.wav")),'wb') as out:
    out.setnchannels(2)
    out.setsampwidth(2)
    out.setframerate(rate)
    out.writeframes(np.rint(target*32767).astype('<i2').tobytes())
