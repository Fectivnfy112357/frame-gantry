import { spawn } from 'node:child_process'

// FFmpeg 先拆滤镜图，再拆选项。盘符冒号需要经过两次解析。
export function escapeFilterPath(path: string): string {
  const option = path.replace(/[\\':]/g, '\\$&')
  return option.replace(/[\\'[\],;]/g, '\\$&')
}

export interface ToolResult {
  code: number | null
  stdout: string
  stderr: string
}
export class ToolError extends Error {
  cmd: string
  code: number | null
  stderr: string
  constructor(cmd: string, code: number | null, stderr: string) {
    super(cmd + ' exited with ' + String(code) + ': ' + stderr.split('\n').slice(-3).join(' | '))
    this.name = 'ToolError'
    this.cmd = cmd
    this.code = code
    this.stderr = stderr
  }
}

export interface ToolOptions {
  timeoutMs?: number
  signal?: AbortSignal
  /** 二进制输出逐块交给调用者，不解码或积累到 stdout。 */
  onBytes?: (chunk: Buffer) => void
}

/** 按进程收集退出证据，等待管道关闭后再交付结果。 */
export function runTool(cmd: string, args: string[], opts: ToolOptions = {}): Promise<ToolResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return resolve({ code: null, stdout: '', stderr: 'cancelled before start' })
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let failure = ''
    let consumeError: Error | undefined
    const stop = (reason: string) => {
      if (!failure && child.kill('SIGKILL')) failure = reason
    }
    const cancel = () => stop('cancelled')
    opts.signal?.addEventListener('abort', cancel, { once: true })
    const timer = opts.timeoutMs
      ? setTimeout(() => stop('timed out after ' + opts.timeoutMs + ' ms'), opts.timeoutMs)
      : null
    const consume = opts.onBytes
    if (consume) {
      child.stdout.on('data', (chunk: Buffer) => {
        if (consumeError) return
        try {
          consume(chunk)
        } catch (error) {
          consumeError = error instanceof Error ? error : new Error(String(error))
          stop('output consumer failed')
        }
      })
    } else
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk
      })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      failure = error.message
    })
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer)
      opts.signal?.removeEventListener('abort', cancel)
      if (consumeError) return reject(consumeError)
      if (signal) failure ||= 'terminated by ' + signal
      if (failure) stderr += (stderr.endsWith('\n') || !stderr ? '' : '\n') + failure
      resolve({ code: failure ? null : code, stdout, stderr })
    })
  })
}

export async function toolVersion(cmd: string): Promise<string | null> {
  const r = await runTool(cmd, ['-version'])
  if (r.code !== 0) return null
  const m = r.stdout.match(/(\d+\.\d+(?:\.\d+)?)/)
  return m ? (m[1] as string) : null
}

export async function mustRun(cmd: string, args: string[], opts: ToolOptions = {}): Promise<ToolResult> {
  const r = await runTool(cmd, args, opts)
  if (r.code !== 0) throw new ToolError(cmd, r.code, r.stderr)
  return r
}
