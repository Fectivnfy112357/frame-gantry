from pathlib import Path
import os
import sys
from PIL import Image, ImageDraw, ImageFont
from math import pi, sin, cos
import numpy as np

out = Path(sys.argv[1]) / 'textures'
out.mkdir(parents=True, exist_ok=True)
fonts = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
def font_path(variable, *choices):
    if os.environ.get(variable):
        return os.environ[variable]
    for path in choices:
        if Path(path).is_file():
            return str(path)
    raise FileNotFoundError(f'请通过 {variable} 指定字体文件')

latin = font_path('ESTUARY_LATIN_FONT', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
                  fonts / 'arialbd.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf')
cjk = font_path('ESTUARY_CJK_FONT', '/usr/share/fonts/opentype/noto/NotoSansCJK-Black.ttc',
                fonts / 'msyhbd.ttc', fonts / 'simhei.ttf', '/System/Library/Fonts/PingFang.ttc')
cjk_index = int(os.environ.get('ESTUARY_CJK_INDEX', '2' if Path(cjk).name.startswith('NotoSansCJK') and cjk.lower().endswith('.ttc') else '0'))
rng = np.random.default_rng(607)
atlas = Image.new('RGB', (2048, 6144))
names = ['瞳孔','潮汐','极昼','义体','電脳城','深夜食堂','霓虹港','空轨','星屿','酸素','黑潮','光速','东区','雨街','空港','南环']
roman = ['IRIS   /   OPTICS','NAMI','SOLAR','BIO +','BYTE','NOODLE','B A Y','M E T R O','ORBIT','O2','DIVE','LUX','EAST','RAIN','PORT','RING']
for i, title in enumerate(names):
    fg,bg=[('#ff375b','#160721'),('#3ffff9','#05243a'),('#ffbf39','#321231'),('#ff4cab','#1c0831'),('#ff4926','#190e18'),('#ffbe69','#401318'),('#54faff','#002158'),('#ddff7c','#112732')][i%8]
    card=Image.new('RGB',(512,768),bg)
    d=ImageDraw.Draw(card)
    def text(x,y,label,size,ink='white',zh=False):
        font=ImageFont.truetype(cjk if zh else latin,size,index=cjk_index if zh else 0)
        d.text((x,y),label,font=font,anchor='mm',fill=ink)
    d.rectangle((18,18,494,750),outline=fg,width=4)
    if i<4:
        text(256,67,'N E O    •    2 1 9 6      /      0'+str(i+1),19,fg)
        if i==0:
            for r in range(218,62,-1):
                d.ellipse((256-r,309-r,256+r,309+r),outline=(int(250*(.6+.36*cos(r*.06))),20,58))
            for j in range(2200):
                a=rng.uniform(0,2*pi)
                r=rng.uniform(77,197)
                l=rng.uniform(-19,24)
                d.line([(256+k*cos(a),309+k*sin(a)) for k in [r,r+l]],fill=rng.choice(['#ff9988',fg,bg,'#f31143']),width=2)
            for r in [58,63,75,178,204,208]:
                d.ellipse((256-r,309-r,256+r,309+r),outline='white',width=2)
            d.ellipse((285,212,334,261),fill='white')
            d.rectangle((50,306,462,310),fill='white')
        elif i==1:
            for j in range(64):
                d.line([(x,300+90*sin(x*.014+j*.05)+2*j+52*sin(x*.023-j*.027)) for x in range(28,485)],fg,3)
            d.ellipse((148,124,364,340),fill='#ff4340')
        elif i==2:
            for r in range(181,0,-1):
                d.ellipse((256-r,300-r,256+r,300+r),outline=(255,207-r//2,55),width=2)
            for j in range(14):
                d.rectangle((25,300+j*15,488,301+j*16),fill=bg)
            for j in range(5):
                d.polygon([(28,531),(28,450)]+[(x,420+j*19+38*sin(.012*x+j)+rng.uniform(-6,6)) for x in range(32,483,4)]+[(484,531)],fill=bg,outline=fg)
        else:
            for j in range(42):
                a=j*.2
                y=j*9+129
                d.line((256+155*cos(a),y,256-155*cos(a),y+38),fg,3)
                for s in [-1,1]:
                    x=256+s*155*cos(a)
                    t=y+19-19*s
                    d.ellipse((x-8,t-8,x+8,t+8),fill='white' if s==1 else fg)
        text(256,593,title,102,'white',True)
        text(256,695,roman[i],42,fg)
    elif i<12:
        for j,c in enumerate(title):
            text(256,62+564*(j+.5)/len(title),c, int(510/len(title)),fg,True)
        d.rectangle((28,631,484,738),fill=fg)
        text(256,686,roman[i],68,bg)
    else:
        d.rectangle((29,29,483,131),fill=fg)
        text(256,78,roman[i]+'   /   0'+str(i-9),54,bg)
        text(256,251,title,162,'white',True)
        for j in range(3):
            x=110+j*143
            d.polygon([(x-58,442),(x,356),(x+58,442),(x+26,442),(x+26,580),(x-26,580),(x-26,442)],fill=fg)
        text(256,661,'EXPRESS   •   '+str(i*100)+' M',35,fg)
    atlas.paste(card,(i%4*512,i//4*768))
for i,word in enumerate(['FLUX','AURA','EV:01','零界','RELAY','SOMA','霓光','CIVIC','立体','MIND','OCEAN','雷電','PHASE','CODE','空構','NOVA']):
    tint=np.array([[.09,.97,1],[1,.42,.08],[.94,.05,.26],[.37,.1,1],[.1,1,.48],[.96,.82,.32],[.13,.49,1],[1,.11,.54]][i%8])
    y,x=np.mgrid[0:768,0:512]/512
    x-=.5
    y-=.72
    radius=np.hypot(x,y)
    phase=np.arctan2(y,x)
    if i%4==0:
        mask=np.sin(radius*28+phase*3+np.sin(y*9)*3)
    elif i%4==1:
        mask=np.cos(35*x+np.sin(y*7+i)*4)+np.sin(y*12)
    elif i%4==2:
        mask=np.cos(20*radius+5*np.cos(phase*4+radius*6+i))
    else:
        mask=np.sin((x+y)*14+.6*np.floor(7*x))*.85
    val=np.clip(.46+.36*mask,0,1.4)
    field=val[:,:,None]*tint+(val**5)[:,:,None]*tint[::-1]
    if i%3==2:
        field*=.15
    card=Image.fromarray(np.clip(255*field,0,255).astype('uint8'))
    d=ImageDraw.Draw(card)
    for k in range(21):
        u=22+k*23
        d.line((u,25,u,35 if k%5 else 47),fill='white',width=2)
    if i%3==2:
        for k in range(3):
            d.polygon([(83+88*k,402),(147+88*k,218),(214+88*k,218),(150+88*k,402)],fill=tuple((255*tint).astype(int)))
    if i in [3,6,8,11,14]:
        text(256,232,word[0],207,'white',True)
        text(256,477,word[1],207,'white',True)
    else:
        text(256,517,word,110 if len(word)<5 else 96)
    text(256,690,'F U T U R E   •   '+str(811+i),25)
    atlas.paste(card,(i%4*512,3072+i//4*768))
atlas.save(out/'district.png')

# 无缝多尺度噪声，分离基层、破损和颗粒。
def noise(n):
    src=rng.normal(0,1,(n,n)).astype('f')
    tile=Image.fromarray(np.pad(src,2,mode='wrap'))
    size=1024//n
    return np.asarray(tile.resize((1024+4*size,)*2,Image.Resampling.BICUBIC))[2*size:-2*size,2*size:-2*size]
a,b,c,d,e,f,g=[noise(2**k) for k in [3,4,5,6,8,9,10]]
field=np.stack([a+.65*b+.4*c+.25*d+.14*e, .65*d+.5*e+.5*f+.32*g,g],-1)
Image.fromarray(np.clip(128+42*field,0,255).astype('uint8')).save(out/'aggregate.png')
# 暮色中的幕墙。以整间办公室为单位安排开灯范围，避免远处每扇窗变成独立的亮点。
sheet = Image.new('RGB', (2048, 2048), (16, 23, 31))
draw = ImageDraw.Draw(sheet)
for level in range(32):
    y = level * 64
    lobby = level in (3, 14, 21, 30)
    x = 0
    while x < sheet.width:
        end = min(sheet.width, x + int(rng.integers(6, 17)) * 32)
        if sheet.width - end < 6 * 32:
            end = sheet.width
        occupied = lobby or rng.random() < .19
        tone = np.array((133, 105, 78) if occupied else (30, 43, 56))
        tone = tone * rng.uniform(.65, 1.04) if occupied else tone * rng.uniform(.86, 1.08)
        def shade(k):
            return tuple(np.clip(k * tone, 0, 255).astype(int))

        # 从亮天花向室内后墙衰减。灯槽与窗帘跨越多个玻璃分格。
        for j in range(2, 51):
            draw.line((x, y+j, end-1, y+j), fill=shade(.58 + .55 * (1-j/51)**2))
        if occupied:
            draw.rectangle((x+9, y+6, end-10, y+9), fill=shade(1.54))
            draw.rectangle((x+23, y+36, end-23, y+39), fill=shade(.34))
            for u in range(x+32, end-32, 56):
                draw.rectangle((u, y+28, u+17, y+36), fill=shade(.25))
        if rng.random() < .46:
            edge = x + int(rng.integers(2, 5)) * 32
            drop = int(rng.integers(16, 34))
            draw.rectangle((x, y+2, edge-1, y+drop), fill=shade(.79))
            for j in range(5, drop, 4):
                draw.line((x, y+j, edge-1, y+j), fill=shade(.58))
        x = end
    draw.line((0, y+51, sheet.width, y+51), fill=(42, 52, 61), width=2)
    if lobby:
        draw.line((0, y+54, sheet.width, y+54), fill=(145, 107, 71), width=3)
# 竖向压条跨层连续，保持楼板与立面的水平暗缝。
for x in range(0, sheet.width, 32):
    draw.line((x, 0, x, sheet.height), fill=(13, 20, 28), width=2 if x % 128 == 0 else 1)
sheet.save(out/'glass.png')
