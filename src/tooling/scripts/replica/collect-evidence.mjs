/**
 * 取证据：对三条成片做 ffprobe + sha256，再各解三帧存盘，把结果写成 JSON 与 markdown 片段。
 * 只读产物，不改产物。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../../../', import.meta.url)))
const films = [
  { id: 'cmp', ref: 'MiniMax M4 vs Opus 5.5 [BV1Zpk4z8EAV]', dir: 'out/replica/film-cmp', fps: 30 },
  { id: 'hud', ref: 'Minimax M4 眼中的 world.execute(me); [BV154kmzEEeW]', dir: 'out/replica/film-hud', fps: 30 },
  { id: 'desk', ref: '【4K】如果聊天窗口就是她的整个世界 [BV1xCai6aE9g]', dir: 'out/replica/film-desk', fps: 24 }
]
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
mkdirSync(join(root, 'out/replica/evidence'), { recursive: true })
const out = []
for (const f of films) {
  const mp4 = join(root, f.dir, 'out.mp4')
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,r_frame_rate,nb_frames,pix_fmt',
      '-show_entries',
      'format=duration,size',
      '-of',
      'json',
      mp4
    ],
    { encoding: 'utf8' }
  )
  const p = JSON.parse(probe.stdout)
  const s = p.streams[0]
  const bytes = statSync(mp4).size
  const digest = sha(readFileSync(mp4))
  const total = Number(s.nb_frames)
  const picks = [1, Math.round(total / 2), total]
  const frames = []
  for (const n of picks) {
    const dst = join(root, 'out/replica/evidence', f.id + '-f' + String(n).padStart(6, '0') + '.png')
    const r = spawnSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-i',
        mp4,
        '-vf',
        'select=eq(n\\,' + (n - 1) + ')',
        '-fps_mode',
        'passthrough',
        '-frames:v',
        '1',
        dst
      ],
      { encoding: 'utf8' }
    )
    frames.push({
      frame: n,
      png: 'out/replica/evidence/' + f.id + '-f' + String(n).padStart(6, '0') + '.png',
      sha256: r.status === 0 ? sha(readFileSync(dst)) : 'failed',
      size: r.status === 0 ? statSync(dst).size : 0
    })
  }
  out.push({
    id: f.id,
    reference: f.ref,
    mp4: f.dir + '/out.mp4',
    codec: s.codec_name,
    width: s.width,
    height: s.height,
    fps: s.r_frame_rate,
    frames: total,
    durationSeconds: Number(Number(p.format.duration).toFixed(3)),
    bytes,
    sha256: digest,
    keyframes: frames
  })
}
writeFileSync(join(root, 'out/replica/evidence.json'), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 2))
