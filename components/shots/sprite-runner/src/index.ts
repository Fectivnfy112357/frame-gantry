// 游戏组件①：精灵表 + 瓦片地图 + 碰撞简版 + 帧号输入重放（ctx.primitives，不 import 任何包）。
// 精灵表在首帧用主题色画进离屏 canvas（不引第三方贴图，因此不需要许可信息），
// 之后每帧用 spriteFrame() 算出的图集矩形 blit —— 这是「精灵表」原语的落点。
export default {
  mount(el) {
    el.__runner = { ready: false }
  },

  drawAt(ctx) {
    const p = ctx.primitives || {}
    const st = ctx.el && ctx.el.__runner
    if (!st) return
    const w = ctx.el.clientWidth || 640
    const h = ctx.el.clientHeight || 360

    if (!st.ready) {
      st.w = w
      st.h = h
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.style.display = 'block'
      ctx.el.appendChild(canvas)
      st.canvas = canvas
      st.g = canvas.getContext('2d')

      // 精灵表：2 列 x 2 行的程序化"跑动"帧（每格 24x24）
      const sheet = document.createElement('canvas')
      sheet.width = 48
      sheet.height = 48
      const sg = sheet.getContext('2d')
      const accents = [
        ctx.theme['color.accent'],
        ctx.theme['color.text'],
        ctx.theme['color.muted'],
        ctx.theme['color.accent']
      ]
      for (let i = 0; i < 4; i++) {
        const col = i % 2
        const row = Math.floor(i / 2)
        sg.fillStyle = accents[i]
        sg.fillRect(col * 24 + 4, row * 24 + 2, 16, 20)
        sg.clearRect(col * 24 + 4, row * 24 + 17, 6, 5)
      }
      st.sheet = { canvas: sheet, spec: { frameWidth: 24, frameHeight: 24, columns: 2, count: 4 } }

      // 瓦片地图：行优先的 tile id 表，1=地面，2=平台
      st.map = {
        columns: 16,
        rows: 3,
        data: [
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 0, 0, 2, 2, 0, 0, 0, 0, 2, 2, 0, 0, 0, 0, 1, 1, 1, 1, 1,
          1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1
        ]
      }
      st.input = [
        { frame: 0, right: true },
        { frame: 12, left: true },
        { frame: 30, jump: true },
        { frame: 36, right: true }
      ]
      st.ready = true
    }

    const g = st.g
    const keys = p.replayInput ? p.replayInput(st.input, ctx.frameIndex) : { left: false, right: false, jump: false }
    // 玩家位置由「帧号 + 输入脚本」直接算出（不累加）：乱序 seek 同帧同画面
    let x = 120 + ctx.frameIndex * 4
    if (keys.left) x = 120 + (12 - (ctx.frameIndex % 12)) * 4
    const groundY = h - 96
    const player = {
      x: x,
      y: groundY - 24 - (keys.jump ? Math.abs(Math.sin(((ctx.frameIndex % 12) / 12) * Math.PI)) * 40 : 0),
      width: 24,
      height: 24
    }
    const platform = { x: 300, y: groundY - 56, width: 48, height: 24 }
    const hit = p.aabbOverlaps ? p.aabbOverlaps(player, platform) : false
    if (hit) player.y = platform.y - player.height

    g.fillStyle = ctx.theme['color.surface']
    g.fillRect(0, 0, w, h)

    const tile = Math.floor(w / st.map.columns)
    for (let row = 0; row < st.map.rows; row++) {
      for (let col = 0; col < st.map.columns; col++) {
        const id = p.tileAt ? p.tileAt(st.map, col, row) : null
        if (!id) continue
        g.fillStyle = id === 1 ? ctx.theme['color.surface'] : ctx.theme['color.muted']
        g.fillRect(col * tile, h - (st.map.rows - row) * tile, tile - 1, tile - 1)
      }
    }

    const frame = p.spriteFrame ? p.spriteFrame(st.sheet.spec, ctx.frameIndex) : { x: 0, y: 0, width: 24, height: 24 }
    g.drawImage(
      st.sheet.canvas,
      frame.x,
      frame.y,
      frame.width,
      frame.height,
      player.x,
      player.y,
      player.width,
      player.height
    )

    g.fillStyle = ctx.theme['color.text']
    g.fillRect(0, 0, 4, 4)
  }
}
