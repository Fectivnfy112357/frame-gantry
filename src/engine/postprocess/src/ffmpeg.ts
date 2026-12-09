import { spawn } from 'node:child_process'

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

/** 唯一执行外部工具处（§3.8）：数组传参，不拼 shell 字符串。 */
export function runTool(cmd: string, args: string[], opts: { timeoutMs?: number } = {}): Promise<ToolResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString()
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null
    child.on('error', (err) => {
      if (timer) clearTimeout(timer)
      resolve({ code: null, stdout, stderr: stderr + '\n' + err.message })
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

export async function toolVersion(cmd: string): Promise<string | null> {
  const r = await runTool(cmd, ['-version'])
  const m = r.stdout.match(/(\d+\.\d+(?:\.\d+)?)/)
  return m ? (m[1] as string) : null
}

export async function mustRun(cmd: string, args: string[], opts: { timeoutMs?: number } = {}): Promise<ToolResult> {
  const r = await runTool(cmd, args, opts)
  if (r.code !== 0) throw new ToolError(cmd, r.code, r.stderr)
  return r
}
