/**
 * QP4-04 逐行复作：把 QP1-01 冻结的 65 行放到**不含仓库源码的安装工程**里逐行复作。
 *
 * 数据源：src/tooling/data/qp1-behavior-rows.json（由 behavior-matrix.md 冻结 v1 摘录，
 * 带源文件 sha256；此脚本不改判例、不删行、不给未做到的行找替身）。
 *
 * 三种结论（只此三种）：
 *   成立      该行的可观察不退事实在安装态被复现，且没有出现反例；
 *   不成立    复作之后与不退事实不符（空帧、该动没动、声明输入没有可见效果等）；
 *   无法复作  组件不在候选包里（明确拒绝）／历史对照无对应实现／观测手段不足以判该事实。
 * 无法复作必须写清缺什么、归属哪个工作项。
 *
 * 两段式：先 render（真渲染，产物落 <out>/rows/<row>/），再 finalize（读回读数 + 合并目视判读，
 * 写 <out>/rows65.json）。目视判读来自 --visual 文件（人工看条带图后的记录），不由脚本臆造。
 *
 * 用法：
 *   node src/tooling/scripts/qp4-install-rows65.mjs --project <installed-dir> --out <dir>
 *   node src/tooling/scripts/qp4-install-rows65.mjs --project <installed-dir> --out <dir> --finalize --visual <file>
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const has = (name) => args.includes('--' + name)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const projectDir = resolve(opt('project', 'out/quality-convergence/QP4/inst15'))
const outDir = resolve(opt('out', 'out/quality-convergence/QP4/rows65'))
const finalize = has('finalize')
const visualPath = opt('visual', '')
const rowsPath = join(repoRoot, 'src/tooling/data/qp1-behavior-rows.json')
const histDir = opt('hist-dir', '/home/fectivnfy/下载/图形化渲染测试/multi-segment-proof-20261211')
// 只用于迭代排查：--only S43,S49 只渲染指定行，且产物里标 partial:true。
// 出正式读数时不许带这个参数（finalize 会校验它是全量）。
const only = opt('only', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(pkgDir)) throw new Error('no installed package at ' + pkgDir)
const declared = JSON.parse(readFileSync(rowsPath, 'utf8'))
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

/** 逐行探针规格：只对**随包里真有的**组件给规格。窗口按该行不退事实选，帧号是实例内相对帧。 */
const PROBES = {
  S01: {
    window: { start: 0, count: 12 },
    // A 臂不给槽位：曲率取主题令牌 1.2（默认行为）、线宽取令牌 1.5；
    // B 臂只把曲率置 1（中性）——两臂差因此只归因到「有没有几何变形」。
    // lineWidth 输入由矩阵的 A/B 臂（2 vs 6）单独证，不在这条探针里混着改两个参数。
    arms: { A: {}, B: { curvature: 1 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证默认曲率与中性曲率的画面不同；「曲率是几何变形而非亮度差」由条带图与 UT-QC-22 判读。'
  },
  S02: {
    window: { start: 0, count: 12 },
    arms: { A: { strength: 0.2 }, B: { strength: 0.9 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 strength 改变抖动图案；「抖动的色阶闭包」由条带图判读。'
  },
  S03: {
    window: { start: 0, count: 12 },
    arms: { A: { amount: 0.1 }, B: { amount: 0.8 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 amount 改变颗粒强度且逐帧变化；「乱序 seek 同帧同画面」由安装态重渲判定。'
  },
  S04: {
    window: { start: 0, count: 12 },
    arms: { A: { pitch: 8, angle: 15 }, B: { pitch: 20, angle: 45 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 pitch/angle 改变网点；「网点跟随色阶」由条带图判读。'
  },
  S05: {
    window: { start: 0, count: 12 },
    arms: { A: { scale: 4 }, B: { scale: 16 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 scale 改变像素格大小；「裁剪不越面板」由条带图判读。'
  },
  S06: {
    window: { start: 0, count: 12 },
    arms: { A: { offset: 2 }, B: { offset: 12 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 offset 改变通道偏移；「通道偏移不越面板」由条带图判读。'
  },
  S43: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'storm' }, B: { label: 'calm' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变画面（DOM 文字层）与粒子逐帧分布；「同种子同分布」由两臂像素面判定。'
  },
  S49: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'runner' }, B: { label: 'sprinter' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变画面（DOM 文字层）与精灵位置逐帧变化；「精灵状态与位置随帧」由条带图判读。'
  },
  S13: {
    window: { start: 0, count: 20 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证「相位随实例时长变化」（环半径逐帧变化、非空帧）；「显隐」的视觉观感由条带图判读。'
  },
  S22: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'QP4' }, B: { label: 'QP4B' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证分区在场、随帧变化、label 改变画面；边界是否清晰由条带图判读。'
  },
  S33: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated', 'noMountFailure'],
    semantic:
      '资产（glb/贴图/HDR）由清单声明经 ctx.asset 取用；非空帧与镜头运动为机械读数，「模型与镜头正确绑定」由条带图判读。'
  },
  S34: {
    window: { start: 0, count: 126 },
    arms: { A: { label: 'QP4' }, B: { label: 'QP4B' } },
    labelVocabulary: 'label 是可见段画在色带上的文字（dom.text）；进入声明黑场后与两个盒子一起隐藏',
    rule: ['frames', 'blackWindow'],
    blackWindow: { darkFromFrame: 121, litMean: 8, darkMean: 8 },
    semantic:
      '源码级黑场：drawAt 在 frameIndex>=120 把两个盒子设为不可见（不是 CSS 动画）。机械读数证 1–120 非黑、121–126 纯黑。'
  },
  S36: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「角色分件与姿态变化」由条带图判读（只记所见，不推断骨架结构）。'
  },
  S37: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'arms' }, B: { label: 'legs' } },
    labelVocabulary: 'arms / legs / torso / head 指定被驱动的部件；未声明或未识别 = 全身循环（all）',
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变画面（arms 只摆臂、legs 只抬腿）；「驱动所指定部件」的部件级归因由条带图判读。'
  },
  S39: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated', 'noMountFailure'],
    semantic: '两份 model-doc 经清单声明取用；非空帧与视角变化为机械读数，具体模型形态由条带图判读。'
  },
  S42: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'cube' }, B: { label: 'torus' } },
    labelVocabulary: 'cube / sphere / torus / cylinder 指定被环绕的主体形态；未声明或未识别 = cube',
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧、逐帧变化与 label 改变主体；「环绕视角及透视随同一主体」由条带图判读。'
  },
  S44: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「台座与相机的三维关系」由条带图判读。'
  },
  S45: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'cone' }, B: { label: 'sphere' } },
    labelVocabulary: 'cone / sphere / cube 指定顶件形态；未声明或未识别 = cone；三种顶件都 castShadow',
    rule: ['frames', 'nonblank', 'animated'],
    semantic:
      '机械读数证非空帧、逐帧变化与 label 改变顶件；「投影与遮挡不丢」由条带图判读（只能判画面内可投影/遮挡的关系）。'
  },
  S46: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated', 'noMountFailure'],
    semantic: 'scene/model-doc 资产经清单声明取用；非空帧与运镜变化为机械读数，「远近层次」由条带图判读。'
  },
  S47: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated', 'noMountFailure'],
    semantic: 'scene/model-doc 资产经清单声明取用；非空帧与运镜变化为机械读数，「远近结构与尺度」由条带图判读。'
  },
  S48: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「环境与前景分层」由条带图判读。'
  },
  S50: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「飞越轨迹及近远视差」由条带图判读。'
  },
  S51: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「载具部件、位姿与镜头一致」由条带图判读。'
  },
  S07: {
    window: { start: 0, count: 12 },
    arms: { A: { series: [0.4, 0.7, 0.5, 0.9] }, B: { series: [0.9, 0.3, 0.6, 0.2] } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 输入 series 改变柱高；「类别对应柱条和标签」由条带图判读。'
  },
  S08: {
    window: { start: 0, count: 12 },
    arms: { A: { series: [0.2, 0.6, 0.35, 0.8] }, B: { series: [0.8, 0.3, 0.9, 0.5] } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 series 改变折线；「折线节点及标签对应」由条带图判读。'
  },
  S09: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'alpha' }, B: { label: 'beta' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 是否改变画面；图内没有文字原子，label 未接线时两臂相同 → 该行按「与输入不符」判不成立。'
  },
  S10: {
    window: { start: 0, count: 12 },
    arms: { A: { text: 'brush A' }, B: { text: 'brush B' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 text 改变题注；「笔画按时展开」由条带图判读。'
  },
  S12: {
    window: { start: 0, count: 12 },
    arms: { A: { intensity: 2 }, B: { intensity: 5 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 intensity 缩放冲击范围；「冲击在触发位置显现」由条带图判读。'
  },
  S14: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'track' }, B: { label: 'circuit' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变地图标题；「地图和位置标记对应」由条带图判读。'
  },
  S11: {
    window: { start: 0, count: 12 },
    arms: { A: { text: 'typing on frame index' }, B: { text: 'second take of the line' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 text 改变出字内容；「光标和逐字揭示同步」由条带图判读。'
  },
  S15: {
    window: { start: 0, count: 12 },
    arms: { A: { unit: 'km/h' }, B: { unit: 'mph' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 unit 改变读数单位；「速度和位置读数按事件改变」由条带图判读。'
  },
  S16: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'speed', value: 128 }, B: { label: 'torque', value: 64 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label/value 改变读数；「标签和值对应且不越面板」由条带图判读。'
  },
  S17: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'status' }, B: { label: 'ready' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变状态文字；「标签数值和状态一致」由条带图判读。'
  },
  S18: {
    window: { start: 0, count: 12 },
    arms: { A: { text: 'subtitle text', speaker: 'narrator' }, B: { text: 'second line here', speaker: 'host' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 text/speaker 改变字幕；「字幕内容及底栏位置独立」由条带图判读。'
  },
  S19: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'log', lines: ['boot', 'load', 'ready'] }, B: { title: 'trace', lines: ['one', 'two'] } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title/lines 改变日志；「日志顺序与揭示时序一致」由条带图判读。'
  },
  S20: {
    window: { start: 0, count: 12 },
    arms: { A: { index: 1, title: 'chapter' }, B: { index: 2, title: 'second' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 index/title 改变章节卡；「章节标题和副标题分层」由条带图判读。'
  },
  S21: {
    window: { start: 0, count: 12 },
    arms: { A: { sender: 'guest', message: 'hello' }, B: { sender: 'host', message: 'copy' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 sender/message 改变面板；「消息顺序、角色及内容对应」由条带图判读。'
  },
  S23: {
    window: { start: 0, count: 12 },
    arms: { A: { name: 'untitled.txt', size: '0 kB' }, B: { name: 'report.pdf', size: '12 kB' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 name/size 改变文件卡；「文件标签和摘要独立」由条带图判读。'
  },
  S24: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'form', fields: 3 }, B: { title: 'signup', fields: 5 } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title/fields 改变表单；「表单标签和值对应」由条带图判读。'
  },
  S25: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '无声明输入；机械读数证非空帧与逐格高亮变化，「卡片数量正确且不互盖」由条带图判读。'
  },
  S26: {
    window: { start: 0, count: 12 },
    arms: {
      A: { text: 'kinetic type', mode: 'decode', speed: 2 },
      B: { text: 'kinetic type', mode: 'reveal', speed: 2 }
    },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 mode 改变解码形态；「文本模式和帧时同步」由条带图判读。'
  },
  S27: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'tilted', subtitle: 'perspective card' }, B: { title: 'angled', subtitle: 'second side' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title/subtitle 改变卡面；「文字随倾斜容器而不脱锚」由条带图判读。'
  },
  S28: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'Title', kicker: 'section' }, B: { title: 'Second', kicker: 'part' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title/kicker 改变标题卡；「标题和副标题分区」由条带图判读。'
  },
  S29: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '无声明输入；机械读数证分栏在场与分隔线移动，「左右栏不互换或互盖」由条带图判读。'
  },
  S30: {
    window: { start: 0, count: 12 },
    arms: { A: { text: 'vertical copy', side: 'right' }, B: { text: 'vertical copy', side: 'left' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 side 改变列位；「纵向字序及锚位」由条带图判读。'
  },
  S31: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'untitled', status: 'ready' }, B: { title: 'console', status: 'busy' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title/status 改变窗口；「标题栏与主体分区」由条带图判读。'
  },
  S32: {
    window: { start: 0, count: 12 },
    arms: { A: { title: 'intro' }, B: { title: 'chapter one' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 title 改变片头；「片头分段及时长」由条带图判读。'
  },
  S35: {
    window: { start: 0, count: 24 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '无声明输入；机械读数证前 12 帧有两条色带、12 帧后纯黑（这是 SIL-01 的构造样本，事实分句见条带图判读）。',
    // 同一交付入口、**同一次渲染**的两个窗口：整条 24 帧看 SIL-01-f 的构造形态，
    // 后段 12 帧看「纯黑基线」。不改组件、不改 SIL-01 夹具、不拿别的片段顶替。
    secondWindow: { deriveFrom: 'main', start: 12, count: 12, label: 'pure-black-baseline' }
  },
  S38: {
    window: { start: 0, count: 24 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '无声明输入；three 场景 + DOM HUD 覆盖层。「游戏读数同步到参赛实体」由条带图与 HUD 读数判读。'
  },
  S40: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'open' }, B: { label: 'cut' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变左上文字；「开场元素按计划显现」由条带图判读。'
  },
  S41: {
    window: { start: 0, count: 12 },
    arms: { A: { label: 'open' }, B: { label: 'cut' } },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证 label 改变左上文字；「断点前后不重叠」由条带图判读。'
  },
  S52: {
    window: { start: 0, count: 12 },
    arms: { A: {}, B: null },
    rule: ['frames', 'nonblank', 'animated'],
    semantic: '机械读数证非空帧与逐帧变化；「动态水面变化及高光」由条带图判读。'
  }
}

const WIDTH = 640
const HEIGHT = 360

function readInstalled() {
  const root = join(pkgDir, 'components')
  const installed = new Map()
  for (const group of readdirSync(root)) {
    const gdir = join(root, group)
    if (!statSync(gdir).isDirectory() || group === 'themes' || group === 'registry') continue
    for (const name of readdirSync(gdir)) {
      const mp = join(gdir, name, 'manifest.json')
      if (!existsSync(mp)) continue
      const m = JSON.parse(readFileSync(mp, 'utf8'))
      installed.set(m.id, { manifest: m, dir: join(gdir, name) })
    }
  }
  const rejectedRaw = JSON.parse(readFileSync(join(root, 'registry/rejected.json'), 'utf8'))
  return { installed, rejected: rejectedRaw }
}

function frameStats(path) {
  const png = PNG.sync.read(readFileSync(path))
  const px = png.data
  let sum = 0
  let sumSq = 0
  let dark = 0
  let n = 0
  const hash = createHash('sha256')
  for (let i = 0; i < px.length; i += 4) {
    const v = (px[i] + px[i + 1] + px[i + 2]) / 3
    sum += v
    sumSq += v * v
    if (v < 8) dark += 1
    n += 1
  }
  hash.update(px)
  const mean = sum / n
  return {
    mean: Number(mean.toFixed(3)),
    std: Number(Math.sqrt(Math.max(0, sumSq / n - mean * mean)).toFixed(3)),
    darkFraction: Number((dark / n).toFixed(4)),
    digest: hash.digest('hex')
  }
}

function contactStrip(paths, outPath) {
  const imgs = paths.map((p) => PNG.sync.read(readFileSync(p)))
  const gap = 8
  const w = imgs.reduce((a, im) => a + im.width, 0) + gap * (imgs.length - 1)
  const h = Math.max(...imgs.map((im) => im.height))
  const out = new PNG({ width: w, height: h })
  out.data.fill(24)
  let ox = 0
  for (const im of imgs) {
    for (let y = 0; y < im.height; y++) {
      for (let x = 0; x < im.width; x++) {
        const src = (y * im.width + x) * 4
        const dst = (y * w + (ox + x)) * 4
        out.data[dst] = im.data[src]
        out.data[dst + 1] = im.data[src + 1]
        out.data[dst + 2] = im.data[src + 2]
        out.data[dst + 3] = 255
      }
    }
    ox += im.width + gap
  }
  writeFileSync(outPath, PNG.sync.write(out))
}

function docFor(row, slots, window) {
  const node = {
    path: 'p0',
    component: { id: row.component, version: row.version },
    stage: row.modality === 'three' ? 'three' : row.modality === 'pixi' ? 'pixi' : 'dom',
    startFrame: 0,
    durationFrames: window.count
  }
  if (slots && Object.keys(slots).length > 0) node.slots = slots
  return {
    assemblyVersion: 'qpa/1.1.0',
    composition: {
      id: 'qp4-row-' + row.row,
      width: WIDTH,
      height: HEIGHT,
      fps: 24,
      durationFrames: window.count,
      seed: 41
    },
    theme: { base: 'dark-grid' },
    components: [node]
  }
}

function runRow(row, armName, slots, window, dir) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(docFor(row, slots, window), null, 2) + '\n')
  const started = Date.now()
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 1800000
  })
  const elapsedMs = Date.now() - started
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  let payload = null
  try {
    payload = line ? JSON.parse(line) : null
  } catch {
    // 输出不是 JSON 时保持已初始化的值：宁可让读数缺项，也不编一个结果
  }
  const framesDir = join(dir, 'run/frames')
  const frameFiles = existsSync(framesDir)
    ? readdirSync(framesDir)
        .filter((f) => /^frame_\d+\.png$/.test(f))
        .sort()
    : []
  const logPath = join(dir, 'run/hyperframes.log')
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : ''
  const mountFailures = [...log.matchAll(/mount failed:?\s+(\S+)/g)].map((m) => m[1])
  return {
    arm: armName,
    slots,
    window,
    assembly: docPath,
    exit: proc.status,
    frames: payload?.frames ?? 0,
    frameFiles,
    framesDir,
    elapsedMs,
    mountFailures: [...new Set(mountFailures)],
    payload
  }
}

function checksFor(probe, runA, runB, statsA, statsB) {
  const checks = []
  const need = new Set(probe.rule)
  const push = (c) => checks.push({ ...c, required: need.has(c.name) })
  if (need.has('frames')) {
    push({
      name: 'frames',
      ok:
        runA.frames === probe.window.count &&
        runA.frameFiles.length === probe.window.count &&
        (runA.exit === 12 || runA.exit === 0),
      reading: {
        exit: runA.exit,
        exitAccepted: [0, 12],
        frames: runA.frames,
        files: runA.frameFiles.length,
        expected: probe.window.count
      }
    })
  }
  if (need.has('nonblank')) {
    const maxStd = Math.max(...statsA.map((s) => s.std))
    checks.push({ name: 'nonblank', ok: maxStd > 1.5, reading: { maxStd, threshold: 1.5 } })
  }
  if (need.has('animated')) {
    const distinct = new Set(statsA.map((s) => s.digest)).size
    checks.push({
      name: 'animated',
      ok: distinct > 1,
      reading: { distinctFrames: distinct, windowFrames: statsA.length }
    })
  }
  if (runB) {
    const same = statsA.length === statsB.length && statsA.every((s, i) => s.digest === statsB[i].digest)
    checks.push({
      required: true,
      decisive: true,
      name: 'armDiffers',
      ok: statsB.length === statsA.length && !same,
      reading: {
        armA: probe.arms.A,
        armB: probe.arms.B,
        identicalFrames: same,
        bExit: runB?.exit ?? null,
        bFrames: runB?.frames ?? 0
      }
    })
  }
  if (need.has('noMountFailure')) {
    checks.push({
      name: 'noMountFailure',
      ok: runA.mountFailures.length === 0,
      reading: { mountFailures: runA.mountFailures }
    })
  }
  if (need.has('blackWindow')) {
    const spec = probe.blackWindow
    const before = statsA.filter((s) => s.frame < spec.darkFromFrame)
    const after = statsA.filter((s) => s.frame >= spec.darkFromFrame)
    const minLit = Math.min(...before.map((s) => s.mean))
    const maxDark = Math.max(...after.map((s) => s.mean))
    push({
      name: 'blackWindow',
      ok: minLit > spec.litMean && maxDark < spec.darkMean,
      reading: {
        darkFromFrame: spec.darkFromFrame,
        litFrames: before.length,
        darkFrames: after.length,
        minLitMean: Number(minLit.toFixed(3)),
        maxDarkMean: Number(maxDark.toFixed(3)),
        firstDarkFrame: statsA.find((s) => s.mean < spec.darkMean)?.frame ?? null,
        litThreshold: spec.litMean,
        darkThreshold: spec.darkMean
      }
    })
  }
  return checks
}

function refusalOf(row, installedMap, rejected) {
  const dir = join(outDir, 'rows', row.row, 'refusal')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const doc = docFor(row, {}, { start: 0, count: 2 })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + '\n')
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 300000
  })
  const text = ((proc.stdout ?? '') + '\n' + (proc.stderr ?? '')).trim()
  const codeMatch = /refused: (E_[A-Z0-9_]+)/.exec(text)
  const entry = rejected[row.component] ?? null
  return {
    exit: proc.status,
    code: codeMatch ? codeMatch[1] : null,
    message: text.slice(0, 700),
    missing: entry ? [...new Set([entry.missingAtom, ...(entry.missingAtoms ?? [])].filter(Boolean))] : [],
    workItems: entry ? [...new Set([entry.workItem, ...(entry.workItems ?? [])].filter(Boolean))] : [],
    declaredReason: entry?.reason ?? null,
    installed: installedMap.has(row.component)
  }
}

function historicalEvidence() {
  const expected = {
    '000006': 'b25a85248e99af89690c21fb176d50c62696b81b5af6df8b79b60e9cbe7befc8',
    '000061': '7f61344cbf72fd93db96bb9c77c3298fc993b9c16945438128328bec5cfef9ab',
    '000091': 'a5ea889869b1637d68051ffb2d375f97f0b18bcf0b12e97023a1c8b0de0ee569'
  }
  const all = []
  const walk = (dir, depth) => {
    if (depth > 3 || !existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) walk(p, depth + 1)
      else if (/\.png$/.test(entry.name)) all.push(p)
    }
  }
  walk(histDir, 0)
  const frames = Object.entries(expected).map(([name, sha]) => {
    const hit = all.find((p) => p.includes(name)) ?? null
    return {
      frame: name,
      path: hit,
      expectedSha256: sha,
      actualSha256: hit ? createHash('sha256').update(readFileSync(hit)).digest('hex') : null
    }
  })
  return { dir: histDir, dirExists: existsSync(histDir), pngCount: all.length, frames }
}

function conventionReadings() {
  const cand = resolve(opt('cand', join(repoRoot, 'out/quality-convergence/QP4/cand')))
  const read = (rel) => JSON.parse(readFileSync(join(cand, rel), 'utf8'))
  const eq = (field, expected, actual) => ({
    field,
    expected,
    actual,
    ok: JSON.stringify(expected) === JSON.stringify(actual)
  })
  const out = {}
  const w = read('witness/witness.json')
  const wc = w.cases
  out.A01 = {
    artifact: join(cand, 'witness/witness.json'),
    expectations: [
      eq('visibleFrom0.status', 'confirmed', wc.visibleFrom0.firstVisible.status),
      eq('visibleFrom0.firstVisibleFrame', 0, wc.visibleFrom0.firstVisible.value.witness.firstVisibleFrame),
      eq('visibleFrom3.status', 'confirmed', wc.visibleFrom3.firstVisible.status),
      eq('visibleFrom3.firstVisibleFrame', 3, wc.visibleFrom3.firstVisible.value.witness.firstVisibleFrame),
      eq('fullyOccluded.status', 'declared-unconfirmed', wc.fullyOccluded.firstVisible.status),
      eq('noopVariant.rejected', true, wc.noopVariant.rejected),
      eq('noopVariant.code', 'E_VIS_VARIANT_NOOP', String(wc.noopVariant.message).split(':')[0])
    ]
  }
  const r2 = read('r2/r2.json')
  out.A02 = {
    artifact: join(cand, 'r2/r2.json'),
    expectations: [
      eq('positive.faults', [], r2.positive.faults),
      eq('positive.entitiesStatus', 'confirmed', r2.positive.entitiesStatus),
      eq('positive.dedupCount', 1, r2.positive.dedupCount),
      eq('positive.appearances[0].instancePaths', ['a', 'b'], r2.positive.appearances[0].instancePaths),
      eq('positive.appearances[0].startFrames', [0, 4], r2.positive.appearances[0].startFrames),
      eq('positive.render.exit', 12, r2.positive.render.exit),
      eq('positive.render.frames', 8, r2.positive.render.frames),
      eq(
        'negatives.sameNameDifferentEntity',
        'E_ASM_R2_ENTITY_DUPLICATE',
        r2.negatives.sameNameDifferentEntity.faults[0]
      ),
      eq('negatives.unboundAppearance', 'E_ASM_R2_UNBOUND', r2.negatives.unboundAppearance.faults[0]),
      eq('negatives.duplicateAppearance', 'E_ASM_R2_APPEARANCE_DUPLICATE', r2.negatives.duplicateAppearance.faults[0]),
      eq('negatives.instanceClaimedTwice', 'E_ASM_R2_INSTANCE_CLAIMED', r2.negatives.instanceClaimedTwice.faults[0])
    ]
  }
  const a3 = read('a03/a03.json')
  out.A03 = {
    artifact: join(cand, 'a03/a03.json'),
    expectations: [
      eq('summary.cases', 11, a3.summary.cases),
      eq('summary.ok', 11, a3.summary.ok),
      eq('summary.failed', 0, a3.summary.failed),
      eq('binding.positive.ok', true, a3.binding.positive.ok),
      eq('trail.monotonic', true, a3.trail.monotonic)
    ]
  }
  const at = read('atoms/atoms.json')
  const ids = (at.rows ?? []).map((r) => r.id)
  const a04ids = ['A04-hole-path-clip', 'A04-annular-arc', 'A04-wide-dash', 'A04-gradients', 'A04-glyph-determinism']
  out.A04 = {
    artifact: join(cand, 'atoms/atoms.json'),
    expectations: [
      ...a04ids.map((id) => eq('rows[' + id + '].status', 'verified', (at.rows.find((r) => r.id === id) ?? {}).status)),
      eq('summary.checks', 25, at.summary.checks),
      eq('summary.checksOk', 25, at.summary.checksOk),
      ...['E_VECTOR_OPEN_FILL', 'E_FONT_MISSING', 'E_GLYPH_OVERFLOW', 'E_VECTOR_BUDGET'].map((code) =>
        eq('negatives[' + code + '].rejected', true, ((at.negatives ?? []).find((n) => n.code === code) ?? {}).rejected)
      )
    ]
  }
  out.A05 = {
    artifact: join(cand, 'atoms/atoms.json'),
    expectations: [
      eq('rows[A05-lane-field].status', 'verified', (at.rows.find((r) => r.id === 'A05-lane-field') ?? {}).status),
      eq('summary.rows', 6, at.summary.rows),
      eq('summary.verified', 6, at.summary.verified),
      eq('summary.negativesRejected', 4, at.summary.negativesRejected)
    ]
  }
  void ids
  return out
}

if (!finalize) {
  const { installed, rejected } = readInstalled()
  mkdirSync(outDir, { recursive: true })
  const rows = only.length > 0 ? declared.rows.filter((r) => only.includes(r.row)) : declared.rows
  // 迭代时（--only）不要求「全部随包组件都进这次表」：全量运行时才做这条一致性检查
  const frozenIds = only.length > 0 ? declared.rows.map((r) => r.component) : rows.map((r) => r.component)
  const installedIds =
    only.length > 0 ? [...installed.keys()].filter((id) => frozenIds.includes(id)) : [...installed.keys()]
  const rejectedIds = Object.keys(rejected)
  const onlyInstalledNotFrozen = installedIds.filter((id) => !frozenIds.includes(id))
  const unmapped = frozenIds.filter((id) => !installed.has(id) && !rejectedIds.includes(id))
  const missingProbe = rows.filter((r) => installed.has(r.component) && !PROBES[r.row]).map((r) => r.row)
  const consistency = {
    frozen: {
      rows: rows.length,
      conventions: declared.conventions.length,
      historical: declared.historical.length,
      total: rows.length + declared.conventions.length + declared.historical.length
    },
    installed: installedIds.length,
    rejected: rejectedIds.length,
    installedAndFrozen: frozenIds.filter((id) => installed.has(id)).length,
    rejectedAndFrozen: frozenIds.filter((id) => rejectedIds.includes(id)).length,
    installedButNotFrozen: onlyInstalledNotFrozen,
    frozenIdsWithoutComponent: unmapped,
    installedRowsWithoutProbe: missingProbe,
    ok:
      (only.length > 0
        ? onlyInstalledNotFrozen.length === 0
        : onlyInstalledNotFrozen.length === 1 && onlyInstalledNotFrozen[0] === 'shot.scale-flight') &&
      unmapped.length === 0 &&
      missingProbe.length === 0
  }
  if (!consistency.ok) throw new Error('row/package consistency failed: ' + JSON.stringify(consistency))

  const findings = []
  for (const row of rows) {
    const rowDir = join(outDir, 'rows', row.row)
    if (!installed.has(row.component)) {
      const refusal = refusalOf(row, installed, rejected)
      const entry = {
        ...row,
        availability: 'rejected',
        refusal,
        verdict: '无法复作',
        verdictReason:
          '候选包明确拒绝该组件（K1：缺原子即拒绝，不做兼容双栈）。引用即退出 ' +
          refusal.exit +
          '，未出帧，故该行行为无法在候选上复作。',
        missing: refusal.missing,
        workItems: refusal.workItems
      }
      mkdirSync(rowDir, { recursive: true })
      writeFileSync(join(rowDir, 'row.json'), JSON.stringify(entry, null, 2) + '\n')
      findings.push({
        row: row.row,
        component: row.component,
        availability: 'rejected',
        exit: refusal.exit,
        code: refusal.code,
        missing: refusal.missing,
        workItems: refusal.workItems
      })
      console.log(
        row.row,
        row.component,
        'REJECTED exit=' + refusal.exit,
        refusal.code ?? '',
        refusal.missing.join('+')
      )
      continue
    }
    const probe = PROBES[row.row]
    const a = runRow(row, 'A', probe.arms.A, probe.window, join(rowDir, 'a'))
    const b = probe.arms.B ? runRow(row, 'B', probe.arms.B, probe.window, join(rowDir, 'b')) : null
    // 同入口的第二个窗口（只给「另一用途」绑证据的行走这条，不由脚本臆造结论）
    const statsOf = (run) =>
      run.frameFiles.map((f, i) => ({
        index: i,
        frame: i + 1,
        path: join(run.framesDir, f),
        ...frameStats(join(run.framesDir, f))
      }))
    const statsA = statsOf(a)
    const statsB = b ? statsOf(b) : []
    let second = null
    if (probe.secondWindow) {
      // 两个窗口必须来自**同一次渲染**：deriveFrom=main 时直接切主窗的帧统计，
      // 不再单独渲一遍（同一张图渲两次会引入「两次渲染」的口子，等于另一种取样）。
      const derived = probe.secondWindow.deriveFrom === 'main'
      const span = derived ? probe.window : { start: 0, count: probe.secondWindow.start + probe.secondWindow.count }
      const run2 = derived ? a : runRow(row, 'W2', probe.arms.A, span, join(rowDir, 'w2'))
      const stats2 = derived
        ? statsA.slice(probe.secondWindow.start)
        : run2.frameFiles
            .map((f, i) => ({
              index: i,
              frame: i + 1,
              path: join(run2.framesDir, f),
              ...frameStats(join(run2.framesDir, f))
            }))
            .slice(probe.secondWindow.start)
      second = {
        label: probe.secondWindow.label ?? 'second-window',
        derivedFromMainRun: !!derived,
        window: probe.secondWindow,
        render: { exit: run2.exit, frames: run2.frames, elapsedMs: run2.elapsedMs, mountFailures: run2.mountFailures },
        frames: stats2.map((s) => ({
          frame: s.frame,
          mean: s.mean,
          std: s.std,
          darkFraction: s.darkFraction,
          digest: s.digest
        })),
        checks: {
          frames: {
            ok:
              run2.frames === span.count &&
              run2.frameFiles.length === span.count &&
              stats2.length === probe.secondWindow.count,
            reading: {
              exit: run2.exit,
              rendered: run2.frames,
              windowFrames: stats2.length,
              expectedWindow: probe.secondWindow.count
            }
          },
          pureBlack: {
            ok: stats2.length > 0 && stats2.every((s) => s.mean === 0 && s.std === 0),
            reading: { maxMean: Math.max(...stats2.map((s) => s.mean)), maxStd: Math.max(...stats2.map((s) => s.std)) }
          },
          stillByDesign: {
            ok: new Set(stats2.map((s) => s.digest)).size === 1,
            reading: { distinct: new Set(stats2.map((s) => s.digest)).size }
          }
        }
      }
    }
    const picks = [statsA[0], statsA[Math.floor(statsA.length / 2)], statsA[statsA.length - 1]].filter(Boolean)
    const stripPath = join(rowDir, 'contact.png')
    if (picks.length === 3)
      contactStrip(
        picks.map((p) => p.path),
        stripPath
      )
    const checks = checksFor(probe, a, b, statsA, statsB)
    const entry = {
      ...row,
      availability: 'installed',
      probe: {
        window: probe.window,
        arms: probe.arms,
        rule: probe.rule,
        semantic: probe.semantic,
        labelVocabulary: probe.labelVocabulary ?? null,
        size: { width: WIDTH, height: HEIGHT }
      },
      render: {
        A: { exit: a.exit, frames: a.frames, elapsedMs: a.elapsedMs, mountFailures: a.mountFailures },
        B: b ? { exit: b.exit, frames: b.frames, elapsedMs: b.elapsedMs, mountFailures: b.mountFailures } : null
      },
      frames: statsA.map((s) => ({
        frame: s.frame,
        mean: s.mean,
        std: s.std,
        darkFraction: s.darkFraction,
        digest: s.digest
      })),
      checks,
      contactSheet: existsSync(stripPath) ? stripPath : null,
      contactPicks: picks.map((p) => p.frame),
      secondWindow: second,
      visual: null
    }
    mkdirSync(rowDir, { recursive: true })
    writeFileSync(join(rowDir, 'row.json'), JSON.stringify(entry, null, 2) + '\n')
    const failed = checks.filter((c) => c.required !== false && !c.ok)
    findings.push({
      row: row.row,
      component: row.component,
      availability: 'installed',
      failed: failed.map((c) => c.name),
      checks: checks.length
    })
    console.log(
      row.row,
      row.component,
      'RENDERED A=' + a.frames + 'f B=' + (b ? b.frames + 'f' : '-'),
      failed.length === 0 ? 'CHECKS-OK' : 'CHECK-FAIL:' + failed.map((c) => c.name).join(',')
    )
  }
  writeFileSync(
    join(outDir, 'render-report.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        candidate: pkg.version,
        projectDir,
        partial: only.length > 0,
        only,
        consistency,
        findings
      },
      null,
      2
    ) + '\n'
  )
  console.log('CONSISTENCY', JSON.stringify(consistency))
} else {
  const visual = visualPath ? JSON.parse(readFileSync(visualPath, 'utf8')) : { rows: {} }
  const rows = declared.rows
  const entries = []
  for (const row of rows) {
    const p = join(outDir, 'rows', row.row, 'row.json')
    if (!existsSync(p)) throw new Error('missing row artifact (render first): ' + p)
    const entry = JSON.parse(readFileSync(p, 'utf8'))
    if (entry.availability === 'installed') {
      const failed = entry.checks.filter((c) => c.required !== false && !c.ok)
      const arm = entry.checks.find((c) => c.name === 'armDiffers') ?? null
      entry.declaredInputEffect = arm === null ? 'no-declared-input-arm' : arm.ok ? 'visible' : 'inert'
      const v = visual.rows?.[row.row] ?? null
      entry.visual = v
      if (failed.length > 0) {
        entry.verdict = '不成立'
        entry.verdictReason =
          '机械检定未通过：' + failed.map((c) => c.name + '=' + JSON.stringify(c.reading)).join('; ')
      } else if (v === null) {
        throw new Error('row ' + row.row + ' has no visual note; refusing to grade it')
      } else if (v.holds === true) {
        entry.verdict = '成立'
        entry.verdictReason =
          '机械检定全通过（' + entry.checks.map((c) => c.name).join(',') + '）+ 条带图判读：' + v.judgment
      } else if (v.holds === false) {
        entry.verdict = '不成立'
        entry.verdictReason = '机械检定通过，但条带图与不退事实不符：' + v.judgment
      } else {
        entry.verdict = '无法复作'
        entry.verdictReason = '机械检定通过，但该行的语义部分在现有观测手段下不可判：' + v.judgment
      }
      entry.limits = v.limits ?? []
      // 冻结行的来源列是冻结文本，候选与它不一致时只在这里挂一句指向差异（不改冻结数据）
      if (v.sourceNote) entry.sourceNote = v.sourceNote
      // 第二窗口不参与该行判定，但它的检定结果必须显式出现：不通过就进 findings
      if (entry.secondWindow) {
        const bad = Object.entries(entry.secondWindow.checks ?? {}).filter(([, c]) => !c.ok)
        entry.secondWindow.passed = bad.length === 0
        if (bad.length > 0)
          findings.push({
            id: 'SECOND-WINDOW-FAILED',
            row: entry.row,
            component: entry.component,
            reading: entry.secondWindow.label + ': ' + bad.map(([k]) => k).join(',')
          })
      }
    }
    entries.push(entry)
  }
  const conv = conventionReadings()
  const conventions = declared.conventions.map((c) => {
    const v = visual.conventions?.[c.row] ?? null
    if (v === null) throw new Error('convention ' + c.row + ' has no note')
    const r = conv[c.row]
    if (!r) throw new Error('no evidence reading for convention ' + c.row)
    const bad = r.expectations.filter((e) => !e.ok)
    const verdict = bad.length > 0 ? '不成立' : v.holds === false ? '不成立' : '成立'
    return {
      ...c,
      evidence: r,
      checksFailed: bad.map((e) => e.field),
      visual: v,
      verdict,
      verdictReason:
        bad.length > 0
          ? '证据字段与预期不符：' +
            bad
              .map((e) => e.field + ' 实际=' + JSON.stringify(e.actual) + ' 预期=' + JSON.stringify(e.expected))
              .join('; ')
          : '同批安装态证据 ' + r.artifact + ' 的 ' + r.expectations.length + ' 个字段全部对上；' + v.judgment
    }
  })
  const historical = declared.historical.map((h) => {
    const v = visual.historical?.[h.row] ?? null
    if (v === null) throw new Error('historical ' + h.row + ' has no note')
    return { ...h, ...v }
  })
  const findings = []
  for (const e of entries) {
    if (e.availability === 'installed' && e.declaredInputEffect === 'inert') {
      findings.push({
        id: 'DECLARED-INPUT-INERT',
        row: e.row,
        component: e.component,
        reading: 'A/B 两臂逐帧字节相同：声明的 label 没有被组件读取（opts.slots 未使用）',
        scope:
          '组件级接线缺陷，不是缺原子；按冻结行的反例条件（与输入不符为反例），该行判不成立，见本行 verdict 与 checks.armDiffers'
      })
    }
    if (e.verdict === '不成立')
      findings.push({ id: 'ROW-FAILED', row: e.row, component: e.component, reading: e.verdictReason })
  }
  const all = [...entries, ...conventions, ...historical]
  const count = (k) => all.filter((r) => (r.verdict ?? null) === k).length
  const master = {
    artifact: 'qp4-rows65/1',
    generatedAt: new Date().toISOString(),
    candidate: { name: pkg.name, version: pkg.version, installedAt: pkgDir },
    source: {
      path: declared.sourcePath,
      sha256: declared.sourceSha256,
      table: 'src/tooling/data/qp1-behavior-rows.json'
    },
    historicalFootage: historicalEvidence(),
    counts: {
      total: all.length,
      rows: entries.length,
      conventions: conventions.length,
      historical: historical.length,
      established: count('成立'),
      failed: count('不成立'),
      unreproducible: count('无法复作'),
      byAvailability: entries.reduce((a, r) => ((a[r.availability] = (a[r.availability] ?? 0) + 1), a), {})
    },
    findings,
    gradingRule:
      'S 行判定按冻结行的「输入及不退事实」整栏：机械读数（帧数+退出码/非空/逐帧变化/黑窗/无挂载失败）为必需项；语义细项由条带图判读写入 visual。声明了输入的组件必须让 A/B 两臂画面不同——两臂逐帧字节相同即「与输入不符」，按冻结行自己的反例条件判该行不成立（不再以「矩阵记 static」为豁免；上一版那样写是错的，已改）。 checks 里的 `decisive` 只是给读者的标注（该检定是决定性的），判定只看 `required` 与 `ok`。',
    exitSemantics: {
      0: '体检完成',
      11: '图不可解释 / 被移除组件 / 装配拒绝（未出帧）',
      12: '捕获成功但不可标合格（候选链不产生发布合格结论）',
      13: '成片不可解码（inspect）',
      20: '用法错',
      note: '本轮没有一条正例到 exit 0 或 deliverable:true；所有「出帧」正例都是 12。12 不等于合格，本批不声明任何发布合格结论。'
    },
    rows: all
  }
  if (all.length !== 65) throw new Error('expected 65 rows, got ' + all.length)
  writeFileSync(join(outDir, 'rows65.json'), JSON.stringify(master, null, 2) + '\n')
  console.log('COUNTS', JSON.stringify(master.counts))
}
