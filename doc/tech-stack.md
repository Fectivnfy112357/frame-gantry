# 图形化渲染框架 · 技术选择文档

状态：选型已定（已裁决的四项决定与渲染后端方向见 §12）；部分条目仍待验证，见 §14。

**本文定位**：只回答「实现这个图形化渲染框架要用哪些技术、这些技术怎么用」。不含 SDK 架构、模块划分、接口签名与交付形态。需求边界以 [requirements](requirements.md) 为准，本文不修改需求。

**证据口径**：本文所有「实测」结论都来自本机实跑。**依赖的具体版本以 lockfile 为准，本文不复述**——本文只说「选了什么、为什么、用在哪」，以及升级时必须守住什么。许可只记录依赖包声明的许可字符串，不做许可判定。

---

## 1. 结论速览

| 层 | 选型 | 许可字符串（仅记录） | 在框架里的角色 |
|---|---|---|---|
| 渲染宿主 | HyperFrames | Apache-2.0 | 本地 Chrome 页面捕获、按帧 seek、PNG 序列 / MP4 出片、AAC 混音、lint |
| 3D | three.js | MIT | 模型、材质、灯光、三维相机、后处理 |
| 2D 栅格绘制 | pixi.js | MIT | 精灵、粒子、Canvas 密集绘制、像素类效果 |
| 2D 滤镜 | pixi-filters | MIT | pixelate / ascii / dot / rgb-split / crt 等 |
| 2D 常规内容 | HTML / CSS / SVG | — | 文字排版、形状、遮罩、HUD、图表 |
| 动画时间 | GSAP | GSAP Standard 'no charge' license | 暂停时间线，由宿主按帧号驱动 |
| 音频出片 | 宿主 AAC 混音 | — | 只保证音轨存在 |
| 音频后处理 | ffmpeg | — | loudnorm + alimiter，并对最终编码复测 |
| 测量工具 | ffprobe / ffmpeg framemd5 | — | 规格核验、逐帧哈希、响度测量 |
| 运行时 | Node.js / npm | — | 工具链 |
| 浏览器 | 捕获浏览器 `chrome-headless-shell`（宿主自带） | — | 实际渲染进程；系统 Chrome 不参与 |

**宿主关系**：直接依赖 HyperFrames，**不 fork**。理由与触发条件见 3.7。

---

## 2. 选择判据

入选必须同时满足三条：

1. **3D 原子可用**：模型、材质、灯光、三维相机、后处理能在同一宿主里跑。
2. **能承载声明式组件与时间编排**：组件可注册、参数可声明、时间线可按帧 seek。
3. **固定渲染后端配置下可复现**：可复现条件的定义与判定见 [architecture](architecture.md) §5.4。选型层面的要求是「选中的技术栈必须能在该条件下稳定出片」；超出条件的比较只作对照，不参与合格判定。

被排除的候选与理由见第 11 节。

---

## 3. 渲染宿主：HyperFrames

### 3.1 它承担什么、不承担什么

**承担**：本地 Chrome 页面捕获、按帧 seek 驱动时间线、PNG 序列与 MP4 出片、AAC 混音、lint。

**不承担**（必须由框架侧自建）：画面是否正确的判定、响度与真峰值目标、组件契约与槽位校验、渲染前强阻断、确定性兜底、资产按需加载隔离。

### 3.2 页面必须满足的结构契约

| 要求 | 写法 | 违反后果（实测） |
|---|---|---|
| 组合根标记 | main 元素带 data-composition-id="root" | 缺失时**静默少帧且 exit 0** |
| 画布与时长 | data-width / data-height / data-fps / data-duration | 缺失则无法按声明渲染 |
| 有 GSAP 时间线 | window.__timelines = { root: tl }（按 composition id 键控的对象） | 用数组 [tl] 不被识别，走到慢路径（实测单次渲染 49.4 秒，用对象键控后 3.6 秒）；锁定版本不再出现 45 秒 readiness 等待 |
| 无时间线 | 宿主标记 data-no-timeline | 缺失时宿主行为不可控（旧版本会等 45 秒超时，锁定版本不再卡住但会静默产错帧） |
| 媒体元素 | 必须有 id | 缺 id 时 lint 判为媒体静音 |
| 项目根 | 必须有 index.html | 缺失时报 No composition found，且 favicon.ico 返回 404（非阻断） |

这些结构必须由框架侧统一生成，不能暴露给调用者或组件作者手写。

### 3.3 GSAP 的引入方式（三种都实测过）

| 方式 | lint | --strict | 备注 |
|---|---|---|---|
| ES module import（importmap 指向 node_modules/gsap/index.js） | 报 missing_gsap_script（1 error） | 会被拦 | 不加 --strict 时仍能渲染且时间线正常 |
| 经典 script 标签 + 非 HTTPS 绝对 URL | 0 error | 通过 | 编译器警告 Failed to download CDN script（只允许 HTTPS） |
| **经典 script 标签 + 项目内相对路径（./vendor/gsap.min.js）** | **0 error 0 warning** | **exit 0** | 无警告；页面从宿主服务器加载该文件 |

**采用第三种。** 实测该方式下 lint 干净、--strict 通过、6 帧正常出片。

### 3.4 渲染命令必须固定的开关

~~~bash
DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome \
  npx hyperframes render --composition <name>.html \
  --format png-sequence --output <dir> --fps 24 --resolution 1080p \
  --workers 1 --experimental-fast-capture=false --no-browser-gpu \
  --strict --no-best-effort --no-wait
~~~

| 开关 | 为什么固定 |
|---|---|
| --format png-sequence | 无损图像基准；MP4 有损，不能做逐位比对基线 |
| --workers 1 | 确定性基准用单 worker；多 worker 只用于成本对照 |
| --experimental-fast-capture=false | 固定走截图捕获，避免捕获路径随环境切换 |
| --no-browser-gpu / --browser-gpu | 显式指定光栅后端；软件与 GPU 结果实测不一致。软件侧还要给 Chrome 启动参数 `--enable-unsafe-swiftshader`，见本节表格后的说明 |
| --strict | lint error 阻断渲染（实测真实 lint error → exit 1 拒绝渲染） |
| --no-best-effort | 未就绪媒体直接失败，不用 warning 换出片 |
| --no-wait | 不排队 |
| --start / --end | 按秒 seek；帧边界取 k / fps，用于独立 seek 验证 |

**软件光栅不能靠自动回退。** Chromium 已声明「自动回退到 SwiftShader 的 WebGL」正在弃用，WebGL context 创建将改为失败而不是回退（[docs/gpu/swiftshader.md](https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md)）。所以渲染进程的 Chrome 启动参数必须写死，二选一：

- `--enable-unsafe-swiftshader`（opt-in 使用 SwiftShader 的 WebGL 回退，同时去掉控制台警告）；
- `--use-gl=angle --use-angle=swiftshader`（把 SwiftShader 当 OpenGL ES 驱动，SwANGLE）；WebGL 回退场景官方写法是 `--use-angle=swiftshader-webgl`。

捕获浏览器的版本（宿主自带的 `chrome-headless-shell`；系统 Chrome 不是口径）要和这些开关一起锁进可复现口径——「同光栅后端」包含「同浏览器版本 + 同启动参数」。宿主是否透传浏览器的启动参数必须按锁定版本的发行包核对（结论：参数由宿主按 `browserGpuMode` 自行注入，没有透传入口），不要假定它会沿用系统默认开关。

### 3.5 已知失败模式（框架侧必须兜住）

- **exit 0 不代表内容正确**：实测出现过后 120 帧全黑仍 exit 0。
- **lint error 默认不阻断**：五个构建全部打印 Lint: 1 error(s) 并继续渲染。
- **best-effort 默认开启**：会用 warning 换取出片。
- **静默少帧**：缺组合根标记时少帧且不报错。
- **404（已定位，不是未决项）**：页面内资源日志确认是宿主服务器请求自己的 /favicon.ico，不是项目资产；补 index.html 后 404 计数为 0。

### 3.6 成本（实测）

| 场景 | 耗时 | 峰值 RSS |
|---|---|---|
| 2D 样片 240 帧，单 worker，截图模式 | 30.2–30.4 s | 渲染子进程约 298 MB；MP4 路径约 869 MB |
| 3D 240 帧，软件光栅 | 1:42.1 与 2:07.10 | 约 270 MB |
| 3D 240 帧，GPU | 35.4 s | 约 255 MB |
| 3D 软件光栅单帧 seek | 6.33 s | — |
| PNG 序列 1 worker / 4 worker / 独立进程 1 worker | 82.40 s / 9.42 s / 124.20 s | 218,832 KB / 221,220 KB / 221,520 KB |
| MP4 + 音频 | 13.7 s | 未采样 |

上表耗时来自不同测试页与不同轮次：2D 样片是单轮 30.2–30.4 秒；82.40 秒与 124.20 秒是同一 PNG 序列用例的 1 worker 与独立进程两轮；3D 是另一套页面（软件光栅两轮、GPU 一轮）。这些数字只能当数量级参考，不能当成本模型，也不能读成同一用例的波动幅度。

### 3.7 fork 与否

**结论：直接依赖，不 fork。** 目前没有任何一个已验证的缺口需要改它的内部实现；已知缺口全部能在外挂层补上（渲染前静态检查、出片后帧数断言、恒定带 --strict、ffmpeg 后处理、独立校验器、请求白名单校验）。

只有满足下列任一条才动内核，且届时采用薄补丁（patch-package）而不是整仓 fork：

1. 需要改捕获或时间线内核行为，且无法用页面侧规避。
2. 上游对某个已确认的静默失败长期不修，而它在本框架关键路径上。
3. 需要渲染进程级的强制隔离（禁外部网络、资源白名单），且页面侧拦截被证明可绕过。

---

## 4. 3D：three.js

### 4.1 引入方式

用 importmap 指向本地 node_modules，不走 CDN：

~~~html
<script type="importmap">{"imports":{
  "three":"./node_modules/three/build/three.module.js",
  "three/addons/":"./node_modules/three/examples/jsm/"
}}</script>
~~~

GLTFLoader 来自 three/addons/loaders/GLTFLoader.js。

### 4.2 渲染器与每帧契约

- new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true })，再 setSize(1920, 1080)。
- **每帧必须由 film-time（帧号 / fps）显式更新场景，并显式调用 renderer.render()**。
- 不得依赖 requestAnimationFrame、墙钟时间或 ticker 累加次数。
- 场景状态必须是帧号的纯函数；随机必须显式 seed。
- 资源就绪用 window.__ready = Promise 告知宿主。

### 4.3 已实测可用的原子

| 原子 | 结论 | 证据 |
|---|---|---|
| 材质 | 实测通过 | MeshStandardMaterial（metalness / roughness）正常渲染 |
| 灯光与阴影 | 实测通过 | DirectionalLight + HemisphereLight，castShadow / receiveShadow 可见落影 |
| 后处理 | 实测通过 | EffectComposer + RenderPass + UnrealBloomPass |
| 三维相机 | 部分 | 横纵移动、lookAt、滚转已渲染；**推拉未测** |
| 模型（glTF） | 最小链路实测通过 | GLTFLoader 加载真实 .gltf + 外部 .bin 成功并正确渲染；**贴图、骨骼、动画、KTX2、Draco 未测** |

注意：PCFSoftShadowMap 在锁定的 three 版本已弃用，会自动回退到 PCFShadowMap 并打印警告，不影响出片。

### 4.4 必须知道的限制

- **软件光栅与 GPU 同帧不一致**：frame 200 有 161,330 差异像素、239,729 通道字节、最大通道差 255，240/240 帧全部有差异。因此可复现承诺必须限定渲染后端配置。
- **3D 必须在浏览器宿主里跑**：本机 Node 侧 WebGL 不可用——headless-gl 没有当前 Node 大版本的预编译包；装上后只有 WebGL 1.0；three 直接报 gl.texImage3D is not a function。
- 软件光栅下日志会出现 GPU stall due to ReadPixels 警告，不影响出片。

---

### 4.5 渲染后端：保持 WebGL，不引入 WebGPU（定）

结论：3D 继续用 WebGLRenderer + 软件光栅（SwiftShader），**不引入 WebGPU**。理由：

1. WebGPU 的像素同样由显卡与驱动决定，可复现性并不比 WebGL 好；换后端不解决可复现，只是换一层不可控实现。
2. WebGPU 没有自动软件回退；Windows 上的回退适配器本身就是 SwiftShader，等于绕回同一条 CPU 路径，还多一层适配。
3. WebGPU 本身在主流桌面平台默认开启（Windows / macOS / ChromeOS 自 Chromium 113、Android 自 121，Linux 只有部分显卡），不构成障碍；真正需要显式开关的是软件路径——Chromium 148 起 SwiftShader 只在命令行要求时才加载（CL 7636200 把 `vk_swiftshader.dll` 的预加载改成取决于命令行是否要求 SwiftShader），而 WebGPU 在没有可用硬件适配器时的回退适配器在 Windows 上就是 SwiftShader over Vulkan，所以要用软件回退就必须显式加 `--enable-unsafe-swiftshader`。无头环境里这又多一个必须锁定的开关。
4. 离线逐帧出片用不到它的性能与计算着色器优势：渲染不被墙钟约束，瓶颈在截图与编码，不在 GPU 吞吐。

补充：three.js 的 WebGPURenderer 在 WebGPU 不可用时退回 WebGL2 后端（[WebGPURenderer.js](https://github.com/mrdoob/three.js/blob/dev/src/renderers/webgpu/WebGPURenderer.js)），所以将来真要加 WebGPU，是替换 renderer 入口而不是改架构，现在不做不构成技术债。

### 4.6 CPU 渲染只落实两处

- **浏览器内软件光栅**：就是现在在用的 SwiftShader。启动参数必须显式写死（3.4、3.5），Chrome 版本一并锁进可复现口径——它决定像素，不锁就没有可复现承诺。
- **Node 侧 Skia**：作为 2D 与游戏精灵类的确定性备选底座。本仓实测 240 帧 0 差异，但没有 3D；适合纯 2D 出片，也适合当「无 3D 降级档」的备选。
- **不采用纯 WebAssembly 的 CPU 3D 光栅**：没有成熟引擎，自己写等于重做一遍 three 的渲染管线。

### 4.7 布尔运算：three-bvh-csg（含备选）

- **选择**：`three-bvh-csg`（基于 `three-mesh-bvh` 的 BVH 布尔），用于模型描述的并/交/差。理由：three 生态里成熟、以 BufferGeometry 为输入、与既有单包 three 同一实例可共用；不引入第二套几何内核。
- **不允许自带 three**：两个包在源码里 `import ... from 'three'`，打包时必须别名到全局那一份（`packages/engine/scene3d/src/three-global-shim.ts`），否则 vendor 里会出现第二份 three，`instanceof` 与材质混用直接失效。
- **输入前提与回退**：布尔要求输入是闭合网格。非闭合输入（开放面）在送进布尔库之前按「边界边」判出来并降级为组合体；布尔库自身抛错也降级。**降级不是失败**：结果里记录 `degraded[{node,reason}]`，由作者决定是否修模型（设计 §4.4）。
- **已知边界**：布尔输出是带 T 型接缝的非索引三角汤，闭合性预检对输出不成立，因此「布尔结果再当操作数」（嵌套布尔）目前会降级。要支持它需要先把输出重新三角化成流形；不在 v1 范围。
- **备选**：自写 CSG 不做（等于重做一遍几何内核）；离线用 Blender 做布尔再导出 .glb 可行，但那把「模型描述」变成「外部资产」，与本能力的目标相反。
- **版本**：精确锁定，唯一来源是 lockfile；升级时重跑几何摘要自测（同文档两次构造一致）与出片回归。

### 4.8 three 作为 3D 执行路径（验证分支实测）

**状态**：验证分支 `feat/demo-3d-authoring`（提交 `b45324c`）在锁定的 headless Chrome + SwiftShader 上跑通 three 的 `WebGLRenderer`，与自写软件光栅并列成第二条执行路径；`solid/mesh` 与装配契约没有改，只加渲染目录下的文件族。**main 未包含。**

| 项 | WebGL（three） | 自写软件光栅 |
|---|---|---|
| 首帧墙钟（含初始化） | 500 ms（render 68.8 / readback 281.4） | 3166 ms |
| 复用会话再渲一帧 | 384 ms；另一轮 8 帧的会话读数是 0.31–0.48 s/帧 | 同一轮 8 帧读数 2.0–2.7 s/帧 |
| 同机重复 | 同会话重复帧与第二次独立会话，RGBA 与 PNG 的 sha256 全等 | — |
| 外部图像读取 | bundle 内无纹理/网络加载调用；strace 全进程树图像打开 0 次 | — |
| 几何量 | 唯一三角形 7700 / three 提交 16360（含阴影 pass 与双面）/ 51 draw call | 同一份场景（7700 三角形） |

**与软件版的画面差异还没有收口**：同一脚本两次运行的读数不同——会话报告 PSNR **13.03 dB**、亮度相关 0.656；`out/demo/store-3d-three/report.json` 记录 PSNR **13.65 dB**、亮度相关 0.71、MAE 34.0、RMSE 53.0、Δ>16 的像素占 55.1%。两次的差异来源没有定位（曝光解算、帧数、运行轮次都可能），所以**不能把 13.03 当稳定值引用**，只能说「两条路径的画面差异在 PSNR 13–14 dB 量级」。差异集中在未移植的程序化纹理、招牌文字、反射与玻璃。

**边界**：这条比较属 [architecture](architecture.md) §5.6 的 C3 对照，不参与可复现承诺——软件光栅与 WebGL 本来就不要求一致。three 路径的优化点在读回（281 ms 占单帧一半以上），不在绘制。§4.5「不引入 WebGPU」不变。

## 5. 2D 栅格绘制层：pixi.js + pixi-filters

### 5.1 模态分工

- **pixi.js**：精灵、粒子、Canvas 密集绘制、像素类效果。
- **HTML / CSS / SVG**：文字排版、形状、遮罩、HUD、图表。
- **three.js**：3D。

三者共用同一个帧号 / film-time 契约，不得各自按墙钟推进。

### 5.2 引入方式

- pixi.js → node_modules/pixi.js/dist/pixi.min.mjs
- pixi-filters → node_modules/pixi-filters/lib/index.mjs；**也可以按子路径只引单个滤镜**（包的 exports 提供 ./pixelate、./ascii、./dot、./rgb-split、./crt 等），这对按需加载有利。
- 包名是 pixi-filters；@pixi/filters 不存在（npm 404）。

### 5.3 确定性用法

~~~js
const app = new PIXI.Application();
await app.init({ canvas, width: 1920, height: 1080, backgroundAlpha: 0, antialias: false, autoStart: false });
app.ticker.stop();          // 必须停掉自动推进
app.stage.filters = [new PixelateFilter(2)];
app.render();               // 每帧手动渲染
~~~

- 不得使用依赖「真实经过帧数」的累加状态。
- 与 three 叠加时，pixi 的 canvas 叠在 three canvas 之上并设 pointer-events: none。

**实测**：ticker.stop() + 手动 render 两轮 24 帧 0 差异；独立 seek 第 13 帧 0 差异。

### 5.4 滤镜实测（变化像素数，素材为有细节的非纯色图）

| 滤镜 | 变化像素数 |
|---|---|
| pixelate | 17,176 |
| ascii | 16,477 |
| dot | 16,200 |
| rgb-split | 27,680 |
| crt | 16,112 |

### 5.5 落地状态（原「未测」，2026-12-10 按代码与测试刷新）

**栅格原子已成组件**：半调 `halftone`、抖动 `dither`、像素化 `pixelate`、通道错位 `rgbSplit`、CRT `crt`、颗粒与扫描 `grain-scan` 六枚落在 `components/atoms/`，外观参数一律来自 `raster.*` 主题令牌。证据：`tests/gates/phaseP4-contract.test.ts` 的 `CT-RASTER-01..04`（2 主题 × 2 题材真渲染不阻断、两次渲染逐帧 sha256 全等、DOM 文字不被 pixi 覆盖、入库报告）与 `tests/unit/compiler/pixi-adapter.test.ts`、`pixi-wiring.test.ts` 的 `UT-PIXI-01..09`。

**色板映射与色阶阈值不是独立原子**：它们在同一批原子上作参数存在（`raster.palette.ink`、`raster.palette.paper`、`raster.threshold`，六枚原子都在读），因此既没有独立符号，也不单独计入组件数——不是「没测」，是「不作为独立能力」。


**游戏类已成原语**：`packages/engine/game/src/{sprite,tilemap,particles,sim,collide,input}.ts` 给出精灵帧、瓦片取值、粒子、确定性逐步推进、AABB/扫掠、输入重放六个纯函数，证据 `tests/unit/game/primitives.test.ts` 的 `UT-GAME-01..06`（同帧号同输出、乱序重放一致、不携带跨调用状态）。3D 侧的运动学在挂载期一次烘焙（`packages/engine/scene3d/src/game-doc.ts` 的 `bakeGame`），**没有引入物理引擎**，这是显式降级而非判据放宽，理由见 [development](development.md) §5.2 的 E27。

仍然成立的那条限制：pixi 滤镜不作用于 DOM 文本，文字必须由 DOM 画（[design-3d-and-game](design-3d-and-game.md) §8.4）。

### 5.6 离屏栅格化与 PNG 编码：成熟库替换（验证分支实测）

**状态**：验证分支 `feat/demo-authoring-toolchain` 的提交 `8ddd0a5`（「扫描线 / 覆盖率 / 抖动矩阵 / PNG 编码换成成熟库」）。**main 未包含**；这一节记的是「若把作者声明链路并入，栅格底座用哪三个库、各自取到哪一层」。

| 原来 | 换成 | 取的接口 | 没取的部分与理由 |
|---|---|---|---|
| 自写「交点排序 + 精确 x 重叠」扫描线算格覆盖率 | `@thi.ng/rasterize` 的 `fillPoly` | 在格子包围盒放大的 s×s 采样网格上填充，再按格数成覆盖率；对外接口与 0.5 阈值语义不变 | `fillPoly` 是二进制填充、没有覆盖值，抗锯齿仍靠 s×s 超采样；水平方向从「精确重叠」变成「s 等分点采样」，这是 0.667% 像素差的来源 |
| 手抄 Bayer 2/4/8 表 | `@thi.ng/pixel-dither` 的 `defBayer` | **只取矩阵生成**这一层 | 库的 `orderedDither` 是逐通道分层量化（不接受调色板、没有 strength），与本模块「偏移后贴回最近调色板色」的契约不同，不取 |
| 自写分块 / CRC / deflate 的 PNG 编码 | `pngjs` 的 `sync.write` | `filter=0`、`strategy=0`、`level=9` | 删除只服务自写编码的 `rasterize/crc32.ts` |

**实测（pixel-girl，cell=2，512×640 网格）**：girl 33954 B → 33694 B、poster 44241 B → 44149 B；像素差异 8748/1310720 = **0.667%**（poster 8720 = 0.665%），全部落在部件色界，alpha 零变化；重复渲染逐字节一致；`Math.random` / `crypto` 调用计数 0；Bayer 矩阵与旧硬编码表的 0..n²−1 排列逐项相同，所以换库后抖动结果不变。

**遗留项（并入前必须处理）**：

1. 两个包（`packages/engine/authoring` 与 `packages/engine/raster`，在 main 上都不存在）**没有单测**：`tests/unit/` 下没有 `authoring` 或 `raster` 目录，这两处替换只有 demo 脚本的判据，没有 `UT-`/`CT-` 用例。换库的正确性目前靠「像素差 0.667% + 重复渲染一致」这一组观测，不足以进 CI。
2. `rasterize/scanline.ts` 在改动后**没有调用方**（grep 只命中 `build-3d-assets.mjs` 注释里的 HDR 术语），是残留文件；并入时删除，或写明保留理由。
3. **覆盖率的内存峰值未测**：实现每算一个部件就分配一张「格包围盒 × subsamples²」的 `Uint8` 采样网格，峰值与 `subsamples²` 成正比；大画布 + 高 subsamples 的峰值没有读数。
4. **网点屏的 `angle` 接受任意角度**，没有按印刷惯例做台阶校验或查表；是否需要台阶属于产品裁决，当前既没实现也没判据（不要把它写成「已支持 15° 台阶」）。
5. **选型边界**：这两个库只用于**离屏作者声明链路**，不是 pixi 滤镜层的替代——pixi 仍是运行期栅格绘制层（§5.1）。

---

## 6. 2D 常规内容：HTML / CSS / SVG

宿主原生支持，不需要额外依赖。

**实测**：2D HTML/CSS 样片 240 帧顺序复渲 0 差异；乱序渲染第 200 帧 0 差异；DOM、three 画布、Pixi 图形可同帧共存（截图可见三者同时在场）。

**撤回说明**：早期一次测试曾测到「DOM 文字微变字号不一致」，后续三轮（含/无 rAF 等待 × 3 次重复 × 4 模式）全部 0 差异，首次结果无法复现，**不作为证据**。

---

## 7. 动画时间：GSAP

- 时间线必须 paused: true，由宿主按帧 seek 驱动。
- 注册方式：window.__timelines = { <composition-id>: tl }。
- 在 onUpdate 里按 clock.t 调用统一的 drawAt(t)，不要在其他地方推进时间。
- 时间区间与切点必须映射到整数帧，不用浮点累加。
- 引入方式见 3.3，采用项目内相对路径的经典 script 标签。
- 许可字符串为 GSAP Standard 'no charge' license（不是 MIT / Apache）。本框架的全部依赖（含 GSAP）只作为用户本机的工具使用、**不对外分发**，因此不需要核许可条款，也不做许可合规判定；若将来改变分发形态（对外发布产物或把框架本体发出去），这一条要重新评估。

---

## 8. 音频

### 8.1 链路

宿主混出 AAC → ffmpeg 后处理 → **对最终编码文件解码复测**。

实测出片规格（ffprobe）：AAC、48000 Hz、stereo、10.0 s。

### 8.2 底座不做响度控制（实测不通过）

页面设 data-volume=0.8、素材为 10 秒非静音 1 kHz 音，输出实测 -21.95 LUFS / -21.89 dBTP。**底座的音量属性不能当作响度控制。**

### 8.3 后处理与复测命令

~~~bash
ffmpeg -i input.mp4 -vn -af 'loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.841395' \
  -ar 48000 -c:a aac -b:a 192k normalized.m4a

ffmpeg -i normalized.m4a -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null -
~~~

实测复测结果：-15.99 LUFS / -15.81 dBTP。-16 LUFS 与 -1.5 dBTP 只是实验阈值，**正式阈值尚未确定**。

### 8.4 硬规则

- 响度与真峰值必须由框架侧 ffmpeg 后处理保证，不指望底座。
- 必须对最终 mux 后的文件解码复测；不能把 loudnorm 的 input / output 估计值当结果。
- 静音素材不能作为「控制有效」的证据。
- 响度目标与峰值上限是两个独立约束。

### 8.5 音频原子的落地状态（原「未测」，2026-12-10 刷新）

cue、节拍对齐、多轨混音、音量与淡入淡出都已落地，形态是**原语**而不是组件：`audio.cue-frame`（秒 → 整数帧）、`audio.beat-grid`（bpm/fps → 帧对齐节拍网格）、`audio.mix-level`（多轨求和）、`audio.envelope`（增益 + 淡入淡出 → 某帧电平）。证据：`tests/unit/compiler/primitives.test.ts` 的 `UT-PRIM-01..07` 与 `tests/unit/postprocess/mix.test.ts` 的 `UT-MIX-01..03`；为什么判给原语而不发 manifest，见 [development](development.md) §3.5 与 §5.2 的 E29。ffmpeg 侧的落值在 `packages/engine/postprocess/src/mix.ts`，只在多轨（轨道数 > 1）时启用。

仍然未验证的只有一件：**成片响度的正式阈值**（第 8.3 节的 -16 LUFS 与 -1.5 dBTP 是实验值，正式值仍待裁决）。

---

## 9. 测量与校验用到的工具

### 9.1 规格核验

~~~bash
ffprobe -v error \
  -show_entries stream=codec_name,profile,pix_fmt,color_space,color_transfer,color_primaries,sample_rate,channels \
  -show_entries format=duration -of json sample.mp4
~~~

### 9.2 逐帧一致性

- 用 ffmpeg framemd5 流式计算哈希，或逐帧哈希只保留一帧基线。
- **不要把整段 RGBA 缓存进内存**（同机曾因此峰值 6.72 GB）。

### 9.3 比较口径

- PNG 无损：要求逐位一致。
- MP4 有损：PNG 与 MP4 解码后 0/240 哈希相同属正常，不能据此判定视觉不合格；容差像素差未测。
- 复渲一致性实测：1 worker 与 4 worker 逐帧 SHA-256 序列一致；独立进程一致。注意这是观察值，可复现承诺只按 1 worker 口径成立（口径见 [architecture](architecture.md) §5.4）。

### 9.4 请求级取证（按需加载、404 定位）

- **本地静态服务器访问日志**（权威来源）。
- 页面内 fetch / XHR 补丁 + PerformanceObserver，记录后 POST 回服务器（第二来源；PerformanceObserver 的资源数组在回传时刻可能滞后，判定以服务器日志为准）。

**实测**：只引用一个 3D 组件时，另一组件的模块文件与整条资产链（.gltf + .bin）请求数为 0；两种注入违规（整份资产清单预加载、barrel 汇总 import）都被检出。

---

## 10. 运行时与工具链注意事项

- Node / npm 取 lockfile 锁定的版本。**较新的 npm 默认拦截 install 脚本**，需要 npm install-scripts approve <pkg> 单独批准，否则会出现 Cannot find module '../../dist/webgl.node' 之类报错。
- 装包前先 npm view <name> version 核验包名（@pixi/filters 是 404，正确是 pixi-filters）。
- 无头 Chrome 需要 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null。
- 每个 worker 起一个独立 Chrome（约 256 MB）；内存紧张时用 --low-memory-mode。
- 临时目录可能容量有限（本机的临时目录是内存支撑的），大产物要按可用空间规划；这项由磁盘预算门禁守着。

---

## 11. 被排除的候选与理由

| 候选 | 排除理由 |
|---|---|
| Node Skia（@napi-rs/canvas / skia-canvas） | 不作主底座：**无 3D**，补 3D 只有自写软件光栅、Node WebGL（本机不可用）、浏览器（变双栈）三条路，都不成立。改作 **2D 与游戏精灵类的确定性备选底座**：本仓实测 240 帧 0 差异，但没有 3D。见 4.6 |
| Godot | 官方有离线出片，[Creating movies 整章](https://docs.godotengine.org/en/stable/tutorials/animation/creating_movies.html) + CLI 的 [`--write-movie`](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html)；`--headless` 的定义就是 `--display-driver headless --audio-driver Dummy`，不是「不出图」，官方还写明同一动画在更快硬件上只是渲得更快、视觉输出不变。**排除理由不是可复现**，而是：没有声明式组件层、排版与数据可视化弱、要自建整条 SDK 且换 GDScript |
| ThorVG | 局部重绘依赖渲染历史；无 3D |
| Babylon.js | 官方 [serverSide 页](https://doc.babylonjs.com/setup/support/serverSide) 确实写 NullEngine 不渲染，但当前路线里 three 也是在浏览器里渲的，这条理由不对称；实际结论是**与 three 等价、没有差异化收益**（同宿主、同光栅后端、同类 API 面） |
| Bevy | 官方仓库有 [examples/app/headless_renderer.rs](https://github.com/bevyengine/bevy/blob/main/examples/app/headless_renderer.rs)，无窗口也能出图，「headless 出不了图」不成立；排除理由是 Rust、无排版无 DOM、组件库与原子层全部从零，迁移代价最大 |
| EffectCraft | 已不是 alpha：[storytold/effectcraft](https://github.com/storytold/effectcraft) 为 MIT / Apache-2.0 双许可、仍在活跃提交，本机无 cargo 也不影响评估结论。排除理由是**它是 AE 式合成器（图层、关键帧、合成）而不是组件 SDK**，声明式组件与槽位层仍要从零建；**标为值得实测的候选**：headless 出图链路与逐帧确定性未验，可用来对照本框架的合成与效果层 |
| Remotion | 真实条款：个人与 3 人以内公司免费，超出需 Company License；批量自动出片这个用法落到 [Remotion for Automators](https://www.remotion.dev/pricing) 档（$0.01 每次渲染、下限 $100 每月）。它有官方 [@remotion/three](https://www.remotion.dev/docs/three)，3D 能力不缺，所以排除只能靠许可与本机可控性，不是能力 |
| p5.js | LGPL |
| Manim | 领域过窄 |
| onetake | 是 Agent Skill，不是渲染器 |
| raea | FSL 许可 |
| MotionHarness | 不允许 fork |

**保留意见**：OpenFilm 未实测，可作为后续出片层的替换候选；EffectCraft 同理（见上表），且优先级更高——有源码、双许可、活跃维护，缺的只是一次 headless 出图与确定性实测。

---

## 12. 与需求文档的差异与裁决

四项已裁决，本节改为记录结论：

1. **需求 §1.2「fork 后封装」→ 已裁决改为「封装，直接依赖、不改其源码」**，与本文「不 fork」一致。需求 §1.2 已按此改写。
2. 需求 9.1「技术底座」：已定为 HyperFrames（不 fork）。
3. 需求 9.2「v1 范围」：**已裁决——3D 与游戏类都进 v1**。注意这是范围决定，不等于能力已验收：3D 仍有未测项（第 14 节），游戏类原子全部未测，按 Phase D 补齐后再按组件粒度声明支持范围。
4. 许可：**已裁决——全部依赖只作本机工具、不对外分发，不核条款**；GSAP 不是 MIT / Apache 仅作记录。需求 6 里「组件自带资产要声明来源与许可」是另一件事（资产来源，不是依赖许可条款），仍然有效。

---

## 13. 版本锁定与升级门禁

- **精确锁定版本**（唯一来源是 lockfile）。宿主仍是 0.x，CLI 开关可能在小版本间变化（已遇到 --experimental-fast-capture 这类开关）。
- **浏览器版本同样锁定**，它是「同浏览器版本 + 同光栅后端」这个可复现条件的一部分（需求 7、[architecture](architecture.md) §5.4）。浏览器自动升级后继续出片等于换了后端，必须先跑回归再放行；SwiftShader 自动回退弃用让这一条更硬（见 3.4、3.5、4.5）。
- **升级不是 npm update，而是一次显式回归**：240 帧顺序复渲 + 独立 seek + 出片规格核验 + 校验器全套。
- **外部工具（Blender）与布尔库不在同一张锁里**：Blender 是外部工具（清单 + 管线自检），布尔库是 npm 依赖（lockfile）；改布尔库版本必须附「同一模型描述两次构造摘要一致」的自测证据。
- 宿主结构（组合根标记、媒体 id、时间线注册、no-timeline 标记）必须由框架侧统一生成。

---

## 14. 仍未验证清单

- 3D：相机推拉；贴图 / 骨骼 / 动画 / KTX2 / Draco；同一 WebGL context 累积与新 context 的隔离。
- 随机多点乱序序列（目前只测了单点 seek）。
- 跨机器、跨 Chrome 版本、跨驱动一致性（软件与 GPU 已实测不一致）。
- 校验器从真实渲染帧自动提取死帧 / 黑场 / 切点 / 色域（目前只吃受控 JSON）。
- 两类静默失败的端到端拦截复现（缺组合根标记少帧、缺 no-timeline 超时）。
- PNG 与 MP4 的容差像素差。
- 20–40 个组件规模、真实资产。
- HyperFrames 透传 Chrome 启动参数的入口（`--enable-unsafe-swiftshader` / `--use-angle=swiftshader` 能否从 CLI 传入）。
- EffectCraft 的 headless 出图链路与逐帧确定性（候选实测项，未排期）。
- 2D 作者声明链路（验证分支）：`@thi.ng/rasterize` / `pngjs` 替换后的单测与覆盖率内存峰值；`scanline.ts` 无调用方的残留；网点角度是否有台阶要求（§5.6 遗留项）。
- 3D 执行路径（验证分支）：three WebGL 与自写软件光栅的 PSNR 两次读数不一致（13.03 / 13.65 dB），差异来源未定位；同一差异能否在多帧上复现也未测（§4.8）。

---

## 附录 A：关键复现命令

HyperFrames 240 帧 PNG 序列（单 worker、截图模式、软件光栅）：

~~~bash
DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome \
  npx hyperframes render --format png-sequence --output <dir> \
  --fps 24 --resolution 1080p --workers 1 --experimental-fast-capture=false --no-browser-gpu
~~~

GPU 对照：把 --no-browser-gpu 换成 --browser-gpu。

独立 seek 第 200 帧（24 fps 下 200/24 = 8.3333 s）：

~~~bash
npx hyperframes render --format png-sequence --output <dir> --fps 24 --resolution 1080p \
  --workers 1 --start 8.2916666667 --end 8.3333333333 \
  --experimental-fast-capture=false --no-browser-gpu
~~~

lint 单个 composition：

~~~bash
npx hyperframes lint <path/to/composition.html> --verbose
~~~

包名核验与 install 脚本批准：

~~~bash
npm view <name> version
npm install-scripts approve <pkg>
~~~

---

## 附录 B：实测结论综述

实测覆盖六块：底座渲染与 PixiJS 选型、Node 侧 Skia 对照、3D 与绘制层的可 seek 性、组件契约可行性、出片音频与校验链、资产按需加载隔离。结论分散在各节，这里只留一句口径提醒：

实测产物（帧序列、日志）是运行期产物，不入库、不作为长期证据；需要长期保留的结论应写进本文对应的判据，而不是指向某个临时路径。
