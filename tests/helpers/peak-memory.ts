import { existsSync, readdirSync, readFileSync } from 'node:fs'

/**
 * 捕获进程树的峰值内存（Linux /proc）：逐进程 VmHWM 求和。
 *
 * 口径：
 *  - 这是**上限**：各进程峰值不发生在同一时刻，求和不是同时峰值；
 *  - 只算调用时仍在进程树里的进程（退出后 /proc 不存在，无法补读）；
 *  - 拿不到读数（非 Linux、进程已退出、无 /proc）返回 `null`，调用方**不写字段**——
 *    缺值不能当 0（AGENTS §7.3）。
 */
export interface CapturePeak {
  kb: number
  processes: number
}

export function captureTreePeakKb(rootPid: number | undefined): CapturePeak | null {
  if (rootPid === undefined) return null
  if (process.platform !== 'linux') return null
  if (!existsSync('/proc/' + rootPid)) return null
  const ppidOf = (pid: number): number | null => {
    try {
      const text = readFileSync('/proc/' + pid + '/stat', 'utf8')
      // comm 里可能有空格和括号：从最后一个 ')' 之后取字段
      const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
      return Number(fields[1])
    } catch {
      return null
    }
  }
  const hwmOf = (pid: number): number => {
    try {
      const m = readFileSync('/proc/' + pid + '/status', 'utf8').match(/VmHWM:\s+(\d+) kB/)
      return m ? Number(m[1]) : 0
    } catch {
      return 0
    }
  }
  const children = new Map<number, number[]>()
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    const ppid = ppidOf(pid)
    if (ppid === null) continue
    const list = children.get(ppid) ?? []
    list.push(pid)
    children.set(ppid, list)
  }
  let kb = 0
  let processes = 0
  const queue = [rootPid]
  while (queue.length > 0) {
    const pid = queue.pop() as number
    kb += hwmOf(pid)
    processes++
    for (const child of children.get(pid) ?? []) queue.push(child)
  }
  return processes > 0 ? { kb, processes } : null
}
