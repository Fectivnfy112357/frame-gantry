#!/usr/bin/env node
// 文档体系的唯一机械判据（AGENTS.md §8）。四条断言，只读、不联网、从仓库根跑：
//  1) 仓根文档里的相对链接都能打开（证明路径还在，不证明内容为真）
//  2) 每份仓根文档都在 AGENTS.md §1 入口表出现（没有无入口的文档）
//  3) CODE_MAP.md 的 packages/<name> 行与磁盘上的包目录双向一致
//  4) 仓根之外没有游离 .md（工具按仓根扫描，搬走会静默失去覆盖，见 NON_GOALS.md）
//
// 定义域（不在范围内，必须显式报错而不是静默通过）：
//  - 绝对 URL、mailto：外部目标，不校验可达性
//  - 以 / 开头的路径：站点根路径，本仓没有站点，视为写法错误
//  - #fragment：不校验锚点。本仓的证据引用用 `file#/pointer` 形态写在反引号里，
//    不是 markdown 锚点；按渲染器 id 集合校验会得到错误结论。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []

/** 与 md-table-lint 同口径：代码围栏里的内容不是渲染出来的链接，跳过。 */
function linksOf(text) {
  const out = []
  let inFence = false
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    for (const m of line.matchAll(/\[([^\]]*)\]\(([^)\s]+)\)/g)) {
      out.push({ line: i + 1, text: m[1], raw: m[2] })
    }
  }
  return out
}

function headingSection(text, heading) {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l.trim() === heading)
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) {
      end = i
      break
    }
  }
  return { lines: lines.slice(start, end), offset: start + 1 }
}

const rootDocs = readdirSync(root)
  .filter((f) => f.endsWith('.md'))
  .sort()

// —— 1) 相对链接可达 ——
for (const file of rootDocs) {
  const text = readFileSync(join(root, file), 'utf8')
  for (const { line, raw } of linksOf(text)) {
    if (raw.startsWith('#')) continue
    if (/^(https?:|mailto:|tel:)/i.test(raw) || raw.includes('://')) continue
    if (raw.startsWith('/')) {
      errors.push(
        file +
          ':' +
          line +
          '  链接指向站点根路径 ' +
          raw +
          '\n    改法：本仓是本地仓库没有站点，改成相对路径（例如 ./' +
          raw.replace(/^\/+/, '') +
          '）'
      )
      continue
    }
    const target = raw.split('#')[0]
    if (!target) continue
    const abs = resolve(root, dirname(file), target)
    if (!existsSync(abs)) {
      errors.push(
        file +
          ':' +
          line +
          '  链接目标不存在 ' +
          raw +
          '\n    解析为 ' +
          relative(root, abs) +
          '\n    改法：改名的那次改动里同步改这一行，或删掉这条链接'
      )
    }
  }
}

// —— 2) 每份仓根文档都在入口表 ——
const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8')
const entry = headingSection(agents, '## 1. 入口表：什么问题读哪一份')
if (!entry) {
  errors.push(
    'AGENTS.md  找不到入口表标题 "## 1. 入口表：什么问题读哪一份"\n    改法：删掉或改名入口表会让覆盖检查失效，必须先修标题'
  )
} else {
  const enrolled = new Set(
    linksOf(entry.lines.join('\n'))
      .map((l) => l.raw.split('#')[0])
      .filter((t) => t.endsWith('.md'))
  )
  for (const doc of rootDocs) {
    if (doc === 'AGENTS.md') continue
    if (!enrolled.has(doc)) {
      errors.push(
        'AGENTS.md  入口表缺 ' + doc + '\n    改法：在 §1 加一行「你会问 / 什么时候必须读 / 第一页」，读者才找得到它'
      )
    }
  }
}

// —— 3) CODE_MAP 的包清单与磁盘双向一致 ——
const mapText = readFileSync(join(root, 'CODE_MAP.md'), 'utf8')
const listed = new Set()
for (const line of mapText.split('\n')) {
  const m = line.match(/^\|\s*`packages\/([a-z0-9-]+)\/?`\s*\|/)
  if (m) listed.add(m[1])
}
const onDisk = new Set(
  readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, 'packages', d.name, 'package.json')))
    .map((d) => d.name)
)
for (const name of onDisk) {
  if (!listed.has(name)) {
    errors.push(
      'CODE_MAP.md  缺 packages/' +
        name +
        ' 这一行\n    改法：在 §2「十个包」加一行（职责 + 入口），否则按落点找不到这个包'
    )
  }
}
for (const name of listed) {
  if (!onDisk.has(name)) {
    errors.push(
      'CODE_MAP.md  列了不存在（或没有 package.json）的 packages/' +
        name +
        '\n    改法：删掉这一行，或补上该包的 package.json'
    )
  }
}

// —— 4) 仓根之外没有游离文档 ——
const stray = []
if (existsSync(join(root, 'docs'))) {
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.md')) stray.push(relative(root, p))
    }
  }
  walk(join(root, 'docs'))
}
for (const p of stray) {
  errors.push(
    p +
      '  仓根之外的文档\n    本仓文档工具按仓根扫描（md:lint、contract-sync、inputs.test），搬出去会静默失去覆盖\n    改法：搬回仓根并加入 AGENTS.md §1，或先改工具范围再搬'
  )
}

if (errors.length > 0) {
  process.stderr.write('\n[docs:check] 拦截 ' + errors.length + ' 处\n\n')
  for (const e of errors) process.stderr.write('  ' + e + '\n\n')
  process.stderr.write('[docs:check] 覆盖范围：仓根 ' + rootDocs.length + ' 份文档、' + onDisk.size + ' 个包\n')
  process.exit(1)
}

process.stdout.write(
  '[docs:check] 通过：' +
    rootDocs.length +
    ' 份仓根文档全部在入口表、相对链接可达、CODE_MAP 与磁盘一致（' +
    onDisk.size +
    ' 个包）\n'
)
process.exit(0)
