import { existsSync, readFileSync } from 'node:fs'
import type { RequestRecord } from '@framegantry/schema'

/** 去掉查询串与 './'、前导 '/'，让日志里的 /assets/x.png 与 manifest 的 assets/x.png 可比。 */
export function normalizeRequestPath(p: string): string {
  const noQuery = (p.split('?')[0] ?? p).trim()
  if (/^https?:\/\//i.test(noQuery)) return noQuery
  return noQuery.replace(/^\.\//, '').replace(/^\/+/, '')
}

/**
 * 访问日志解析（架构 5.5 层三的权威来源）。支持三种形态：
 *  - nginx/apache：127.0.0.1 - - [d] "GET /x HTTP/1.1" 200 12 "-" "ua"
 *  - 简化行：GET /x 200
 *  - JSON lines：{"method":"GET","path":"/x","status":200}（或 url 字段）
 * 同一 method+path+status 聚合计数，保持首次出现顺序。
 */
export function parseAccessLogText(text: string, origin: RequestRecord['origin'] = 'server-log'): RequestRecord[] {
  const byKey = new Map<string, RequestRecord>()
  const add = (method: string, rawPath: string, status: number) => {
    const path = normalizeRequestPath(rawPath)
    const key = method + ' ' + path + ' ' + String(status)
    const cur = byKey.get(key)
    if (cur) cur.count += 1
    else byKey.set(key, { method, path, status, count: 1, origin })
  }
  for (const line of text.split('\n')) {
    const s = line.trim()
    if (!s) continue
    if (s.startsWith('{')) {
      try {
        const o = JSON.parse(s) as { method?: string; path?: string; url?: string; status?: number }
        const p = o.path ?? o.url
        if (p) {
          add((o.method ?? 'GET').toUpperCase(), p, Number(o.status ?? 200))
          continue
        }
      } catch {
        /* 非法 JSON 行按下面的形态再试 */
      }
    }
    const quoted = s.match(/"([A-Z]+)\s+(\S+)\s+HTTP\/[\d.]+"\s+(\d{3})/)
    if (quoted) {
      add(quoted[1] as string, quoted[2] as string, Number(quoted[3]))
      continue
    }
    const simple = s.match(/^([A-Z]+)\s+(\S+)\s+(\d{3})\b/)
    if (simple) {
      add(simple[1] as string, simple[2] as string, Number(simple[3]))
    }
  }
  return [...byKey.values()]
}

/**
 * 服务器访问日志是权威来源（架构 5.5 层三）。宿主用内部服务器且默认不落访问日志，
 * 因此这里读不到时返回 null —— 由 G24 判 needs-evidence，绝不当作「0 个请求」。
 */
export function parseAccessLog(path: string): RequestRecord[] | null {
  if (!existsSync(path)) return null
  const text = readFileSync(path, 'utf8')
  if (!text.trim()) return null
  return parseAccessLogText(text, 'server-log')
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]']

export function isExternalRequest(r: RequestRecord): boolean {
  const m = /^https?:\/\/([^/]+)/i.exec(r.path)
  if (!m) return false
  const host = (m[1] as string).split(':')[0]!.toLowerCase()
  return !LOCAL_HOSTS.includes(host)
}

export interface MergedRequests {
  records: RequestRecord[]
  diverged: boolean
  onlyServer: string[]
  onlyPage: string[]
}

/** 两个来源不一致时以服务器日志为准，并记 REQ-SOURCE-DIVERGE（warn）。 */
export function mergeRequestSources(server: RequestRecord[] | null, page: RequestRecord[] | null): MergedRequests {
  const s = server ?? []
  const p = page ?? []
  if (!page) return { records: s, diverged: false, onlyServer: [], onlyPage: [] }
  const keyOf = (r: RequestRecord) => r.method + ' ' + r.path
  const sKeys = new Set(s.map(keyOf))
  const pKeys = new Set(p.map(keyOf))
  const onlyServer = [...sKeys].filter((k) => !pKeys.has(k)).sort()
  const onlyPage = [...pKeys].filter((k) => !sKeys.has(k)).sort()
  return { records: s.length > 0 ? s : p, diverged: onlyServer.length > 0 || onlyPage.length > 0, onlyServer, onlyPage }
}
