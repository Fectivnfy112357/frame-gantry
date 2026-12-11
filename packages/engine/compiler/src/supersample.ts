/**
 * 统一渲染段的超采样开关（D8）与固定采样点降采样。
 *
 * 口径来自计划 §9-7 与设计 U-4：
 *  - **只对 D2 矢量路径所在模态（DOM）开 4×4**；three / pixi 保持 1，且必须与开启前逐位一致；
 *  - 采样点位置固定（整数 4×4 网格，不随机），所以结果确定；
 *  - 「是否启用」进 `fingerprint.supersample`（只记录不比较）；采样格 n×n 是策略常量，
 *    写进 P4 的基线记录，不塞进冻结指纹契约（加字段要配迁移）。
 *
 * 为什么策略在编译器而不是 argv：argv 的唯一产源是 `runtime/src/argv.ts`，
 * 追加参数会让 G11c 的断言失去意义（UT-RT-01）。因此开关由引擎策略决定，实际值进指纹。
 */

/** 采样格边长：每个输出像素取 4×4 = 16 个固定位置的样本。 */
export const SUPERSAMPLE_N = 4

/** 模态 → 采样格。未列出的模态按 1 处理（= 用今天的像素，不进重定范围）。 */
export type SupersampleModality = 'dom' | 'pixi' | 'three' | 'mixed'

export const SUPERSAMPLE_POLICY: Readonly<Record<SupersampleModality, number>> = {
  // D2（2D 图形与文字）的矢量路径落在 DOM 通道：7 个 draw.* 与 DOM 文本（设计 §3.2 / §2.11.2）
  dom: SUPERSAMPLE_N,
  // pixi：显式 antialias:false，AA 属渲染器参数、不是引擎段（设计 §2.11.2 的 pixi 抗锯齿行）
  pixi: 1,
  // three：同上（three-page.ts 的 antialias:false）
  three: 1,
  // mixed 不享受「开了一半」：混合实例按关处理，宁可少开也不扩到未开启的段
  mixed: 1
}

export function supersampleFor(modality: string | undefined): number {
  const n = modality === undefined ? undefined : (SUPERSAMPLE_POLICY as Record<string, number>)[modality]
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 1
}

/** 本次渲染里是否真的有实例走超采样段（fingerprint.supersample 的实际值）。 */
export function supersampleEnabled(modalities: readonly (string | undefined)[]): boolean {
  return modalities.some((m) => supersampleFor(m) > 1)
}

/**
 * 固定采样点的箱式降采样：n×n 个样本取平均，alpha 先乘后归一（预乘平均），
 * 避免「半透明边缘被当成颜色参与平均」导致暗边。整数运算 + Math.round，逐位确定。
 *
 * `src` 是 w·n × h·n 的 RGBA 缓冲（页面侧由 n 倍画布读回）
 */
export function downsampleBoxRgba(src: Uint8Array | Uint8ClampedArray, w: number, h: number, n: number): Uint8Array {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new Error('E_SUPERSAMPLE_SIZE: expected positive integers, got ' + String(w) + 'x' + String(h))
  }
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('E_SUPERSAMPLE_N: expected integer >= 1, got ' + String(n))
  }
  const sw = w * n
  const sh = h * n
  if (src.length !== sw * sh * 4) {
    throw new Error(
      'E_SUPERSAMPLE_BUFFER: expected ' +
        String(sw * sh * 4) +
        ' bytes for ' +
        String(sw) +
        'x' +
        String(sh) +
        ', got ' +
        String(src.length)
    )
  }
  const out = new Uint8Array(w * h * 4)
  const denom = n * n
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sa = 0
      let sr = 0
      let sg = 0
      let sb = 0
      for (let sy = 0; sy < n; sy++) {
        let i = ((y * n + sy) * sw + x * n) * 4
        for (let sx = 0; sx < n; sx++, i += 4) {
          const a = src[i + 3] as number
          sa += a
          sr += (src[i] as number) * a
          sg += (src[i + 1] as number) * a
          sb += (src[i + 2] as number) * a
        }
      }
      const o = (y * w + x) * 4
      out[o + 3] = Math.round(sa / denom)
      if (sa > 0) {
        out[o] = Math.round(sr / sa)
        out[o + 1] = Math.round(sg / sa)
        out[o + 2] = Math.round(sb / sa)
      }
    }
  }
  return out
}

/**
 * 页面侧的超采样段源码（宿主逐字注入，不在页面里二次实现别的口径）。
 *
 * 与 `downsampleBoxRgba` 是同一套算式：`tests/unit/compiler/supersample.test.ts` 把这段源码
 * 求值后与 Node 侧逐个比对，防止两边漂移。
 */
export const SUPERSAMPLE_PAGE_SOURCE = `function __fgCreateSupersample(n) {
  function downsample(src, w, h) {
    var denom = n * n;
    var sw = w * n;
    var out = new Uint8Array(w * h * 4);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var sa = 0, sr = 0, sg = 0, sb = 0;
        for (var sy = 0; sy < n; sy++) {
          var i = ((y * n + sy) * sw + x * n) * 4;
          for (var sx = 0; sx < n; sx++, i += 4) {
            var a = src[i + 3];
            sa += a;
            sr += src[i] * a;
            sg += src[i + 1] * a;
            sb += src[i + 2] * a;
          }
        }
        var o = (y * w + x) * 4;
        out[o + 3] = Math.round(sa / denom);
        if (sa > 0) {
          out[o] = Math.round(sr / sa);
          out[o + 1] = Math.round(sg / sa);
          out[o + 2] = Math.round(sb / sa);
        }
      }
    }
    return out;
  }
  function create(w, h) {
    if (!(w > 0) || !(h > 0)) throw new Error('E_SUPERSAMPLE_SIZE: stage needs positive w/h, got ' + w + 'x' + h);
    var scale = n;
    var cv = document.createElement('canvas');
    cv.width = w * scale;
    cv.height = h * scale;
    var g = cv.getContext('2d');
    if (!g) throw new Error('E_SUPERSAMPLE_CANVAS: 2d context unavailable for the supersample stage');
    return {
      n: n,
      width: w,
      height: h,
      clear: function () { g.clearRect(0, 0, cv.width, cv.height); },
      polygon: function (points, color) {
        if (!points || points.length < 3) throw new Error('E_SUPERSAMPLE_POLY: polygon needs at least 3 points');
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(points[0][0] * scale, points[0][1] * scale);
        for (var k = 1; k < points.length; k++) g.lineTo(points[k][0] * scale, points[k][1] * scale);
        g.closePath();
        g.fill();
      },
      resolve: function () {
        return downsample(g.getImageData(0, 0, cv.width, cv.height).data, w, h);
      },
      commit: function (target) {
        if (!target || typeof target.putImageData !== 'function') throw new Error('E_SUPERSAMPLE_TARGET: commit() needs a 2d context');
        var out = downsample(g.getImageData(0, 0, cv.width, cv.height).data, w, h);
        var img = target.createImageData(w, h);
        for (var j = 0; j < out.length; j++) img.data[j] = out[j];
        target.putImageData(img, 0, 0);
      }
    };
  }
  return { n: n, create: create, downsample: downsample };
}`

/**
 * 注入用的单行版本：宿主 HTML 的**结构行数**受 G7 的 `MAX_COMPOSITION_LINES`（300）约束，
 * 而 bootstrap 已占掉近 300 行。多行贴进去会把既有工程（`valid-open` 这类）推过线，
 * 那等于用「让门禁报警」换「一行代码」。所以注入一行，可读版本留在上面给评审与单测用。
 *
 * 前置条件：源码里不得出现 `//` 行注释（折叠成单行会把后面整段注释掉）。这条由单测守。
 */
export const SUPERSAMPLE_PAGE_INLINE = SUPERSAMPLE_PAGE_SOURCE.replace(/\s*\n\s*/g, ' ')
