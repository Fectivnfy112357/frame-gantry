/**
 * QP4-04 候选包组成清单与摘要。
 *
 * 七段：SDK 归档 / CLI 交付入口及其声明根 / 生产根与索引 / 组件图 / 依赖解析 / 工具链 / 文档与环境。
 * 每段给**可复算的读数**（路径、字节数、sha256、字段值），并给一个不含时间戳的 lockSummary 摘要，
 * 便于 QP5-01 用同一摘要锁签收。全部读数只来自**被安装的包与安装工程**，不读仓库路径。
 *
 * 用法：node src/tooling/scripts/qp4-inventory.mjs --project <installed-dir> --out <dir> [--tarball <tgz>]
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst15'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/cand/inventory'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
// 归档身份必须与**装着的**候选同版：默认按安装包版本推 tarball 名，写死一个旧版本号会让
// 清单记着上一次的包（复核抓到过一次：清单写 local.16，实际装的是 local.23）。
const installedPkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const tarball = resolve(
  opt('tarball', 'out/quality-convergence/QP4/pack/framegantry-sdk-' + installedPkg.version + '.tgz')
)
if (!existsSync(tarball)) throw new Error('tarball for the installed candidate not found: ' + tarball)
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const shaFile = (p) => sha(readFileSync(p))
const sh = (cmd, argv, cwd = projectDir) => spawnSync(cmd, argv, { cwd, encoding: 'utf8', timeout: 300000 })

const sections = {}

// ---------------------------------------------------------------- 1 SDK 归档
{
  const exists = existsSync(tarball)
  const size = exists ? statSync(tarball).size : null
  const digest = exists ? shaFile(tarball) : null
  let entries = []
  let topLevel = []
  if (exists) {
    const list = sh('tar', ['-tzf', tarball])
    entries = (list.stdout ?? '').split('\n').filter(Boolean)
    topLevel = [...new Set(entries.map((e) => e.split('/').slice(0, 2).join('/')))]
  }
  const pj = exists ? sh('tar', ['-xzOf', tarball, 'package/package.json']) : null
  const pkgJson = pj && pj.status === 0 ? JSON.parse(pj.stdout) : null
  const docs = {}
  for (const name of ['SDK.md', 'UPGRADE.md', 'DESCRIBE.json']) {
    const p = join(pkgDir, name)
    docs[name] = existsSync(p) ? { bytes: statSync(p).size, sha256: shaFile(p) } : null
  }
  sections.sdkArchive = {
    tarball,
    exists,
    bytes: size,
    sha256: digest,
    entryCount: entries.length,
    topLevel,
    packageJson: pkgJson
      ? {
          name: pkgJson.name,
          version: pkgJson.version,
          bin: pkgJson.bin,
          exports: pkgJson.exports,
          files: pkgJson.files,
          dependencies: pkgJson.dependencies,
          engines: pkgJson.engines,
          scripts: pkgJson.scripts ?? null,
          private: pkgJson.private ?? null
        }
      : null,
    bundledDocs: docs
  }
}

// ---------------------------------------------------------------- 2 CLI 交付入口与声明根
{
  const link = lstatSync(bin)
  const linkTarget = link.isSymbolicLink() ? readlinkSync(bin) : null
  const resolved = join(projectDir, 'node_modules/.bin', linkTarget ?? '')
  const cliFile = join(pkgDir, 'packages/sdk/cli/src/index.js')
  const cliSrc = existsSync(cliFile) ? readFileSync(cliFile, 'utf8') : ''
  const cwdLines = cliSrc
    .split('\n')
    .map((l, i) => ({ line: i + 1, text: l.trim() }))
    .filter((x) => x.text.includes('process.cwd()'))
  const help = sh(bin, ['--help'])
  sections.cliEntry = {
    binPath: bin,
    binIsSymlink: link.isSymbolicLink(),
    binLinkTarget: linkTarget,
    resolvedTargetInsideProject: resolve(resolved).startsWith(projectDir),
    deliveryFile: cliFile,
    deliveryFileBytes: existsSync(cliFile) ? statSync(cliFile).size : null,
    deliveryFileSha256: existsSync(cliFile) ? shaFile(cliFile) : null,
    declaredRoot: {
      rule: '工程根 = process.cwd()（装配图所在目录不参与解析）',
      entryOccurrence: cwdLines.filter((l) => /const root = process\.cwd\(\)/.test(l.text)),
      occurrenceCount: cwdLines.length,
      occurrences: cwdLines
    },
    binMatchesPackageBin: (() => {
      const declared = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).bin?.framegantry ?? null
      return (
        declared !== null &&
        linkTarget !== null &&
        resolve(join(projectDir, 'node_modules/.bin'), linkTarget) === resolve(join(pkgDir, declared))
      )
    })(),
    help: {
      exit: help.status,
      sha256: sha((help.stdout ?? '').trim()),
      firstLines: (help.stdout ?? '').split('\n').slice(0, 6)
    }
  }
}

// ---------------------------------------------------------------- 3 生产根与索引
{
  const root = join(pkgDir, 'components')
  const groups = readdirSync(root).filter((g) => statSync(join(root, g)).isDirectory())
  const manifests = []
  for (const g of groups) {
    if (g === 'themes' || g === 'registry') continue
    for (const name of readdirSync(join(root, g))) {
      const mp = join(root, g, name, 'manifest.json')
      if (!existsSync(mp)) continue
      const m = JSON.parse(readFileSync(mp, 'utf8'))
      manifests.push({
        id: m.id,
        version: m.version,
        modality: m.modality,
        group: g,
        dir: join(root, g, name),
        manifestSha256: shaFile(mp)
      })
    }
  }
  const index = JSON.parse(readFileSync(join(root, 'registry/index.json'), 'utf8'))
  const rejected = JSON.parse(readFileSync(join(root, 'registry/rejected.json'), 'utf8'))
  const indexIds = index.entries.map((e) => e.id).sort()
  const diskIds = manifests.map((m) => m.id).sort()
  const idSetEqual = JSON.stringify(indexIds) === JSON.stringify(diskIds)
  const versionMismatch = index.entries
    .map((e) => {
      const m = manifests.find((x) => x.id === e.id)
      return m && m.version === e.version
        ? null
        : { id: e.id, indexVersion: e.version, diskVersion: m?.version ?? null }
    })
    .filter(Boolean)
  sections.productionRoots = {
    componentsRoot: root,
    groups,
    themes: readdirSync(join(root, 'themes')),
    manifests: manifests.length,
    byModality: manifests.reduce((a, m) => ((a[m.modality] = (a[m.modality] ?? 0) + 1), a), {}),
    index: {
      path: join(root, 'registry/index.json'),
      indexVersion: index.indexVersion,
      generatedAt: index.generatedAt,
      entries: index.entries.length,
      sha256: shaFile(join(root, 'registry/index.json')),
      idsEqualDisk: idSetEqual,
      versionMismatches: versionMismatch,
      perEntry: index.entries.map((e) => ({
        id: e.id,
        version: e.version,
        granularity: e.granularity,
        modality: e.modality,
        assetBytes: e.assetBytes,
        manifestDigest: e.manifestDigest
      }))
    },
    rejected: {
      path: join(root, 'registry/rejected.json'),
      sha256: shaFile(join(root, 'registry/rejected.json')),
      count: Object.keys(rejected).length,
      byMissingAtom: Object.values(rejected).reduce((a, v) => {
        const k = [...new Set([v.missingAtom, ...(v.missingAtoms ?? [])].filter(Boolean))].join('+')
        a[k] = (a[k] ?? 0) + 1
        return a
      }, {}),
      byWorkItem: Object.values(rejected).reduce((a, v) => {
        const k = [...new Set([v.workItem, ...(v.workItems ?? [])].filter(Boolean))].join('+')
        a[k] = (a[k] ?? 0) + 1
        return a
      }, {}),
      ids: Object.keys(rejected).sort()
    }
  }
}

// ---------------------------------------------------------------- 4 组件图
{
  const root = join(pkgDir, 'components')
  const graph = []
  for (const g of readdirSync(root)) {
    if (g === 'themes' || g === 'registry') continue
    for (const name of readdirSync(join(root, g))) {
      const dir = join(root, g, name)
      const mp = join(dir, 'manifest.json')
      if (!existsSync(mp)) continue
      const m = JSON.parse(readFileSync(mp, 'utf8'))
      const assets = (m.assets ?? []).map((a) => {
        const p = join(dir, a.path)
        const present = existsSync(p)
        return {
          logicalPath: a.path,
          kind: a.kind,
          present,
          bytes: present ? statSync(p).size : null,
          sha256: present ? shaFile(p) : null
        }
      })
      const srcDir = join(dir, 'src')
      const sources = existsSync(srcDir)
        ? readdirSync(srcDir).map((f) => ({
            file: f,
            bytes: statSync(join(srcDir, f)).size,
            sha256: shaFile(join(srcDir, f))
          }))
        : []
      graph.push({
        id: m.id,
        version: m.version,
        group: g,
        modality: m.modality,
        granularity: m.granularity,
        inputs: (m.inputs ?? []).map((i) => ({
          name: i.name,
          type: i.type,
          required: i.required ?? false,
          maxLength: i.maxLength ?? null,
          range: i.range ?? null
        })),
        tokenConsumes: m.themeTokens?.consumes ?? [],
        durationFrames: m.timing?.durationFrames ?? null,
        license: m.license ?? null,
        manifestSha256: shaFile(mp),
        assets,
        sources
      })
    }
  }
  graph.sort((a, b) => (a.id < b.id ? -1 : 1))
  sections.componentGraph = {
    components: graph.length,
    assetTotalBytes: graph.reduce((a, c) => a + c.assets.reduce((x, y) => x + (y.bytes ?? 0), 0), 0),
    missingAssets: graph.flatMap((c) => c.assets.filter((a) => !a.present).map((a) => c.id + ':' + a.logicalPath)),
    entries: graph
  }
}

// ---------------------------------------------------------------- 5 依赖解析
{
  const ls = sh('npm', ['ls', '--json', '--depth=0'])
  let tree = null
  try {
    tree = JSON.parse(ls.stdout)
  } catch {
    // 输出不是 JSON 时保持已初始化的值：宁可让读数缺项，也不编一个结果
  }
  const sdkIsDir = lstatSync(pkgDir).isDirectory()
  const sdkIsSymlink = lstatSync(pkgDir).isSymbolicLink()
  const depVersions = {}
  for (const name of [
    'esbuild',
    'gsap',
    'hyperframes',
    'pixi-filters',
    'pixi.js',
    'puppeteer-core',
    'three',
    'three-bvh-csg',
    'three-mesh-bvh'
  ]) {
    const p = join(projectDir, 'node_modules', name, 'package.json')
    depVersions[name] = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')).version : null
  }
  const lock = JSON.parse(readFileSync(join(projectDir, 'package-lock.json'), 'utf8'))
  sections.dependencyResolution = {
    packageJson: JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8')),
    npmLs: tree
      ? { name: tree.name, version: tree.version, problems: tree.problems ?? [], dependencies: tree.dependencies }
      : { raw: (ls.stdout ?? '').slice(0, 800), stderr: (ls.stderr ?? '').slice(0, 400) },
    sdkInstall: { path: pkgDir, isDirectory: sdkIsDir, isSymlink: sdkIsSymlink },
    sdkPostinstall: JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).scripts ?? null,
    dependencyVersions: depVersions,
    lockfile: {
      path: join(projectDir, 'package-lock.json'),
      sha256: shaFile(join(projectDir, 'package-lock.json')),
      rootDependency: lock.packages?.['']?.dependencies ?? null,
      sdkEntry: Object.keys(lock.packages ?? {}).filter((k) => k.includes('@framegantry/sdk'))
    }
  }
}

// ---------------------------------------------------------------- 6 工具链
{
  const which = (name) => {
    const r = sh('bash', ['-lc', 'command -v ' + name + ' || true'], projectDir)
    return (r.stdout ?? '').trim() || null
  }
  const ff = which('ffmpeg') ? sh('ffmpeg', ['-version']) : null
  sections.toolchain = {
    node: process.version,
    npm: (sh('npm', ['--version']).stdout ?? '').trim(),
    platform: process.platform,
    arch: process.arch,
    os: (sh('bash', ['-lc', 'cat /etc/os-release | head -2'], projectDir).stdout ?? '').trim().split('\n'),
    chrome: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
      .map((n) => ({ name: n, path: which(n) }))
      .filter((x) => x.path),
    ffmpeg: ff ? { path: which('ffmpeg'), version: (ff.stdout ?? '').split('\n')[0] } : { path: null, version: null },
    esbuildBin: existsSync(join(projectDir, 'node_modules/.bin/esbuild'))
      ? join(projectDir, 'node_modules/.bin/esbuild')
      : null
  }
}

// ---------------------------------------------------------------- 7 文档与环境
{
  const docs = {}
  for (const name of ['SDK.md', 'UPGRADE.md', 'DESCRIBE.json']) {
    const p = join(pkgDir, name)
    docs[name] = existsSync(p)
      ? { bytes: statSync(p).size, sha256: shaFile(p), firstLine: readFileSync(p, 'utf8').split('\n')[0] }
      : null
  }
  // DESCRIBE.json 必须与 describe() 严格相等（自述不复制引擎事实）
  const probeDir = join(projectDir, '.qp4-describe-probe')
  mkdirSync(probeDir, { recursive: true })
  writeFileSync(
    join(probeDir, 'probe.mjs'),
    "import { readFileSync } from 'node:fs'\nimport { describe } from '@framegantry/sdk'\nconst file = JSON.parse(readFileSync(process.argv[2], 'utf8'))\nconst live = await describe()\nconsole.log(JSON.stringify({ equal: JSON.stringify(live) === JSON.stringify(file) }))\n"
  )
  const probe = spawnSync(process.execPath, [join(probeDir, 'probe.mjs'), join(pkgDir, 'DESCRIBE.json')], {
    cwd: projectDir,
    encoding: 'utf8'
  })
  let describeEqual = null
  try {
    describeEqual = JSON.parse(probe.stdout.trim().split('\n').pop()).equal
  } catch {
    // 输出不是 JSON 时保持已初始化的值：宁可让读数缺项，也不编一个结果
  }
  sections.docsAndEnvironment = {
    docs,
    describeEqualsDescribeJson: describeEqual,
    describeProbe: { exit: probe.status, stderr: (probe.stderr ?? '').slice(0, 300) },
    env: {
      cwd: projectDir,
      relevantEnv: Object.fromEntries(
        Object.entries(process.env)
          .filter(([k]) => /^(CHROME|PUPPETEER|HYPERFRAMES|FRAMEGANTRY|NODE_|npm_)/.test(k))
          .map(([k, v]) => [k, v])
      )
    }
  }
}

const lockSummary = {
  sdkArchive: {
    bytes: sections.sdkArchive.bytes,
    sha256: sections.sdkArchive.sha256,
    entryCount: sections.sdkArchive.entryCount
  },
  cliEntry: {
    deliveryFileSha256: sections.cliEntry.deliveryFileSha256,
    declaredRoot: sections.cliEntry.declaredRoot.rule,
    resolvedInsideProject: sections.cliEntry.resolvedTargetInsideProject
  },
  productionRoots: {
    manifests: sections.productionRoots.manifests,
    byModality: sections.productionRoots.byModality,
    indexSha256: sections.productionRoots.index.sha256,
    indexIdsEqualDisk: sections.productionRoots.index.idsEqualDisk,
    rejected: sections.productionRoots.rejected.count
  },
  componentGraph: {
    components: sections.componentGraph.components,
    assetTotalBytes: sections.componentGraph.assetTotalBytes,
    missingAssets: sections.componentGraph.missingAssets
  },
  dependencyResolution: {
    dependencyVersions: sections.dependencyResolution.dependencyVersions,
    sdkIsSymlink: sections.dependencyResolution.sdkInstall.isSymlink,
    lockfileSha256: sections.dependencyResolution.lockfile.sha256
  },
  toolchain: {
    node: sections.toolchain.node,
    npm: sections.toolchain.npm,
    chromePaths: sections.toolchain.chrome.map((c) => c.path),
    ffmpeg: sections.toolchain.ffmpeg.version
  },
  docs: Object.fromEntries(Object.entries(sections.docsAndEnvironment.docs).map(([k, v]) => [k, v ? v.sha256 : null])),
  describeEqualsDescribeJson: sections.docsAndEnvironment.describeEqualsDescribeJson
}
const report = {
  artifact: 'qp4-inventory/1',
  generatedAt: new Date().toISOString(),
  inventorySha256: sha(JSON.stringify(lockSummary)),
  lockSummary,
  sections
}
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'inventory.json'), JSON.stringify(report, null, 2) + '\n')
console.log(
  'INVENTORY',
  JSON.stringify({
    sha256: report.inventorySha256,
    size: sections.sdkArchive.bytes,
    components: sections.componentGraph.components,
    rejected: sections.productionRoots.rejected.count,
    indexIdsEqualDisk: sections.productionRoots.index.idsEqualDisk,
    describeEqual: sections.docsAndEnvironment.describeEqualsDescribeJson,
    missingAssets: sections.componentGraph.missingAssets.length
  })
)
