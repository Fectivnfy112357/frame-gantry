from pathlib import Path
import hashlib
import json
import os
import shutil
import sys
import tempfile
import numpy as np
from PIL import Image

# 合并客户端的分段素材，保留各自的运行凭据。中断的捕获只有原图和日志，不能充当成功的引擎运行。
sources = [Path(arg).resolve() for arg in sys.argv[1:]]
out = Path(__file__).resolve().parents[2] / 'out'
root = Path(tempfile.mkdtemp(prefix='assembly-',dir=sources[0].parent))
print(root,flush=True)
frames = root/'frames'
frames.mkdir()
records, overlaps = [], []
encoder = None
start = 0
inputs = None
with (root/'views.log').open('w') as evidence:
    for index,source in enumerate(sources):
        capture = source/'capture'
        path = json.loads((source/'flight.json').read_text())
        base = source/'components/shots/estuary'
        files = [source/'flight.json',source/'districts.json']+sorted(p for p in base.rglob('*') if p.is_file())
        digest = {str(p.relative_to(source)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
        if inputs is None:
            inputs = digest
            for filename in ['districts.json','flight.json']:
                shutil.copyfile(source/filename,root/filename)
        elif digest!=inputs:
            raise ValueError('changed camera, assets or component')
        receipt = source/'receipt.json'
        if receipt.is_file():
            data = json.loads(receipt.read_text())
            run = data['runId']
            first = data['start']
            directory = capture/'frames'
            offset = 1
            log = (capture/'hyperframes.log').read_text()
            if encoder is not None and encoder!=data['encodeSpec']:
                raise ValueError('different encoding')
            encoder = data['encodeSpec']
            n = data['frames']['count']
        elif os.environ.get('ESTUARY_RECOVER_PREFIX')=='1' and index < len(sources)-1:
            log, = (capture/'captures').glob('*/trace.log')
            log = log.read_text()
            work = next(json.loads(line.split('Debug artifacts enabled ')[1])['workDir'] for line in log.splitlines() if 'Debug artifacts enabled ' in line)
            directory = Path(work)/'captured-frames'
            if not directory.resolve().is_relative_to(out.parent/'node_modules/.debug'):
                raise ValueError('unknown capture directory')
            run = None
            offset = 0
            first = next(json.loads(line.split('__renderSdk:adopted-view ')[1])['frame'] for line in log.splitlines() if '__renderSdk:adopted-view ' in line)
            n = len(list(directory.glob('frame_*.png')))
        else:
            raise ValueError('missing capture receipt')
        if first>start or (index and start-first<2) or first+n<=start:
            raise ValueError('gap or missing overlap')
        # 核对当前分段实际挂载的光追参数。保留原始浏览器记录供封装时复查。
        prefix = '[Browser] estuary:pathTrace '
        traces = [line for line in log.splitlines() if line.startswith(prefix)]
        if not traces or any(json.loads(line[len(prefix):]) != path['shot'] for line in traces):
            raise ValueError('missing or inconsistent path trace evidence')
        print(traces[0],file=evidence)
        views = {}
        for line in log.splitlines():
            if '__renderSdk:adopted-view ' in line:
                view = json.loads(line.split('__renderSdk:adopted-view ')[1])
                views[view['frame']] = line
        records.append(dict(source=source.name,runId=run,first=first,usedFrom=start,last=first+n-1))
        for frame in range(first,first+n):
            src = directory/f'frame_{frame-first+offset:06d}.png'
            dst = frames/f'frame_{frame+1:06d}.png'
            if frame<start:
                delta = np.abs(np.asarray(Image.open(src)).astype('int16')-np.asarray(Image.open(dst)))
                overlaps.append(dict(frame=frame,differentPixels=int(np.count_nonzero(delta.max(axis=2))),maxDelta=int(delta.max())))
                if delta.max()>1:
                    raise ValueError(f'inconsistent overlap at {frame}')
            else:
                print(views[frame],file=evidence)
                os.link(src,dst)
        start = first+n
if start!=len(path['times']) or encoder is None:
    raise ValueError('incomplete flight')
(root/'assembly.json').write_text(json.dumps(dict(segments=records,overlaps=overlaps,inputs=inputs,frames=dict(count=start),encodeSpec=encoder),indent=2))
