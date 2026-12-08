#!/usr/bin/env node
// 文档体系的唯一机械判据（AGENTS.md §8）。六条断言，只读、不联网、从仓库根跑：
//  1) 仓根只有 AGENTS.md 一份 Markdown
//  2) doc/ 下每份文档都在 AGENTS.md §1 入口表出现（没有无入口的文档）
//  3) 本文与 doc/**/*.md 里的相对链接都能打开（证明路径还在，不证明内容为真）
//  4) doc/code-map.md 的 packages/<name> 行与磁盘上的包目录双向一致
//  5) doc/ 之外（夹具说明除外）没有游离 .md：工具按固定范围扫描，搬走会静默失去覆盖
//  6) 文档里的「架构 §N」必须命中 architecture.md 的现有小节：重整章节后引用不断链
//
// 定义域（不在范围内，必须显式报错而不是静默通过）：
//  - 绝对 URL、mailto：外部目标，不校验可达性
//  - 以 / 开头的路径：站点根路径，本仓没有站点，视为写法错误
//  - #fragment：不校验锚点。本仓的证据引用用 `file#/pointer` 形态写在反引号里，
//    不是 markdown 锚点；按渲染器 id 集合校验会得到错误结论。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const errors = []

const DOC_DIR = 'doc'
const ROOT_ENTRY = 'AGENTS.md'
// 夹具说明不是文档体系的一部分，显式放行而不是让它绕过整条命令
const ALLOWED_FIXTURE_README = /^fixtures[\\/].*[\\/]README\.md$/
const WALK_SKIP = new Set(['node_modules', '.git', '.worktrees', '.gitlab', 'out', DOC_DIR])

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

function listMd(dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...listMd(p))
    else if (e.name.endsWith('.md')) out.push(p)
  }
  return out
}

const toPosix = (p) => p.split(sep).join('/')

// —— 1) 仓根只有入口页 ——
const rootDocs = readdirSync(root)
  .filter((f) => f.endsWith('.md'))
  .sort()
for (const file of rootDocs) {
  if (file !== ROOT_ENTRY) {
    errors.push(
      file + '  仓根不允许放文档\n    改法：移到 ' + DOC_DIR + '/，并把 ' + ROOT_ENTRY + ' §1 入口表的第一页指向它'
    )
  }
}

// —— 收集文档集合 ——
const docFiles = existsSync(join(root, DOC_DIR))
  ? listMd(join(root, DOC_DIR))
      .map((p) => toPosix(relative(root, p)))
      .sort()
  : []
if (docFiles.length === 0) {
  errors.push(DOC_DIR + '/  目录不存在或没有 Markdown\n    改法：文档都放 ' + DOC_DIR + '/，仓根只留 ' + ROOT_ENTRY)
}

// —— 2) 相对链接可达 ——
const linkSources = [ROOT_ENTRY, ...docFiles]
for (const file of linkSources) {
  const abs = join(root, file)
  if (!existsSync(abs)) continue
  const text = readFileSync(abs, 'utf8')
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
    const targetAbs = resolve(root, dirname(file), target)
    if (!existsSync(targetAbs)) {
      errors.push(
        file +
          ':' +
          line +
          '  链接目标不存在 ' +
          raw +
          '\n    解析为 ' +
          toPosix(relative(root, targetAbs)) +
          '\n    改法：改名的那次改动里同步改这一行，或删掉这条链接'
      )
    }
  }
}

// —— 3) 每份 doc 文档都在入口表 ——
const agentsPath = join(root, ROOT_ENTRY)
const agents = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : ''
const entry = headingSection(agents, '## 1. 入口表：什么问题读哪一份')
if (!entry) {
  errors.push(
    ROOT_ENTRY +
      '  找不到入口表标题 "## 1. 入口表：什么问题读哪一份"\n    改法：删掉或改名入口表会让覆盖检查失效，必须先修标题'
  )
} else {
  const enrolled = new Set(
    linksOf(entry.lines.join('\n'))
      .map((l) => l.raw.split('#')[0])
      .filter((t) => t.endsWith('.md') && !/^(https?:)?\/\//i.test(t))
      .map((t) => toPosix(relative(root, resolve(root, t))))
  )
  for (const doc of docFiles) {
    if (!enrolled.has(doc)) {
      errors.push(
        ROOT_ENTRY +
          '  入口表缺 ' +
          doc +
          '\n    改法：在 §1 加一行「你会问 / 什么时候必须读 / 第一页」，读者才找得到它'
      )
    }
  }
}

// —— 4) code-map 的包清单与磁盘双向一致 ——
const mapRel = DOC_DIR + '/code-map.md'
const mapAbs = join(root, mapRel)
if (!existsSync(mapAbs)) {
  errors.push(mapRel + '  不存在\n    改法：代码落点由它拥有，删掉它等于让「改动落到哪」无人可查')
} else {
  const mapText = readFileSync(mapAbs, 'utf8')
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
        mapRel +
          '  缺 packages/' +
          name +
          ' 这一行\n    改法：在 §2 的包表加一行（职责 + 入口），否则按落点找不到这个包'
      )
    }
  }
  for (const name of listed) {
    if (!onDisk.has(name)) {
      errors.push(
        mapRel +
          '  列了不存在（或没有 package.json）的 packages/' +
          name +
          '\n    改法：删掉这一行，或补上该包的 package.json'
      )
    }
  }
}

// —— 6) 文档里的「架构 §N」必须命中 architecture.md 的现有小节 ——
const archPath = join(root, DOC_DIR, 'architecture.md')
if (existsSync(archPath)) {
  const archText = readFileSync(archPath, 'utf8')
  const sections = new Set()
  for (const m of archText.matchAll(/^## (\d+)\./gm)) sections.add(m[1])
  for (const m of archText.matchAll(/^### (\d+(?:\.\d+)+)/gm)) sections.add(m[1])
  for (const file of [ROOT_ENTRY, ...docFiles]) {
    const abs = join(root, file)
    if (!existsSync(abs)) continue
    const lines = readFileSync(abs, 'utf8').split('\n')
    lines.forEach((line, i) => {
      // 覆盖三种写法：「架构 §6.2」「架构 6.2」（旧式，无 §）、「架构 §3.1–§3.4」；
      // 以及已被废弃的「架构 2/L4」层号写法（层号现在写作 §2.2 的 L 行）。
      for (const m of line.matchAll(
        /架构\s*§?\s*(\d+(?:\.\d+){0,2})(?:\s*[–~]\s*§?\s*(\d+(?:\.\d+){0,2}))?(\s*\/L\d+)?/g
      )) {
        const [raw, first, second, layerForm] = m
        if (layerForm) {
          errors.push(
            file +
              ':' +
              (i + 1) +
              '  「' +
              raw +
              '」是旧的层号写法' +
              '\n    改法：层号改为「架构 §2.2 的 L' +
              layerForm.replace(/[^0-9]/g, '') +
              '」这种小节形式'
          )
          continue
        }
        const miss = !sections.has(first) ? first : second && !sections.has(second) ? second : null
        if (miss) {
          errors.push(
            file +
              ':' +
              (i + 1) +
              '  「' +
              raw +
              '」指向不存在的架构小节 §' +
              miss +
              '\n    改法：architecture.md 只有 ' +
              [...sections].join(' / ') +
              '；改成真实小节，或直接写「见 architecture」'
          )
        }
      }
    })
  }
}
// —— 5) doc/ 之外没有游离文档 ——
const stray = []
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (WALK_SKIP.has(e.name) || e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.md')) stray.push(toPosix(relative(root, p)))
  }
}
walk(root)
for (const p of stray) {
  if (p === ROOT_ENTRY) continue
  if (ALLOWED_FIXTURE_README.test(p)) continue
  errors.push(
    p +
      '  仓根与 ' +
      DOC_DIR +
      '/ 之外的文档\n    本仓文档工具按仓根与 ' +
      DOC_DIR +
      '/ 扫描（md:lint、contract-sync、inputs.test），放别处会静默失去覆盖\n    改法：移到 ' +
      DOC_DIR +
      '/ 并加入 ' +
      ROOT_ENTRY +
      ' §1，或先改工具范围再放'
  )
}

if (errors.length > 0) {
  process.stderr.write('\n[docs:check] 拦截 ' + errors.length + ' 处\n\n')
  for (const e of errors) process.stderr.write('  ' + e + '\n\n')
  process.stderr.write(
    '[docs:check] 覆盖范围：仓根 ' +
      rootDocs.length +
      ' 份、' +
      DOC_DIR +
      '/ ' +
      docFiles.length +
      ' 份、' +
      readdirSync(join(root, 'packages'), { withFileTypes: true }).filter(
        (d) => d.isDirectory() && existsSync(join(root, 'packages', d.name, 'package.json'))
      ).length +
      ' 个包\n'
  )
  process.exit(1)
}

const pkgCount = readdirSync(join(root, 'packages'), { withFileTypes: true }).filter(
  (d) => d.isDirectory() && existsSync(join(root, 'packages', d.name, 'package.json'))
).length
process.stdout.write(
  '[docs:check] 通过：仓根仅 ' +
    ROOT_ENTRY +
    '、' +
    DOC_DIR +
    '/ 下 ' +
    docFiles.length +
    ' 份文档全部在入口表、相对链接可达、code-map 与磁盘一致（' +
    pkgCount +
    ' 个包）、无范围外文档\n'
)
process.exit(0)
