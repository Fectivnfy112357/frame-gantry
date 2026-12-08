# 图形化渲染框架 + SDK 技术方案与落地链路

版本：v0.1（可行性实测后的建议方案）
状态：**v0.1 早期建议方案，已被取代**。需求边界以同目录 `REQUIREMENTS.md` 为准；架构与实现规格分别以 `ARCHITECTURE.md` v0.2 与 `DEVELOPMENT.md` v0.2 为准。本文保留两个用途：§12 的 Phase A–D 命名来源，以及选型阶段的可行性证据；**不再新增内容，冲突时以 v0.2 两份为准**。

## 1. 摘要与结论

建议采用 HyperFrames 0.10.17 作为本地浏览器渲染宿主，以 HTML/CSS/SVG 承载常规 2D、文字与 UI；Three.js + WebGL 承载 3D；PixiJS 承载偏游戏化的 2D Canvas 原子能力。SDK 负责声明式组件、主题、时间编排、参数/资源检查、确定性约束和质量验证。渲染后端保持 WebGL（SwiftShader 软件光栅），**不引入 WebGPU**；CPU 侧只落实浏览器内 SwiftShader 与 Node 侧 Skia（仅 2D 与游戏精灵类的备选，无 3D）。v1 范围包含 3D 与游戏类。音频由 HyperFrames 混入 AAC，再以 FFmpeg 做响度/峰值处理并对最终编码复测。

结论为**有条件可行**：本地渲染、AAC 音轨、FFmpeg 音频后处理、简单 Three.js 固定时间渲染均有实测；HyperFrames 自身不能替代内容验收器。组件注册/资产按需加载、完整 3D、真实视频校验器、强 preflight 尚未完成。

## 2. 技术栈与状态

| 层 | 建议选型 | 状态与职责 |
|---|---|---|
| SDK API / 编排 | TypeScript + Node.js | 建议。承载 Project、Theme、Timeline、Component schema 与 CLI/API；本轮未实现，不应视为既定公共 API。 |
| 渲染宿主 | HyperFrames 0.10.17 + 本地 Chrome | 已实测本地渲染 PNG 序列和 MP4。版本固定建议与实测对应。 |
| 2D 内容 | HTML、CSS、SVG、Canvas | 简单图形、文字、HUD、图层、转场；2D HTML 样片已有实测。 |
| 2D 重绘 | PixiJS（实验版本 8.23.0） | 候选：精灵、粒子、像素类效果。仅部分静态画布曾实测；动态逐帧 seek/滤镜完整性未验证。 |
| 3D | Three.js 0.187.0 + WebGLRenderer（不引入 WebGPU） | 单立方体 demo 已测 240 帧、seek、1/4 worker；不代表复杂模型/场景已验收。 |
| 动画时间 | GSAP paused timeline + 显式 film-time | timeline 必须暂停并按 composition id 注册到 window.__timelines；每帧状态由帧号/时间决定，不依赖墙钟或 rAF 次数。 |
| 音频 | HyperFrames 音轨混合 + FFmpeg loudnorm/limiter/AAC | AAC 出片和非静音测量实测；精确目标由后处理和最终解码测量保证。 |
| 质量校验 | 自建 Validator；ffprobe/FFmpeg + 流式帧处理 | Python/JSON 小原型测过注入；尚非可用于真实视频的生产校验器。 |
| 依赖与资源 | npm lockfile；组件 manifest 与资产 hash | 建议。按需加载与完整资产 preflight 尚未实现；**许可元数据已于 2026-12-08 退役**（资产不需要许可信息） |

版本号只应有一个来源：lockfile（package-lock.json）。本文与 TECH_STACK.md 引用它，不各写一份；上一版本文的 0.180.0 是首批 3D 测试的残留，后续实测都在 0.187.0 上，现统一按 0.187.0 记。

正式项目应锁定依赖及运行时（含 Chrome 版本，见第 11 节风险 3），升级时做完整回归。实验环境为 Node 26.8.1、npm 12.2.2、FFmpeg 8.0.1，以及 hyperframes 自带的捕获浏览器 `chrome-headless-shell` 158.0.8127.88（`/usr/bin/google-chrome` 是系统 Chrome 152，不参与出片）；这些是实验事实，不是最低运行要求。npm 12 安装脚本应遵循项目的显式批准策略。许可只记录依赖观察值，不在本方案作许可判定。

## 3. 架构与边界

调用者提交 Project、Theme、Timeline、组件实例、音频轨；SDK 先做 schema/slot 校验、解析组件及资产，再编译成宿主 HTML。Preflight 强检查通过后调用 HyperFrames，生成 PNG/MP4。音频后处理之后由独立 Validator 检查视频、音频、切点、组件声明和复渲指纹。最后产出视频、机器可读验证报告和 render fingerprint。

HyperFrames 负责页面捕获与编码，不负责“画面正确”的业务判断。组件 API 不应直接暴露一堆 HyperFrames 标记；由 compiler/adapter 统一生成 composition root、媒体 id、timeline registry 等宿主结构。Validator 必须读取 Project/RenderPlan 和组件声明，并把失败定位到组件 id 与帧区间。

### 3.1 模态分工

- DOM/CSS/SVG：文字排版、形状、HUD、平面设计、图层及简单转场。
- PixiJS：精灵、粒子、Canvas 密集绘制；禁止累加依赖真实经过帧数的 ticker 状态。
- Three.js：模型、材质、灯光、三维相机与 WebGL；每帧必须使用明确 film-time 更新并显式渲染。
- 不同模态共用同一个帧号/film-time 契约。相机、DOM、音频和 Canvas 不得各自按墙钟推进。

## 4. 项目模型与组件契约

建议项目数据至少有：项目 id、fps、画布尺寸、durationFrames、主题、时间线、组件实例、seed、音频轨和验收阈值。示意字段不是最终 API。

每个高级组件 manifest 应声明：

1. 名称、版本、粒度、输入 schema；slot 的必填、类型、数量/长度上限、值域和可执行错误说明。
2. 可覆盖主题 token；字体、配色、材质等不得悄悄硬编码。
3. 资产路径、hash 是否必需；只加载当前项目使用的组件资产（**来源/许可字符串已随 G26 退役，不再要求**）。
4. 时间行为及随机策略。随机必须显式 seed；运行时状态由 frame index 计算。
5. acceptance 声明：最长静止帧数、预期切点、色彩偏差上限及适用条件。
6. 失败定位信息：组件 id、帧区间、预期值、观测值。

声明是可自动检查的契约而非无条件保证；如果组件参数改变了声明的适用条件，应重新计算或拒绝渲染。

### 4.1 确定性时间

以整数 frame index 为调度基准，filmTime = frameIndex / fps。时间区间和切点明确映射到帧，不用浮点累加推进。所有组件状态由输入、seed、frame index 决定，不依赖上一次帧渲染顺序、当前时间、网络返回先后或未固定资源。

HyperFrames 约束：composition 根必须有 data-composition-id；无 timeline 的组合声明 data-no-timeline；GSAP timeline 必须暂停并以 composition id 为 key 注册至 window.__timelines。Compiler 应自动产生这些结构，不能把它们留给调用者记忆。此处根标记缺失可静默少帧、无时间线标记缺失会等待超时，是已知失败模式。

## 5. 端到端技术链

1. 接收 Project；校验 schema、必填槽、长度/数量/值域、主题 token、组件声明（**许可信息不再校验**，2026-12-08）。
2. 解析组件依赖与资产；按需加载资产、校验路径/hash，生成固定 seed 与 RenderPlan。
3. 编译 HTML/CSS/JS；统一时间轴、composition root、timeline registry 与媒体 id。
4. Preflight 检查根标识、timeline/no-timeline、lint errors、字体/图片/音频/模型就绪、网络资源、帧数/尺寸/时长；阻断错误必须在启动 Chrome 之前失败。
5. HyperFrames 用本机 Chrome 捕获 PNG 序列或输出 MP4。开发/测试阶段建议以无损 PNG 序列作为图像基准。
6. FFmpeg 处理音频；对编码后的音轨和最终 MP4 再解码测 LUFS、true peak 与流信息。
7. 独立 Validator 检查死帧、黑场、切点、主题色、音量/峰值、复渲及组件验收声明。
8. 仅验证通过后标记合格，交付视频、验证 JSON、依赖/资产清单与 render fingerprint；清理中间帧。

## 6. 音频落地

音频原子包含 cue、节拍对齐、混音、音量和淡入淡出。编排应记录 cue 到时间/采样位置的映射；音轨音量、淡入淡出曲线、声道、采样率和母带策略显式可复现。浏览器媒体可用于同步预览和宿主混音，但不应把浏览器播放状态当成目标 LUFS/true peak 的保证。

本机实测：10 秒非静音 1kHz 音频进入 MP4 后 ffprobe 报 AAC、48kHz、stereo。原始测量 -21.95 LUFS / -21.89 dBTP；FFmpeg loudnorm + limiter 后最终复测 -15.99 LUFS / -15.81 dBTP。演示命令：

    ffmpeg -i input.mp4 -vn -af 'loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.841395' -ar 48000 -c:a aac -b:a 192k normalized.m4a
    ffmpeg -i normalized.m4a -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null -

此例证明接法可用，不是产品母带预设。-16 LUFS/-1.5 dBTP 只是本次试验阈值；正式阈值需另行确定。最终应对 mux 后的 MP4 再测，静音素材不能用于证明控制有效。

## 7. 独立质量 Validator

输入：Project/RenderPlan、组件 manifest、最终 MP4/可选 PNG、render fingerprint、ffprobe/FFmpeg 结果。输出 PASS/FAIL、规则 id、观测值与阈值、时间/帧范围、组件归因和工具版本。

| 检查项 | 校验思路 | 关键边界 |
|---|---|---|
| 完整性 | ffprobe 检查时长、分辨率、fps、帧数、视频/音频流与 codec | CLI exit 0 不等于内容正确。 |
| 死帧 | 流式帧 hash/像素差，找连续静止区间 | 结合组件 maxStillFrames，避免把合法静态镜头误报。 |
| 黑场 | 每帧亮度阈值与连续时长 | 区分预期黑场转场与意外空画面。 |
| 镜头切点 | 由相邻帧差生成候选点，再和编排点/tolerance 比较 | 转场需声明检测规则；不应只依赖简单单帧差。 |
| 主题色 | 在声明区域/组件层测颜色空间偏差 | 必须定义颜色空间、距离公式、采样与容差。 |
| 音频 | 最终音轨测 LUFS、true peak、静音段和时长 | peak ceiling 与响度目标是两个约束。 |
| 复渲 | 无损 PNG 同指纹逐帧哈希/像素差，且仅限同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker；MP4 用明确容差 | 不对有损 MP4 文件本身做 SHA 来判视觉一致性；超出四个限定条件的比较只作对照，不参与合格判定。 |
| 组件归因 | 每帧记录活跃组件与时间区间 | 输出 componentId、frame range、声明值、观测值。 |

帧图像要流式处理，仅保留当前帧、必要参考帧与统计值，不把整段 RGBA 放内存。输出须包含参数/工具版本以便复现。

## 8. Preflight 强阻断策略

必须覆盖：

- composition root 缺失/重复 data-composition-id：阻断并指明生成来源。
- 有 GSAP timeline 却未按 composition id 注册，或无 timeline 却缺 data-no-timeline：阻断，不能等运行时 45 秒超时。
- HyperFrames lint error：SDK 无条件阻断；不能依赖 CLI 默认是否继续渲染。Warnings 分类为阻断/提示。
- 缺媒体、字体、图片、模型，跨项目引用不可控或未锁定外网请求：启动 Chrome 前报具体资源 id/path。
- schema、slot 限制、主题 token、duration/fps/分辨率或组件声明不合法：不开始渲染。

必须针对每条用坏页面端到端测试。现有实测仅证明缺 audio id 的 lint error 在 --strict 下 exit 1；其余 preflight 条目尚未通过坏合成端到端验证。

## 9. 测试与验收策略

- Schema 单测：必填、超长、数量溢出、类型和值域、主题 token 缺失。
- 组件契约测试：声明的静止时长、切点、主题偏差；跨主题/内容槽复用。
- 确定性集成：240 帧顺序复渲、随机 seek、独立进程、worker 1 vs 4；逐帧比较。
- Validator 注入：至少死帧、长黑场、错位切点、越界颜色、响度/峰值超标、复渲不一致；必须验证错误输出和组件归因。
- 音频集成：非静音样本、多轨、cue、淡入淡出、节拍对齐；在最终编码文件解码测量。
- 端到端：声明式 project → 编译页面 → HyperFrames → FFmpeg → Validator → 视频和报告。

比较口径需区分：PNG 无损精确差异；MP4 解码后按明确容差比较；seek 的目标帧号与全片帧索引对齐；单/多 worker、独立进程和跨机器 GPU 是不同维度，分别报告。需求 7 的可复现承诺只在「同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker」的无损 PNG 逐位比对上成立；多 worker、独立进程、换机、换 Chrome、换后端都是对照指标，不进入合格判定。

## 10. 已实测事实和未验证项

详尽报告见 /tmp/verify-output/REPORT.md。本机证据摘要：

- HyperFrames 0.10.17 本地渲染 PNG/MP4；2D HTML/CSS 样片可复渲，前序测试观察到 CLI 成功仍可能出黑帧。
- AAC：10s 48kHz stereo 非静音样片成功；FFmpeg 后处理复测 -15.99 LUFS/-15.81 dBTP。
- PNG 序列 worker 1/4 和独立进程复渲在试验页面逐帧 hash 一致。MP4 对 PNG 哈希不同，未据此推断视觉不合格。
- 3D：Three.js 0.187.0（更早一批在 0.180.0 上，后续实测均在 0.187.0，按 0.187.0 记）单 BoxGeometry/灯光旋转，240 帧、240 unique hashes；worker 1/4 逐帧相同 240/240；5 秒 seek 与全片 frame_000121.png 相同。无头 Chrome SwiftShader 有 GPU stall due to ReadPixels 警告。
- 校验器只有 Python/JSON 原型，4 类注入会报错；未实现真实视频帧自动取样与自动切点分析。
- lint strict 可阻断真实 lint error；缺 root 和缺 no-timeline 的真实坏合成 preflight 尚未重演。
- 404：已定位为宿主服务器自己请求的 /favicon.ico，不是项目资产；补 index.html 后 404 计数为 0，不再是未决项。

尚未验证：复杂 GLTF/骨骼动画/材质/阴影/后处理，跨机器或真实 GPU 一致性，动态 Pixi 任意 seek，游戏模拟，完整音频 atoms，生产级组件库/资产按需加载，真实输出自动质量检查和跨编码容差指标。

## 11. 风险与待裁决项

1. 范围已裁：3D 与游戏类都进 v1（需求 9.2）。剩余风险是覆盖度——单立方体 demo 与全部未测的游戏类原子不足以承诺能力完整，需按 Phase D 补齐真实模型/场景/模拟后再对外声明支持范围。
2. 死帧/黑场、切点 tolerance、色差算法、LUFS/TP 目标值尚未在需求中量化。
3. 不同 Chrome、字体、GPU、色彩管理、FFmpeg 版本会影响像素与编码。可复现承诺已收窄为同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker 的 PNG 无损逐位比对（需求 7）；环境与版本必须随结果一起记录。
4. 网络请求仍未纳入白名单。404 已定位为宿主自己的 /favicon.ico（补 index.html 后计数为 0），但渲染阶段仍需记录请求 URL 并拒绝未知外部资源。
5. **SwiftShader 弃用风险（高）**：Chromium 已声明「自动回退到 SwiftShader 的 WebGL」正在弃用，WebGL context 创建将改为失败而不是回退——[官方文档 docs/gpu/swiftshader.md](https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md) 原文："Allowing automatic fallback to WebGL backed by SwiftShader has been deprecated and WebGL context creation will soon fail instead of falling back to SwiftShader." 当前 3D 的可复现边界正好钉在这条路径上，Chrome 升级后 3D 可能直接创建 context 失败，而不是变慢。缓解：① 启动参数显式化（`--enable-unsafe-swiftshader`，或 `--use-gl=angle --use-angle=swiftshader`），不依赖自动回退；② Chrome 版本锁定进可复现口径，升级按显式回归处理；③ 准备「无 3D 也能出片」的降级档（DOM/CSS/SVG + PixiJS 仍可出片）。
6. TypeScript 公共 API、manifest schema、组件加载机制是实现建议，尚未做兼容性/API 评审。
7. 依赖与许可：依赖只作本机工具、不对外分发，不做许可条款核查；仍需锁定版本与更新窗口。**资产许可要求已退役**（与依赖许可无关，依赖这条保留）。

## 12. 推荐落地阶段

### Phase A：最小 SDK 闭环

定义 Project/Theme/Timeline/Component schema；写 compiler 和强 preflight；实现一个 DOM 组件和一个 Canvas 组件；建立 240 帧 PNG 集成测试。

验收：相同输入在同一机器、同一 Chrome 版本、同一光栅后端、单 worker 下逐帧相同；非法 slot、缺资源、缺标记在启动渲染前失败并定位组件。

### Phase B：音频与独立 Validator

对真实渲染成片抽帧；实现死帧/黑场、切点、色彩、LUFS/TP、复渲检查；每项建立故障注入；FFmpeg 对最终 mux MP4 处理和复测。

验收：所有注入错误均被发现且有帧/组件归因；合法基线通过；音频目标由正式决策提供。

### Phase C：组件库与主题

实现可覆盖主题 token、独立 manifest、按需加载与资产 hash；做跨内容槽、跨主题 contract test。

验收：新增内容不修改框架；未用组件资产不加载；组件声明被 Validator 读取。

### Phase D：3D/游戏能力验收

3D 与游戏类已定进 v1（需求 9.2）。本阶段增加真实模型、材质、灯光、相机、阴影、后处理和动态 Pixi 物件，以及游戏类原子（精灵与精灵表、瓦片地图、粒子、确定性模拟与输入重放、碰撞简版）；跨 seek、worker、目标硬件跑测试和资源成本测量。

验收：覆盖目标场景后按组件粒度声明支持范围，不以立方体 demo 替代；未覆盖的场景必须在声明里明确标为不支持。

## 附录：关键复现命令

HyperFrames PNG 标准命令形态：

    DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome npx hyperframes render --format png-sequence --output <dir> --fps 24 --resolution 1080p --workers 1 --experimental-fast-capture=false --no-browser-gpu

Three.js demo：

    npx hyperframes render --composition three.html --format png-sequence --output three-seq --fps 24 --resolution 1080p --workers 1 --experimental-fast-capture=false --no-browser-gpu --strict --no-best-effort
    npx hyperframes render --composition three.html --format png-sequence --output three-seek --fps 24 --resolution 1080p --workers 1 --start 5 --end 5.0416666667 --experimental-fast-capture=false --no-browser-gpu --strict --no-best-effort
