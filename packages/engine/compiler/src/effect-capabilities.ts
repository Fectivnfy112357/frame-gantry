import type { Entry } from './capabilities.ts'
import type { ShotEffects } from './shot-effects.ts'

const viewGuide = 'doc/rendering/capture.md#用实际物体控制摄影机'
const lampGuide = 'doc/guides/render.md#物理材质和照明'
const cutGuide = 'doc/rendering/capture.md#同一挂载内的转场与曝光'

// 例子与真实编译器共用类型。这里的限额仅适用于示例输入，不能被解释成项目默认值。
const limits = { residentBytes: 67108864, scratchBytes: 16777216, points: 4194304, vertices: 100000, indices: 300000 }
const window = { instance: 'stage', span: [0, 24] } as const
const mark = { instance: 'stage', kind: 'point', id: 'actor' } as const
const tint = { key: 'color.accent', as: 'srgb' } as const
const track = (from: number, to = from) =>
  [
    { frame: 0, value: from, ease: 'linear' },
    { frame: 23, value: to, ease: 'linear' }
  ] as const
const examples = {
  views: {
    limits,
    views: [
      {
        ...window,
        aim: mark,
        move: { kind: 'dolly', axis: [0, 0, 1], distance: track(6, 4) },
        lens: { kind: 'fov', verticalDeg: track(45) }
      }
    ]
  },
  lamps: {
    limits,
    lamps: [
      {
        ...window,
        kind: 'sweep',
        target: mark,
        frameOfReference: 'view',
        tint,
        gain: track(1),
        width: 1,
        height: 3,
        distance: 3,
        yawDeg: track(-45, 45)
      }
    ]
  },
  cuts: {
    limits,
    cuts: [
      {
        ...window,
        kind: 'leak',
        layer: { instance: 'stage', kind: 'layer', id: 'main' },
        tint,
        centerUV: [track(0, 1), track(0.5)],
        normalXY: [1, 0],
        widthUV: 0.1,
        gain: track(1)
      }
    ]
  },
  shutter: { limits, cuts: [{ kind: 'shutter', span: [0, 24], target: 'scene', scale: 0.5 }] }
} satisfies Record<string, ShotEffects>

export function shotEntries(version: string): Entry[] {
  const base = {
    version,
    phase: 'script' as const,
    entry: 'compileAssembly',
    units: 'absolute frames [start,end), metres, degrees',
    space: 'world',
    defaults: {},
    resources: ['requiresThree'],
    consumers: ['renderArtifact'],
    lifetime: '装配编译参数，对指定实例生效，改后重新编译',
    errors: ['E_SHOT_EFFECT', 'E_SHOT_VIEW'],
    guide: viewGuide
  }
  const settings: Entry[] = [
    {
      ...base,
      id: 'shotEffects.views',
      summary:
        '视图 机位 相机 环绕 推拉 甩镜 穿越 变焦 移焦 视移 滚转 camera orbit dolly whip pass fov lockHeight focus shift roll',
      params: 'shotEffects:{limits,views:[{instance,span,aim,move,lens,rollDeg?,shift?,focus?}]}',
      inputs: ['assembly', 'limits', 'threeInstance', 'point'],
      result: ['view', 'projection'],
      constraints:
        '同一透视实例内登记目标，轨道覆盖实例内指定帧窗，拒绝同窗多视图写者或旧相机轨。锁高仅配 dolly。显式移焦须实深度，与自动对焦、多样本、折射和透明捕获互斥。',
      example: examples.views,
      negative: '未在同一实例登记 aim 或距离为零'
    },
    {
      ...base,
      id: 'shotEffects.lamps',
      summary: '灯光 灯轨 摄影棚布光 轮廓光 反射卡 扫光 体积光 studio rim sweep shaft lighting',
      params: 'shotEffects:{limits,lamps:[{instance,span,kind,target?,frameOfReference?,tint?,gain?,...}]}',
      inputs: ['assembly', 'limits', 'threeInstance'],
      result: ['illumination', 'shadow', 'reflection'],
      constraints:
        'studio、rim 和 sweep 需本实例绑定点与主题光色。shaft 另指向覆盖全窗且投影的主灯或背侧光，仅支持单层单样本透视，与曝光、移焦、多视图转场互斥。拒绝同种灯轨同窗重复写入。',
      example: examples.lamps,
      negative: '用 sweep 充当 shaft 的阴影源',
      errors: ['E_SHOT_LAMP', 'E_SHOT_EFFECT'],
      guide: lampGuide
    },
    {
      ...base,
      id: 'shotEffects.cuts',
      summary: '切换 转场 漏光 硬切 匹配剪辑 轮廓 门洞 transition leak match alignCut contour portal',
      params: 'shotEffects:{limits,cuts:[{instance,span,kind,...}]}',
      inputs: ['assembly', 'limits', 'threeInstance'],
      result: ['layer', 'image'],
      constraints:
        'leak 用独立全层。alignCut 要求已声明硬切和固定机位，与 views 及 subframe 互斥。双源要求同挂载独立不透明视图，禁子帧、透射、焦面和体积光。portal 要求同窗 frontToBack 穿越直至实例尾。同窗只允许一个输出写者。',
      example: examples.cuts,
      negative: '未登记主层或使用其他实例的视图',
      errors: ['E_SHOT_EFFECT', 'E_TRANSITION', 'E_ALIGNMENT'],
      guide: cutGuide
    },
    {
      ...base,
      id: 'shotEffects.cuts.shutter',
      resources: [],
      summary: '快门 曝光 运动模糊 shutter exposure motion blur',
      space: 'screen',
      units: 'absolute frames, shutter scale [0,1]',
      params: 'subframe:true, shotEffects:{limits,cuts:[{kind:"shutter",span,target,scale}]}',
      inputs: ['assembly', 'limits', 'subframe', 'authorized exposure'],
      result: ['exposure'],
      constraints:
        '需编译 subframe:true，在 renderArtifact 传获授权的 exposure。整景或独立 DOM，同一时窗不得与相同目标、整景或已有固定快门竞争，禁止分层捕获。',
      example: examples.shutter,
      negative: '未授权曝光或重叠目标',
      errors: ['E_SHOT_EFFECT', 'E_MOTION_BLUR_NOT_AUTHORIZED'],
      guide: cutGuide
    }
  ]
  function binding(
    member: string,
    summary: string,
    params: string,
    example: string,
    constraints: string,
    transition = false
  ): Entry {
    return {
      ...base,
      id: 'shot.binding.' + member,
      entry: 'ctx.scene3d.bindings.' + member,
      phase: 'mount',
      summary,
      params,
      inputs: params.split(', ').filter((name) => !name.endsWith('?')),
      resources: ['requiresThree', transition ? 'shot.transitions' : 'shot.bindings'],
      result: [member],
      consumers: [transition ? 'shotEffects.cuts' : 'shotEffects'],
      lifetime: '当前挂载代次，封存后只读',
      example: 'ctx.scene3d.bindings.' + member + '(' + example + ')',
      constraints,
      negative: '重名、跨实例或过期登记',
      guide: transition ? cutGuide : viewGuide,
      errors: transition ? ['E_TRANSITION', 'E_ALIGNMENT'] : ['E_SHOT_VIEW']
    }
  }
  return [
    ...settings,
    binding(
      'point',
      '绑定目标点 镜头 灯光 target point',
      'id, object, local?, fixed?',
      "'actor',mesh,[0,0,0]",
      '本实例场景中的物体。fixed 为真时世界矩阵不能再变。'
    ),
    binding(
      'opening',
      '开孔墙 孔边界 passage opening',
      'id, mesh, boundary',
      "'door',wall,{outer,islands:[]}",
      '独立刚性平面墙，孔和岛须与实际几何一致。'
    ),
    binding(
      'view',
      '转场视图 transition view',
      'id, root, role',
      "'a',ctx.scene,'primary'",
      '主场景用 primary，第二个独立场景用 mapped。',
      true
    ),
    binding(
      'layer',
      '转场图层 full layer',
      'id, viewId, scope',
      "'main','a','full'",
      '只支持本次挂载视图的独立全层。',
      true
    ),
    binding(
      'output',
      '线性图像 linear image',
      'id, layerId, phase',
      "'color','main','linear'",
      '引用已登记的全层。',
      true
    ),
    binding(
      'rings',
      '遮罩轮廓 配对环 contour rings',
      'id, node, records',
      "'shape',mesh,[{id:'rim',points,hole:false,parent:null}]",
      '单一外环和具名孔。',
      true
    ),
    binding(
      'pose',
      '硬切姿态轨 cut pose',
      'id, object, input',
      "'move',mesh,{span:[0,24],position:[xKeys,yKeys,zKeys]}",
      '场景直接子节点，只允许一个姿态写者，轨道须覆盖有效帧。',
      true
    )
  ]
}
