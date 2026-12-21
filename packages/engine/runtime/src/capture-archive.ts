import { randomUUID } from 'node:crypto'
import { identifyFile as file } from '@framegantry/postprocess'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  realpathSync,
  copyFileSync,
  openSync,
  readSync,
  closeSync,
  statSync
} from 'node:fs'
import { constants, renameSync } from 'node:fs'
import { scanFrames } from './capture.ts'
import { dirname, resolve, join } from 'node:path'
import { sha256Hex, digestOf, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import { parseRenderMetaText } from './meta.ts'
import type { FrameStageResult } from './index.ts'
import { buildHyperframesArgv } from './argv.ts'
import { COMPOSITION_FLAG } from './credential.ts'
import { binaryReceiver } from './surface-data.ts'

const slot = '/*FG_CAPTURE_SESSION*/{"mode":"preview"}'
type Binding = {
  mode: 'capture'
  launch: string
  start: number
  end: number
  sample?: number
  outputFrame?: number
  layer?: string
  displayReference?: boolean
}
type ArchiveFile = { path: string; sha256: string; bytes: number }
type Commit = { ordinal: number; frame: number; seconds: number; file: ArchiveFile }
export type CaptureArchive = {
  dir: string
  binding: Binding
  argv: string[]
  frameHashes: string[]
  framesDir: string
  staticDedup: false
  page: string
  job: string
  fps: number
  source: ArchiveFile
  template: ArchiveFile
  derived: ArchiveFile
  compiled: ArchiveFile
  trace: ArchiveFile
  records: ArchiveFile
  commits: Commit[]
}

function bind(template: string, binding: Binding) {
  if (template.split(slot).length !== 2) throw new Error('E_CAPTURE_TEMPLATE')
  return template.replace(slot, JSON.stringify(binding))
}

export function beginCapture(
  artifact: BuildArtifact,
  plan: RenderPlan,
  pass: {
    argv: string[]
    framesDir: string
    logPath: string
    startFrame?: number
    endFrame?: number
    sample?: number
    outputFrame?: number
    layer?: string
    displayReference?: boolean
  },
  budget?: number,
  outDir = dirname(pass.logPath)
) {
  const launch = randomUUID()
  const start = pass.startFrame ?? 0,
    end = (pass.endFrame ?? plan.durationFrames - 1) + 1
  const path = pass.argv.find((a) => a.startsWith(COMPOSITION_FLAG))!.slice(COMPOSITION_FLAG.length)
  const range =
    start !== 0 || end !== plan.durationFrames || pass.argv.some((a) => a.startsWith('--start='))
      ? { startFrame: start, endFrame: end - 1 }
      : undefined
  const argv = buildHyperframesArgv({
    compositionFile: path,
    outDir: pass.framesDir,
    workers: 1,
    envDrift: false,
    fps: plan.fps,
    compositionWidth: plan.compositionWidth,
    compositionHeight: plan.compositionHeight,
    range
  })
  if (
    JSON.stringify(argv) !== JSON.stringify(pass.argv) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= end ||
    end > plan.durationFrames
  )
    throw new Error('E_CAPTURE_ARGUMENTS: ' + pass.logPath)
  const binding: Binding = {
    mode: 'capture',
    launch,
    start,
    end,
    sample: pass.sample,
    outputFrame: pass.outputFrame,
    layer: pass.layer,
    displayReference: pass.displayReference
  }
  const dir = join(outDir, 'captures', launch)
  mkdirSync(dir, { recursive: true })
  const template = readFileSync(path, 'utf8')
  const derived = bind(template, binding)
  const page = join(dirname(path), 'capture-' + launch + '.html')
  const source = join(dir, 'source.html')
  copyFileSync(artifact.entry, source)
  if (
    sha256Hex(readFileSync(source)) !== artifact.hostHtmlDigest ||
    (path === artifact.entry && sha256Hex(template) !== artifact.hostHtmlDigest)
  )
    throw new Error('E_CAPTURE_SOURCE_CHANGED')
  writeFileSync(join(dir, 'template.html'), template)
  writeFileSync(join(dir, 'derived.html'), derived)
  const records = { path: join(dir, 'commits.log'), budget }
  const framesDir = join(dir, 'frames')
  const logPath = join(dir, 'trace.log')
  writeFileSync(page, derived, { flag: 'wx' })
  return {
    records,
    framesDir,
    logPath,
    argv: argv.map((a) =>
      a.startsWith(COMPOSITION_FLAG) ? COMPOSITION_FLAG + page : a.startsWith('--output=') ? '--output=' + framesDir : a
    ),
    dispose() {
      rmSync(page, { force: true })
    },
    archive(stage: FrameStageResult, binPath: string): CaptureArchive {
      const trace = logPath
      const events = stage.metaEvents.filter((e) => e.compositionHash)
      const job = events[0]?.renderJobId
      const sessions = (stage.renderLog.text ?? '')
        .split('\n')
        .filter((s) => s.startsWith('[Browser] __renderSdk:session '))
      const instance = sessions[0]?.split(' ')[3]
      if (
        !job ||
        !/^[a-zA-Z0-9-]+$/.test(job) ||
        sessions.length !== 1 ||
        !instance ||
        !/^[\da-f-]{36}$/.test(instance) ||
        sessions[0] !== '[Browser] __renderSdk:session ' + launch + ' ' + instance
      )
        throw new Error('E_CAPTURE_SESSION: ' + trace)
      const debugRoot = process.env.PRODUCER_RENDERS_DIR
        ? resolve(process.env.PRODUCER_RENDERS_DIR, '..')
        : resolve(dirname(realpathSync(binPath)), '../..')
      const compiled = join(dir, 'compiled.html')
      copyFileSync(join(debugRoot, '.debug', job, 'compiled/index.html'), compiled)
      const commits = readCommits(records.path, binding, instance, plan.fps)
      const result: CaptureArchive = {
        dir,
        binding,
        page: instance,
        job,
        staticDedup: false,
        argv: this.argv,
        frameHashes: stage.frames.frameFileSha256!,
        framesDir,
        fps: plan.fps,
        source: file(source),
        template: file(join(dir, 'template.html')),
        derived: file(join(dir, 'derived.html')),
        trace: file(trace),
        compiled: file(compiled),
        records: file(records.path),
        commits
      }
      if (
        events.some((e) => e.renderJobId !== job || e.compositionHash !== result.compiled.sha256.slice(0, 16)) ||
        !readFileSync(compiled, 'utf8').includes(JSON.stringify(binding)) ||
        stage.metaEvents.some((e) => e.renderJobId !== job) ||
        !stage.metaEvents.some((e) => e.workerCount === 1) ||
        stage.metaEvents.some((e) => e.workerCount !== undefined && e.workerCount !== 1)
      )
        throw new Error('E_CAPTURE_COMPILED: ' + trace)
      const frameCount = end - start
      if (
        stage.frames.count !== frameCount ||
        stage.frames.sizes.some(
          (s, i) => s.frame !== i + 1 || s.width !== plan.compositionWidth || s.height !== plan.compositionHeight
        )
      )
        throw new Error('E_CAPTURE_FILES: ' + trace)
      return result
    },
    publish(stage: FrameStageResult, result: CaptureArchive) {
      // 归档和公共序列不能共用 inode。后续任务写坏公共路径不影响已发布运行。
      mkdirSync(pass.framesDir, { recursive: true })
      for (const { frame } of stage.frames.sizes) {
        const name = 'frame_' + String(frame).padStart(6, '0') + '.png'
        const dest = join(pass.framesDir, name)
        const pending = dest + '.' + launch
        copyFileSync(join(framesDir, name), pending, constants.COPYFILE_FICLONE)
        renameSync(pending, dest)
      }
      mkdirSync(dirname(pass.logPath), { recursive: true })
      copyFileSync(logPath, pass.logPath)
      stage.renderLog.path = pass.logPath
      stage.frames.dir = pass.framesDir
      const temp = join(dir, 'pending.json')
      writeFileSync(temp, JSON.stringify(result), { flag: 'wx' })
      renameSync(temp, join(dir, 'capture.json'))
    }
  }
}

// 分块只在当前请求内拼装。每次成功提交都有独立字节摘要，解码后按请求寻址。
function* records(path: string) {
  const fd = openSync(path, 'r')
  const buf = Buffer.allocUnsafe(65536)
  let tail = ''
  try {
    for (;;) {
      const bytes = readSync(fd, buf)
      if (!bytes) break
      const lines = (tail + buf.toString('latin1', 0, bytes)).split('\n')
      tail = lines.pop()!
      if (tail.length > 2000) throw Error('E_CAPTURE_RECORD: overlong line ' + path)
      yield* lines
    }
    if (tail.length) throw Error('E_CAPTURE_RECORD: truncated ' + path)
  } finally {
    closeSync(fd)
  }
}

export function readCommits(path: string, binding: Binding, page: string, fps: number, verify = false) {
  const commits: Commit[] = []
  let ordinal = 0,
    lineNo = 0,
    seconds: number | undefined
  const chunks: Buffer[] = []
  const bad = (): never => {
    throw new Error('E_CAPTURE_RECORD: ' + path + ':' + lineNo)
  }
  let next = binding.start
  const binary = binaryReceiver(path, verify)
  for (const line of records(path)) {
    lineNo++
    const prefix = '[Browser] __renderSdk:commit ' + binding.launch + ' ' + page + ' '
    if (!line.startsWith(prefix) || line.length > 2000) bad()
    const fields = line.slice(prefix.length).split(' ')
    const [seq, action, x, y, z] = fields
    if (action === 'start') {
      if (
        seconds !== undefined ||
        seq !== String(++ordinal) ||
        fields.length !== 3 ||
        !x ||
        !Number.isFinite(Number(x))
      )
        bad()
      seconds = Number(x)
      continue
    }
    if (seq !== String(ordinal) || seconds === undefined) return bad()
    if (action === 'blob' || action === 'sealed') {
      if (chunks.length) bad()
      binary.receive(fields)
      continue
    }
    if (action === 'skip') {
      binary.complete(null)
      if (
        fields.length !== 3 ||
        Number(x) !== seconds ||
        seconds !== 0 ||
        binding.start === 0 ||
        next !== binding.start ||
        chunks.length
      )
        bad()
      seconds = undefined
      continue
    }
    if (action === 'chunk') {
      if (fields.length !== 4 || x !== String(chunks.length) || !y) return bad()
      const data = Buffer.from(y, 'base64')
      if (data.toString('base64') !== y) bad()
      chunks.push(data)
      continue
    }
    if (action !== 'end' || fields.length !== 5 || !chunks.length || x !== String(chunks.length)) bad()
    const bytes = Buffer.concat(chunks)
    chunks.length = 0
    if (y !== String(bytes.length) || z !== sha256Hex(bytes)) return bad()
    const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    binary.complete(record.observation)
    const clock = Math.round(seconds * fps)
    // 接受同刻额外定位，不以日志条数推断图像编号。拒绝缺帧和越窗。
    if (
      Math.abs(seconds * fps - clock) > Number.EPSILON * Math.max(1, clock) * 4 ||
      clock < binding.start ||
      clock >= binding.end ||
      (clock !== next && clock !== next - 1) ||
      record.frame !== (binding.sample ?? clock) ||
      record.seconds !== seconds ||
      !Object.hasOwn(record, 'observation')
    )
      bad()
    const output = join(dirname(path), 'request-' + ordinal + '.json')
    if (!verify) writeFileSync(output, bytes, { flag: 'wx' })
    commits.push({ ordinal, seconds, frame: record.frame, file: { path: output, bytes: bytes.length, sha256: z } })
    seconds = undefined
    next = clock + 1
  }
  if (seconds !== undefined || next !== binding.end) bad()
  binary.complete(null)
  return commits
}

export function validArchive(archive: CaptureArchive, sourceDigest: string, job?: string, legacy = false): boolean {
  try {
    if (!archive || !job || archive.job !== job || archive.source.sha256 !== sourceDigest) return false
    if (!legacy || archive.frameHashes || archive.framesDir) {
      if (digestOf(JSON.parse(readFileSync(join(archive.dir, 'capture.json'), 'utf8'))) !== digestOf(archive))
        return false
      const frames = scanFrames(archive.framesDir)
      if (
        frames.naming.first !== 1 ||
        frames.count !== archive.binding.end - archive.binding.start ||
        frames.naming.gaps.length ||
        digestOf(frames.frameFileSha256) !== digestOf(archive.frameHashes)
      )
        return false
    }
    for (const item of [
      archive.source,
      archive.template,
      archive.derived,
      archive.compiled,
      archive.trace,
      archive.records,
      ...archive.commits.map((c) => c.file)
    ]) {
      if (statSync(item.path).size !== item.bytes || file(item.path).sha256 !== item.sha256) return false
    }
    const commits = readCommits(archive.records.path, archive.binding, archive.page, archive.fps, true)
    if (digestOf(commits) !== digestOf(archive.commits)) return false
    const trace = readFileSync(archive.trace.path, 'utf8')
    const events = parseRenderMetaText(trace)
    if (
      !trace.includes('[Browser] __renderSdk:session ' + archive.binding.launch + ' ' + archive.page + '\n') ||
      !events.some((e) => e.compositionHash === archive.compiled.sha256.slice(0, 16)) ||
      events.some((e) => e.renderJobId !== job)
    )
      return false
    const derived = bind(readFileSync(archive.template.path, 'utf8'), archive.binding)
    return (
      sha256Hex(derived) === archive.derived.sha256 &&
      readFileSync(archive.compiled.path, 'utf8').includes(JSON.stringify(archive.binding))
    )
  } catch {
    return false
  }
}
