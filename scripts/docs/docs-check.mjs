import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const errors = []

const DOC_DIR = 'doc'
const catalog = 'doc/README.md'
const ROOT_ENTRY = 'AGENTS.md'
// 夹具说明不是文档体系的一部分，显式放行而不是让它绕过整条命令（M1 后夹具在 tests/fixtures/）
const ALLOWED_FIXTURE_README = /^tests[\\/]fixtures[\\/].*[\\/]README\.md$/

// 此分支只注册引擎包。
const PKG_ROOTS = ['packages/engine']
function countPackages() {
  let n = 0
  for (const pkgRoot of PKG_ROOTS) {
    if (!existsSync(join(root, pkgRoot))) continue
    for (const d of readdirSync(join(root, pkgRoot), { withFileTypes: true })) {
      if (d.isDirectory() && existsSync(join(root, pkgRoot, d.name, 'package.json'))) n += 1
    }
  }
  return n
}
const WALK_SKIP = new Set(['node_modules', '.git', '.worktrees', '.gitlab', 'out', DOC_DIR])

/** 与 md-table-lint 同口径：代码围栏里的内容不是渲染出来的链接，跳过。 */
function linksOf(text) {
  const out = []
  let inFence = false
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    if (/^(?:```|\x7e{3})/.test(line.trimStart())) {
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

// 仓根只有入口页
const rootDocs = readdirSync(root)
  .filter((f) => f.endsWith('.md'))
  .sort()
for (const file of rootDocs) {
  if (file !== ROOT_ENTRY) {
    errors.push(file + '  仓根不允许放文档\n    改法：移到 ' + DOC_DIR + '/，并从 ' + catalog + ' 链接到它')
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

// 客户端自述与源码共同维护，导航和链接检查与引擎手册一致。
const examplePages = []
const stray = []
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (WALK_SKIP.has(e.name) || e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.md')) {
      const file = toPosix(relative(root, p))
      if (/^examples\/[^/]+\/README\.md$/.test(file)) examplePages.push(file)
      else stray.push(file)
    }
  }
}
walk(root)
// 包内自述（随包安装的那一份，例如 packages/sdk/api/docs/assembly-sdk.md）不是仓库文档：
// 它们跟包走、由安装态读取，进 doc/ 反而会变成第二份需要同步的正文。范围按**包目录的 docs/**
// 精确放开，不放宽到任意子目录。
const ALLOWED_PACKAGE_DOC = /^packages\/[a-z]+\/[a-z0-9-]+\/docs\/[^/]+\.md$/
for (const p of stray) {
  if (p === ROOT_ENTRY) continue
  if (ALLOWED_FIXTURE_README.test(p)) continue
  if (ALLOWED_PACKAGE_DOC.test(p)) continue
  errors.push(
    p +
      '  仓根与 ' +
      DOC_DIR +
      '/ 之外的游离文档\n    改法：项目说明放入 doc/，示例说明放入 examples/<名称>/README.md，并加入 ' +
      catalog +
      ' 的导航'
  )
}

const catalogPages = [...docFiles, ...examplePages]
const allPages = [
  ROOT_ENTRY,
  ...catalogPages,
  ...stray.filter((f) => ALLOWED_FIXTURE_README.test(f) || ALLOWED_PACKAGE_DOC.test(f))
]
// 代码围栏必须配平
// 其余检查都按行翻转围栏状态：围栏一旦错位，后续行会被当成代码或正文，检查会静默放过。
// 判定规则：任何三反引号或三波浪线行翻转状态；在围栏内再出现「带语言标记的围栏行」= 上一段没闭合。
const fenceTick = String.fromCharCode(96)
const fenceTilde = '~'
for (const file of allPages) {
  const abs = join(root, file)
  if (!existsSync(abs)) continue
  let open = null
  let openAt = 0
  readFileSync(abs, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      const t = line.trimStart()
      const ch = t.startsWith(fenceTick + fenceTick + fenceTick)
        ? fenceTick
        : t.startsWith(fenceTilde + fenceTilde + fenceTilde)
          ? fenceTilde
          : null
      if (!ch) return
      if (!open) {
        open = ch
        openAt = i + 1
        return
      }
      if (ch !== open) {
        errors.push(file + ':' + (i + 1) + '  围栏字符不匹配（第 ' + openAt + ' 行开的是 ' + open.repeat(3) + '）')
        open = ch
        openAt = i + 1
        return
      }
      const info = t.replace(new RegExp('^(' + fenceTick + '{3,}|' + fenceTilde + '{3,})'), '').trim()
      if (info !== '') {
        errors.push(
          file +
            ':' +
            (i + 1) +
            '  上一段围栏未闭合（第 ' +
            openAt +
            ' 行开启后又出现带标记的 ' +
            ch.repeat(3) +
            info +
            '）\n' +
            '    改法：在上一段代码结束处补一行 ' +
            ch.repeat(3) +
            '，否则后续标题与接口会被吞进代码块'
        )
        openAt = i + 1
        return
      }
      open = null
      openAt = 0
    })
  if (open) {
    errors.push(file + '  文件结束仍在围栏内（第 ' + openAt + ' 行开启）\n    改法：补一行 ' + open.repeat(3) + ' 收尾')
  }
}

// 相对链接可达
const linkSources = allPages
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

// 文档目录承担导航。校验完整相对路径，允许不同模块使用相同的叶文件名。
function linkedPages(file) {
  if (!existsSync(join(root, file))) return new Set()
  return new Set(
    linksOf(readFileSync(join(root, file), 'utf8')).map(({ raw }) =>
      toPosix(relative(root, resolve(root, dirname(file), raw.split('#')[0])))
    )
  )
}
if (!linkedPages(ROOT_ENTRY).has(catalog)) errors.push('维护规范必须链接到 ' + catalog)
const listedPages = linkedPages(catalog)
for (const file of catalogPages) {
  if (file !== catalog && !listedPages.has(file)) errors.push('目录缺少 ' + file)
  if (file !== catalog && !linkedPages(file).has(catalog)) errors.push(file + ' 缺少返回文档目录的链接')
}
// 包目录 的包清单与磁盘双向一致
const mapRel = DOC_DIR + '/architecture/packages.md'
const mapAbs = join(root, mapRel)
if (!existsSync(mapAbs)) {
  errors.push(mapRel + '  不存在\n    改法：代码落点由它拥有，删掉它等于让「改动落到哪」无人可查')
} else {
  const mapText = readFileSync(mapAbs, 'utf8')
  // 引擎包在 packages/engine/<name>，一个子目录对应一个包。
  const listed = new Set()
  for (const line of mapText.split('\n')) {
    const m = line.match(/^\|\s*`(packages\/engine|packages\/sdk)\/([a-z0-9-]+)\/?`\s*\|/)
    if (m) listed.add(m[1] + '/' + m[2])
  }
  const onDisk = new Set()
  for (const pkgRoot of PKG_ROOTS) {
    if (!existsSync(join(root, pkgRoot))) continue
    for (const d of readdirSync(join(root, pkgRoot), { withFileTypes: true })) {
      if (d.isDirectory() && existsSync(join(root, pkgRoot, d.name, 'package.json'))) onDisk.add(pkgRoot + '/' + d.name)
    }
  }
  for (const name of onDisk) {
    if (!listed.has(name)) {
      errors.push(
        mapRel + '  缺 ' + name + ' 这一行\n    改法：在包目录表加一行（职责 + 入口），否则按落点找不到这个包'
      )
    }
  }
  for (const name of listed) {
    if (!onDisk.has(name)) {
      errors.push(
        mapRel + '  列了不存在（或没有 package.json）的 ' + name + '\n    改法：删掉这一行，或补上该包的 package.json'
      )
    }
  }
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
      ' 份、示例 ' +
      examplePages.length +
      ' 份、' +
      countPackages() +
      ' 个包\n'
  )
  process.exit(1)
}

const pkgCount = countPackages()
process.stdout.write(
  '[docs:check] 通过：仓根仅 ' +
    ROOT_ENTRY +
    '、' +
    DOC_DIR +
    '/ 下 ' +
    docFiles.length +
    ' 份文档与 ' +
    examplePages.length +
    ' 份示例自述全部可从目录进入、相对链接可达、包目录与磁盘一致（' +
    pkgCount +
    ' 个包）、无范围外文档\n'
)
process.exit(0)
