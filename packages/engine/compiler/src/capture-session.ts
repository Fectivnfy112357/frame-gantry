import { transformSync } from 'esbuild'
interface Session {
  fps: number
  prepare: () => Promise<unknown>
  draw: (frame: number) => unknown
  collect: () => unknown
}
interface Binding {
  launch: string
  mode: 'capture' | 'probe' | 'preview'
  start: number
  end: number
  sample?: number
}
type Submission = { reads?: { rays?: { surfaces?: Record<string, unknown>[] }[] }[] }

// 只使用页内原生 API。启动参数由已核模板派生，预览没有提交权限。
function installCaptureSession({ fps, prepare, draw, collect }: Session, binding: Binding) {
  const mode = binding.mode
  // 浏览器为每次文档装载分配独立标识，仅用于诊断，不进入世界输入。
  const url = mode === 'capture' ? URL.createObjectURL(new Blob()) : ''
  const page = url.slice(url.lastIndexOf('/') + 1)
  if (url) URL.revokeObjectURL(url)
  let sequence = 0
  const sent = new Set<string>()
  let pending = Promise.resolve()
  let live = true
  const requireLive = () => {
    if (!live) throw new Error('E_CAPTURE_PAGE_EXPIRED')
  }
  function send(line: string) {
    if (line.length + '[Browser] '.length > 2000) throw new Error('E_CAPTURE_RECORD_LENGTH')
    console.info(line)
  }
  async function digest(data: Uint8Array<ArrayBuffer>) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (n) =>
      n.toString(16).padStart(2, '0')
    ).join('')
  }
  function chunks(prefix: string, data: Uint8Array) {
    let count = 0
    for (let at = 0; at < data.length; at += 1280) {
      send(prefix + count++ + ' ' + btoa(String.fromCharCode(...data.subarray(at, at + 1280))))
    }
    return count
  }
  async function encode(observation: Submission | null, seconds: number, frame: number, prefix: string) {
    const refs = new Map<unknown, unknown>()
    for (const read of observation?.reads ?? [])
      for (const ray of read.rays ?? [])
        for (const surface of ray.surfaces ?? []) {
          for (const key of ['position', 'normal', 'index']) {
            const array = surface[key]
            if (array === null && key === 'index') continue
            if (
              !(array instanceof Float32Array || array instanceof Uint32Array) ||
              !array.length ||
              new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1
            )
              throw Error('E_CAPTURE_BINARY_FORMAT: ' + key)
            const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice()
            const sha256 = await digest(bytes)
            requireLive()
            if (!sent.has(sha256)) {
              const count = chunks(prefix + 'blob ' + sha256 + ' ', bytes)
              send(prefix + 'sealed ' + sha256 + ' ' + count + ' ' + bytes.length)
              sent.add(sha256)
            }
            refs.set(array, {
              sha256,
              type: array instanceof Float32Array ? 'f32' : 'u32',
              endian: 'le',
              bytes: array.byteLength,
              length: array.length
            })
          }
        }
    return new TextEncoder().encode(
      JSON.stringify({ seconds, frame, observation }, (_, value) => refs.get(value) ?? value)
    )
  }
  function seek(seconds: number) {
    const ordinal = ++sequence
    const prefix = '__renderSdk:commit ' + binding.launch + ' ' + page + ' ' + ordinal + ' '
    const frame = binding.sample ?? Math.round(seconds * fps)
    pending = pending
      .then(async () => {
        requireLive()
        if (!Number.isFinite(seconds)) throw new Error('E_CAPTURE_SEEK')
        if (mode === 'capture') send(prefix + 'start ' + seconds)
        await prepare()
        requireLive()
        // 非零段也可能先收到全局零点探测，不能让它推进车辆或消耗声音。
        const active = binding.sample === undefined ? frame >= binding.start && frame < binding.end : seconds === 0
        if (mode === 'capture' && !active) {
          send(prefix + 'skip ' + seconds)
          return
        }
        await draw(frame)
        requireLive()
        if (mode !== 'capture') return
        const data = await encode(collect() as Submission | null, seconds, frame, prefix)
        const hash = await digest(data)
        requireLive()
        const count = chunks(prefix + 'chunk ', data)
        send(prefix + 'end ' + count + ' ' + data.length + ' ' + hash)
      })
      .catch((error: unknown) => {
        live = false
        if (mode === 'capture') send(prefix + 'error')
        throw error
      })
    return pending
  }
  if (mode === 'capture') {
    send('__renderSdk:session ' + binding.launch + ' ' + page)
    window.addEventListener('hf-seek', (event) => {
      const { time, waitUntil } = (event as CustomEvent<{ time: number; waitUntil: (task: Promise<void>) => void }>)
        .detail
      waitUntil(seek(time))
    })
    const expire = () => {
      live = false
    }
    window.addEventListener('pagehide', expire)
    document.addEventListener('webglcontextlost', expire, true)
  }
  return { mode, seek }
}

const source = transformSync('const install=' + installCaptureSession.toString(), {
  target: 'es2022',
  minify: true
}).code.trim()
export function captureSessionSource() {
  return (
    'function createCaptureSession(config){' +
    source +
    'return install(config,/*FG_CAPTURE_SESSION*/{"mode":"preview"}); }'
  )
}
