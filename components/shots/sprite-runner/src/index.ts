// 游戏组件①：精灵表 + 瓦片地图 + 碰撞简版 + 帧号输入重放（ctx.primitives，不 import 任何包）。
//
// 像素面走引擎的受控纹理源（能力名 pixi.texture-source）：画布/纹理/精灵都由适配器持有，
// 组件只把一帧 rgba 缓冲交给 ctx.pixi.texture().commit()。本文件不建任何画布、
// 不取 2D 上下文、不写宿主元素。精灵表本身是一张程序化生成的 rgba 光栅（不引第三方贴图，
// 因此不需要许可信息），每帧按 spriteFrame() 给出的图集矩形做像素拷贝。
// 面板来自 ctx.raster.panel（rect > slots.panel > 整帧）。
// 声明输入 label：用 dom.tree 的文字叶画在左上（DOM 层在 pixi 层之上）。
const CELL = 24
const SHEET_COLUMNS = 2
const SHEET_COUNT = 4
const GATE_X = 200
const PREVIEW_LAP_FRAMES = 52
const INSPECTION = { x: 240, y: 24, width: 32, height: 20 }
function conveyorPart(frame, keys) {
  return { x: keys.left ? 40 : 40 + frame * 8, y: 29, width: 12, height: 8 }
}
// These disjoint rectangles are both the painted silhouette and the local
// preview hit shape. The lower-left opening belongs to the background.
const SPRITE_INK = [
  [4, 2, 16, 15],
  [10, 17, 10, 5]
]

function colorOf(R, hex, token) {
  if (typeof hex !== 'string' || hex.length === 0) throw new Error('E_PIXI_TOKEN_MISSING: ' + token)
  const c = R.parseColor(hex)
  return [c.r, c.g, c.b, 255]
}
function fillRect(img, R, x0, y0, w, h, rgba) {
  for (let y = y0; y < y0 + h; y++) {
    if (y < 0 || y >= img.height) continue
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= img.width) continue
      R.setPixel(img, x, y, rgba)
    }
  }
}
// 图集 → 目标矩形：整数像素拷贝，不插值（插值会糊掉「精灵帧」这件事本身）
function blit(src, dst, R, sx, sy, sw, sh, dx, dy, dw, dh) {
  for (let y = 0; y < dh; y++) {
    const ty = dy + y
    if (ty < 0 || ty >= dst.height) continue
    const syy = sy + Math.floor((y * sh) / dh)
    for (let x = 0; x < dw; x++) {
      const tx = dx + x
      if (tx < 0 || tx >= dst.width) continue
      const sxx = sx + Math.floor((x * sw) / dw)
      R.setPixel(dst, tx, ty, R.pixelAt(src, sxx, syy))
    }
  }
}

function playerX(frame, keys) {
  return keys.left ? 120 + (12 - (frame % 12)) * 4 : 120 + frame * 4
}

export default {
  previewRuleSource: {
    targets: ['gatePassed', 'permit', 'certifiedPass', 'partInside'],
    bodyIds: ['conveyor-part'],
    lapFrames: PREVIEW_LAP_FRAMES,
    rules: [
      { id: 'first-crossing', lineX: GATE_X, target: 'gatePassed', value: true, reset: 'lap' },
      { id: 'take-permit', jumpBeforeX: GATE_X, target: 'permit', value: true, reset: 'lap' },
      {
        id: 'certified-crossing',
        lineX: GATE_X,
        requires: 'permit',
        target: 'certifiedPass',
        value: true,
        reset: 'lap'
      },
      {
        id: 'inspection-entry',
        enter: { body: 'conveyor-part', area: INSPECTION },
        target: 'partInside',
        value: true,
        reset: 'lap'
      }
    ],
    sampleX: playerX,
    sampleBodies: (frame, keys) => ({ 'conveyor-part': conveyorPart(frame, keys) }),
    // These two bodies are initialized with the scene and are not respawned on a lap or camera change.
    objectGeneration: (id) => (id === 'player' || id === 'conveyor-part' ? 0 : undefined)
  },
  mount(el, opts) {
    const px = opts && opts.pixi
    const R = opts && opts.raster
    const dom = opts && opts.dom
    if (!px) throw new Error('shot.sprite-runner requires ctx.pixi (modality mixed)')
    if (!R) throw new Error('E_RASTER_API_MISSING: shot.sprite-runner needs vendor/raster.min.js')
    if (!dom) throw new Error('shot.sprite-runner requires the dom channel')
    if (typeof px.texture !== 'function')
      throw new Error('E_PIXI_TEXTURE_SOURCE_MISSING: shot.sprite-runner needs ctx.pixi.texture')
    const panel = R.panel(opts.rect, opts.composition)
    const w = Math.max(1, Math.round(panel.w))
    const h = Math.max(1, Math.round(panel.h))
    const slots = (opts && opts.slots) || {}
    const label = typeof slots.label === 'string' && slots.label.length > 0 ? slots.label.slice(0, 24) : 'sprite runner'
    // 色值只从受控入口取（px.color 是适配器的 token 表）；mount 期拿不到 ctx.theme，
    // 也不在这里读宿主或写默认色——缺 token 直接抛错。
    const surface = colorOf(R, px.color('color.surface'), 'color.surface')
    const accents = [
      colorOf(R, px.color('color.accent'), 'color.accent'),
      colorOf(R, px.color('color.text'), 'color.text'),
      colorOf(R, px.color('color.muted'), 'color.muted'),
      colorOf(R, px.color('color.accent'), 'color.accent')
    ]
    // 精灵表：2 列 x 2 行的程序化"跑动"帧（每格 24x24），透明处用底色——缓冲没有 alpha 合成
    const sheet = R.create(SHEET_COLUMNS * CELL, Math.ceil(SHEET_COUNT / SHEET_COLUMNS) * CELL, surface)
    for (let i = 0; i < SHEET_COUNT; i++) {
      const col = i % SHEET_COLUMNS
      const row = Math.floor(i / SHEET_COLUMNS)
      for (const [x, y, width, height] of SPRITE_INK)
        fillRect(sheet, R, col * CELL + x, row * CELL + y, width, height, accents[i])
    }
    const st = {
      R: R,
      w: w,
      h: h,
      tex: px.texture({ width: w, height: h, x: panel.x, y: panel.y }),
      surface: surface,
      text: colorOf(R, px.color('color.text'), 'color.text'),
      muted: colorOf(R, px.color('color.muted'), 'color.muted'),
      sheet: sheet,
      sheetSpec: { frameWidth: CELL, frameHeight: CELL, columns: SHEET_COLUMNS, count: SHEET_COUNT },
      // 瓦片地图：行优先的 tile id 表，1=地面，2=平台
      map: {
        columns: 16,
        rows: 3,
        data: [
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 0, 0, 2, 2, 0, 0, 0, 0, 2, 2, 0, 0, 0, 0, 1, 1, 1, 1, 1,
          1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1
        ]
      },
      sampleInput: opts.primitives.prepareInputReplay([
        { frame: 0, right: true },
        { frame: 12, left: true },
        { frame: 30, jump: true },
        { frame: 36, right: true }
      ])
    }
    dom.tree({
      children: [{ id: 'label', style: { x: 16, y: 14, color: 'color.text', font: 'type.family.body' }, text: label }]
    })
    el.__runner = st
    st.tex.commit(paint(st, Math.floor(opts.clock.localFrame), opts.primitives))
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__runner
    if (!st) return
    st.tex.commit(
      paint(
        st,
        Math.floor(ctx.clock.localFrame),
        ctx.primitives,
        ctx.localPreviewInput,
        ctx.localPreviewTarget,
        ctx.localPreviewRuleState,
        ctx.localPreviewReverse
      )
    )
  }
}

function paint(st, frame, p, previewInput, publishTarget, ruleState, reverse) {
  const api = st.R
  const R = reverse
    ? { pixelAt: api.pixelAt, setPixel: (image, x, y, rgba) => api.setPixel(image, st.w - 1 - x, y, rgba) }
    : api
  const img = api.create(st.w, st.h, st.surface)
  const keys = previewInput ?? st.sampleInput(frame)
  if (ruleState) frame %= PREVIEW_LAP_FRAMES
  // 玩家位置由「帧号 + 输入脚本」直接算出（不累加）：乱序 seek 同帧同画面
  const x = playerX(frame, keys)
  const groundY = st.h - 96
  const player = {
    x: x,
    y: groundY - CELL - (keys.jump ? Math.abs(Math.sin(((frame % 12) / 12) * Math.PI)) * 40 : 0),
    width: CELL,
    height: CELL
  }
  const platform = { x: 300, y: groundY - 56, width: 48, height: 24 }
  const hit = p.aabbOverlaps(player, platform)
  if (hit) player.y = platform.y - player.height

  const tile = Math.max(1, Math.floor(st.w / st.map.columns))
  for (let row = 0; row < st.map.rows; row++) {
    for (let col = 0; col < st.map.columns; col++) {
      const id = p.tileAt(st.map, col, row)
      if (!id) continue
      fillRect(
        img,
        R,
        col * tile,
        st.h - (st.map.rows - row) * tile,
        tile - 1,
        tile - 1,
        id === 1 ? st.surface : st.muted
      )
    }
  }

  const part = ruleState ? conveyorPart(frame, keys) : null
  if (ruleState && part) {
    fillRect(img, R, GATE_X, Math.max(0, groundY - 48), 2, 48, ruleState.gatePassed ? st.text : st.muted)
    if (ruleState.permit) fillRect(img, R, GATE_X - 12, Math.max(0, groundY - 48), 6, 6, st.text)
    fillRect(img, R, GATE_X + 4, Math.max(0, groundY - 48), 2, 48, ruleState.certifiedPass ? st.text : st.muted)
    const { x, y, width, height } = INSPECTION
    fillRect(img, R, x, y, width, height, ruleState.partInside ? st.text : st.muted)
    fillRect(img, R, x + 1, y + 1, width - 2, height - 2, st.surface)
    fillRect(img, R, part.x, part.y, part.width, part.height, st.muted)
  }

  const px = Math.round(player.x),
    py = Math.round(player.y)
  if (publishTarget) {
    const clipped = ([x, y, width, height]) => {
      const left = Math.max(0, x),
        top = Math.max(0, y)
      const right = Math.min(st.w, x + width),
        bottom = Math.min(st.h, y + height)
      return right > left && bottom > top ? [[reverse ? st.w - right : left, top, right - left, bottom - top]] : []
    }
    const publish = (objectId, x, y, ink) =>
      publishTarget({
        objectId,
        generation: 0,
        origin: [reverse ? st.w - x : x, y],
        xAxis: reverse ? -1 : 1,
        visible: ink.flatMap(clipped)
      })
    if (part) {
      // The sheet's backing rectangle also covers the earlier painted conveyor body.
      const { x, y, width, height } = part
      const x1 = Math.max(x, px),
        x2 = Math.min(x + width, px + CELL)
      const y1 = Math.max(y, py),
        y2 = Math.min(y + height, py + CELL)
      publish(
        'conveyor-part',
        x,
        y,
        x1 >= x2 || y1 >= y2
          ? [[x, y, width, height]]
          : [
              [x, y, width, y1 - y],
              [x, y2, width, y + height - y2],
              [x, y1, x1 - x, y2 - y1],
              [x2, y1, x + width - x2, y2 - y1]
            ]
      )
    }
    publish(
      'player',
      px,
      py,
      SPRITE_INK.map(([x, y, width, height]) => [px + x, py + y, width, height])
    )
  }
  const f = p.spriteFrame(st.sheetSpec, frame)
  blit(st.sheet, img, R, f.x, f.y, f.width, f.height, px, py, player.width, player.height)

  fillRect(img, R, 0, 0, 4, 4, st.text)
  return img
}
