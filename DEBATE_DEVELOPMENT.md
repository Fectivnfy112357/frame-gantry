# 详细开发文档对抗式质询记录（DEVELOPMENT.md v0.1 → v0.2）

| 项 | 内容 |
|---|---|
| 质询对象 | `DEVELOPMENT.md` v0.1（2229 行，详细开发设计阶段） |
| 产出 | `DEVELOPMENT.md` v0.2（2497 行，按采纳项逐段回改）＋本记录 |
| 协议 | `my-paseo-debate`：主会话（执行评审的 task agent）与**一个** Paseo agent 一对一多轮 grilling；双方都提出并修订主张，每条批评要能被证据推翻才算数 |
| Paseo 会话 | agent `d52bc5dc-a88b-4164-a998-e2b780f155f5`，provider `hermes/minimax-cn:MiniMax-M4`，mode `dont_ask`，workspace `wks_be296e18e039d18c`（cwd 即项目目录） |
| debate-id | `rds-dev-2026-12-08`（每轮消息首行带轮次标记） |
| 上游依据 | `ARCHITECTURE.md` v0.2、`DEBATE_ARCHITECTURE.md`、`REQUIREMENTS.md`、`TECHNICAL_DESIGN.md`、`TECH_STACK.md`（冲突时以 ARCHITECTURE.md 为准） |
| 授权边界 | 只允许改 `DEVELOPMENT.md` 与新建本文件；四项已裁决决定、可复现四条件、保持 WebGL 不引入 WebGPU 不得改动；D1–D8 与 A1–A12 仍属待用户裁决，只能写建议与依据 |
| 证据分级 | 〔源码〕附文件:行；〔实测〕附命令与本机版本；〔规范〕标准原文；〔文档自证〕两处文档互证；〔推理〕无一手证据（仅在该标记处出现） |

## 1. 共同题面与硬约束

七类必须被正面挑战的对象：①29 道门禁的逐门卡（判据可执行性、输入等级标注、失败消息能否定位、用例是否覆盖阻断与放行两侧）；②§4.5 四类宿主静默失败的测试设计（构造能否真的复现、期望矩阵是否可信、有无漏掉的类型）；③§5 阶段计划的依赖顺序与进入/完成判据；④§2 契约类型与 §3 模块接口；⑤§8 的 12 条架构缺口修法；⑥§6 测试策略（真 Chrome / 真 HyperFrames 清单、mock 边界、回归基线口径）；⑦§7 八项未决项的建议默认是否安全。

硬约束编号（对方不得主张推翻）：

- **H1** 四项已裁决：底座 HyperFrames 直接依赖不 fork；依赖只作本机工具不对外分发、不核许可条款；v1 含 3D 与游戏类；保持 WebGL 不引入 WebGPU。
- **H2** 可复现口径 = 同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker 的无损 PNG 逐位比对。
- **H3** D1–D8 与 A1–A12 仍待用户裁决：文档只能给建议与依据，不得写成硬约束。
- **H4** 判据、失败模式与测试用例不得为了压体积删除。
- **H5** 本轮只改 `DEVELOPMENT.md` 并新建本记录。

## 2. 主会话先行立论（R0，在发出题面前写下）

**判断：v0.1 不能直接支撑 `/tdd`**，但缺口是「机械保证没落地」，不是「设计方向错」。它把「可执行」当成「写了一句子判据」，而下列三处断裂会让 `/tdd` 从第一天就撞墙。

- **M1 §2.5 自锁**：§2.5 自称「逐门禁输入全量表」，又规定「未标注 = S 类、禁止 pass」。实查缺 ≥10 类输入（`ProbeReport`、`argv`、`report`、`ctx.raw` 计数、`cutPointsDeclared`、`themeOverrides`、`statfs`、contract test、lockfile diff、候选探针、三个版本号、发布包清单）。按它自己的规则，G8/G19/G20/G23/G25/G27/G28/G29/G30/G31 永久 `needs-evidence` → 撞 G31(5) 交付死锁。
- **M2 单位断裂**：`--start/--end` 按**秒**（`TECH_STACK.md:94`、`:413` 的 `--start 8.2916666667`），而 §3.7 的 `buildHyperframesArgv` 收 `startFrame/endFrame` 且未定义换算。
- **M3 seek 不可达**：§4.3 G14 说「同一 browser 实例内 seek 重放」，但宿主无 `connect` 能力（架构 8.5：`browserURL`/`browserWSEndpoint`/`connect` 在 dist 零命中），且 `seekReplay` 被放在只依赖 `node:fs` 的 `capture.ts` 里。
- **M4 测试与判据互斥**：SIL-01 用「CSS 显隐动画」构造全黑，而 `DET-005` 禁止组件 CSS 动画 → A 段先拦，永远到不了 G18；SIL-02 要求 G6-a 与 G14「双拦」，但 G6 在 A 段阻断后不渲染，G14 没有观测对象，且没给 `--force` 第二路径（SIL-03 给了）。
- **M5 字体判据不足**：`document.fonts.ready` 在加载**失败**时也 resolve（CSS Font Loading §2.2），G8① 因此会放过字体回退。
- **M6 消息自相矛盾**：G6 的 block 样例缺 `remediation`（违反 §2.1 与 `UT-GATE-04`）；G26 样例 `current=false limit=false` 却判阻断——读起来「满足 limit 仍然失败」。
- **M7 尺寸契约缺口**：宿主 `--resolution` 只有预设（`dist/render-LVPNHU3C.js:986`：landscape/portrait/4k/1440p/square 及别名；无 720p、无 320×240），机制是改 `deviceScaleFactor` → 输出尺寸与合成尺寸解耦，而契约只有一个 `width/height`。`GR-G01-02`（320×240 端到端）因此不可执行。
- **M8 机械不一致**：§4.2 总表 28 行只写 `GT-` 而各卡有 `GR-`；`GT-GR-G31-01` 是双重前缀、全文不存在，却被当作 §5.7 完成判据与 §5.10 的 `/tdd` 起点；§5.8 的 G28 行多一列；`--register-baseline`/`--fixed-hostname`/`--candidate-version` 等在正文被引用但 §3.1 参数表没有。

最脆弱的三个假设：①「29 道门各自独立」——若两门共享同一 B 类来源，「主拦+兜底」就是叙事而非机制；②「G14 的 seek 幂等能证明 `drawAt` 无跨帧状态」——若 seek 只能起新进程，它测的是「初始化可重放」而非「同一实例内跨帧累积」；③「plan 期即知本次是否跑 G22」。

会改判的条件：上述任一条一手事实被反证（例如 `--no-best-effort` 在锁定版本不存在、`--disable-gpu-compositing` 在软件模式不注入），或对方给出「改法本身引入更坏后果」的可复现场景。
## 3. 第 1 轮（R1）：对方独立立论

题面要求它先独立立论，再交换。它读了 `DEVELOPMENT.md` 与 `ARCHITECTURE.md`，并按题面允许的方式读了本机 `hyperframes@0.10.17` 的 dist（`/tmp/base-lab-hyperframes/node_modules/hyperframes`、`~/.npm/_npx/*`）与 `hyperframes render --help`。

**它的一句话结论（原文）**：“这份文档的方向对、结构对，但它把『可执行』写成了『描述得足够详细』：29 道门里有相当一部分判据缺一个可观测输入或一条缺省裁决，`/tdd` 只能照着猜。”

**它的 20 条**（本记录按主题归并为 R1-01…R1-20；带引号的是原文片段）：

1. **R1-01 §2.5「全量表」不全**：`ProbeReport`、`argv`、`report`、`ctx.raw` 计数、`cutPointsDeclared`、`themeOverrides`、`statfs`、contract test、lockfile diff 等不在表内；按 §2.5 自己的降级规则，这些门永久 `needs-evidence`。它的原话：“把 §4.2/§4.3 每张卡的『输入』列抽成集合，与 §2.5 第一列做差集；我已经数出 ≥10 个。”
2. **R1-02 G12④ 不可执行**：“白名单外**新模式**默认阻断”要求宿主全部良性日志模式的封闭集，文档只给 2 条白名单 + 4 条禁止串。
3. **R1-03 G12 禁 `Failed to load` 与 favicon 豁免冲突**：§6.5 的 positive fixture 自己把 404 文案写成 `Failed to load`，而 G9 `GR-G09-02`、G24 `GR-G24-01` 明确豁免 favicon。
4. **R1-04 `--start/--end` 单位与 G14 seek 机制**：宿主按秒（help：“Render from this second of the film”，`dist/render-LVPNHU3C.js` 有 `endSeconds`）；且「同一 browser 实例内 seek」在宿主无 `connect` 能力时不可达；`seekReplay` 还被放进只依赖 `node:fs` 的 `capture.ts`。
5. **R1-05 G14 抽样集合窄于上游验收**：文档固定「首末+切点+随机 2」，架构 12.3 #1 的 P1 验收是「随机 20 个帧号各自独立 seek」。
6. **R1-06 阈值散落**：§2.6 只登记 5 项，§4.3 另用 `cutThreshold 0.15`、`lufsTolerance 1.0`、静音 `0.5s`、`readinessTimeoutMs 15000`、`stallGapMs 45000`、`pixelBudget`、`freeBytes×0.9`、`maxOutOfPalette 0.02` 等。
7. **R1-07 `ProbeReport` 无类型定义**：G8/G11b 的输入引用了它，§2.3 只定义了 `RenderPlan`/`BuildArtifact`/`OutputArtifact`/`FrameSet`/`RenderEnv`/`TimingObserved`。
8. **R1-08 `captureModeRequested` 无产出规则**：§2.4 只给了 `captureModeActual` 的产出方，而 G11b 用两者等值比较。
9. **R1-09 `DET-*` 在 29 张卡里没有裁决方**：架构 4.4 说“裁决在 G7”，但 §4.3 全表只有 `UT-RT-03` 命中 `DET-0`。
10. **R1-10 `ajv` 依赖状态自相矛盾**：§1.3 写 devDependency，§1.11 写进 `dependencies`。
11. **R1-11 动词计数**：§1.4 导出六个符号（含 `declareOnly`），又写「不新增第六个动词」。
12. **R1-12 `DrawContext` 缺原语入口**：§3.5 把大量能力归给 `registerAtom`，但 `ctx` 上没有 `primitives`/`ease`/`random`，组件无法调用。
13. **R1-13 `chromeFlagsBackend`/`hostDerivedFlags` 二分装不下宿主固定参数**：`buildChromeArgs` 无条件注入 `--force-color-profile=srgb`、`--font-render-hinting=none`、`--disable-lcd-text`、`--force-device-scale-factor=1` 等，`classifyFlags` 无桶可归（丢弃则静默失明，报错则每次 block）。
14. **R1-14 §8 的「本文口径」与 §4.3 实际判据不一致**：A4 登记了「未声明取默认、只在全部声明时取最小值」，G18① 仍写「取区间最小值」；A12 的三条修法在 G19 里一条都没有，且 `dissolveMaxFrames 24` 是未登记的新阈值。
15. **R1-15 §4.3 引入十余个 D 类阈值**（同 R1-06，按 §2.6 扩展）。
16. **R1-16 `moduleDigest` 一处硬裁决一处待确认**：§2.4 写“必须定死 / 在此裁决”，§7.2 写“待确认”。
17. **R1-17 `compareFingerprints` 返回值越界**：`'C1-BLOCKED-BY-DRIFT'` 不在 `CompareMode` 三值里，且语义与 C3 重复。
18. **R1-18 `seekReplay` 与宿主能力**（与 R1-04 合并处理，单列为它的“最致命三条”之一）。
19. **R1-19 `gate-selftest` 参数不足**：SIL-03 双路径需要 `--force`、行文提到 `--fake-clock`，但 §4.6 参数表都没有；且 `GT-`（定义为“必须失败”）被用于 `not-implemented`/`needs-threshold`/`needs-evidence` 的期望。
20. **R1-20 宿主类依赖内联进组件包**：§1.11 说 three/pixi/gsap「不进分发包」，§3.4 用 esbuild 单文件输出——不标 `external` 就会内联，而组件包是分发物，撞 H1。

**它的 3 个「最脆弱假设」**（原文要点）：①「§2.5 是逐门禁输入的全量表」；②「`plan.gates` 由 `sdk/compile` 从 `entry` 推导，所以 G31(1) 能防跳门」；③「架构 4.4 的 DET-* 清单在本文 29 道门里有裁决方」。

**它自报的 19 条「未核实但值得登记」**其中五条最有价值（后被我核实并采纳）：`software` 模式是否注入 `--disable-gpu-compositing`；G12 的良性日志封闭集；`Failed to load` 子串禁令；G18 的 hash 是文件还是像素；G31 在 A 段阻断时误报跳门。

**它首轮的自我更正**：它在 R1 中途曾断言「`--no-best-effort` 在 dist 里完全没有」，随后在 R1 末尾自行撤回（“User's correction is right — my earlier grep pattern failed”）。这一点记在此处，因为它影响 R2 的裁决口径：**首轮结论里有一条已被它自己撤回，不作为采纳依据**。

**本轮中止与续跑记录（如实）**：R1 生成耗时约 40 分钟、63 次活动，超过该轮预算。主会话以 `send_agent_prompt` 的 `activeTurnBehavior: 'steer'` 发送收尾指令（停止新增扫描、只用已有结论产出、标注核实状态），它随后在 3 分钟内给出最终答复。**中止原因是「对方在 dist 上做的核实超出轮次预算」，不是文件变动导致的重复读取**；其中间判断已并入 R1 最终答复，未丢失。
## 4. 第 2 轮（R2）：主会话反驳与裁决

我把三条一手核实结果、接受清单、驳回清单一起发回，并要求它只回三段（确认/反证、对线 B1–B5、给出「唯一结构性弱点」）。

### 4.1 我用一手证据推翻它的三条

| 编号 | 它的主张 | 我的反证 | 结论 |
|---|---|---|---|
| **R2-a** | `--no-best-effort` 在 dist 里不存在（它后来自己撤回） | 〔源码〕`dist/render-LVPNHU3C.js:920` 帮助文本“Use --no-best-effort to fail on missing or unready media”；`:633` 组装处 `options.bestEffort === false ? ["--no-best-effort"] : []`；选项声明 `:919` | **推翻**，它确认 |
| **R2-b** | software 模式可能不注入 `--disable-gpu-compositing`，G11b 的四项期望必然 block（它列为「可能一击致命」） | 〔源码〕`dist/chunk-CJZDRHX3.js:2291-2293`：`if (browserGpuMode === "software" && !softwareWebGpu) { chromeArgs.push("--disable-gpu-compositing") }`；`getBrowserGpuArgs('software')` 返回三项（`:2378-2379`） | **推翻**，四项目录在软件模式成立，它确认并作废该条（`§5 第 1 条`） |
| **R2-c** | `captureMode` 是三值枚举、文档两值不够 | 机制不是「枚举少一个值」：`captureMode` 不是 CLI 开关，而是宿主**结构化 render 元数据**字段（`dist/render-LVPNHU3C.js:1658` `captureMode: metaString(meta,"captureMode")`），同一条流里还有 `status`/`framesCompleted`/`totalFrames`/`heartbeatIndex`/`forceScreenshot`/`workerCount`/`compositionHash` | **推翻并升级**：真正的缺陷是「宿主已给结构化观测，文档只用自由文本 + mtime」 |

### 4.2 它的三段回应里，被采纳的三条升级

1. **`--strict` 与 `--no-best-effort` 关闭了四类静默失败的复现条件**〔文档自证 `TECH_STACK.md:91` + 宿主 help〕：SIL-01..04 的前提都是「宿主不达标仍 exit 0」，而这两项让 lint error 直接 exit 1、媒体未就绪直接失败；G11c 又硬要求 argv 含这四项。**两条硬约束互斥**，v0.1 的四类 fixture 在锁定 argv 下造不出来。→ 采纳：夹具专用 `faultInjection.dropFlags`（仅 `projectId` 以 `fx-` 开头的工程可用）、写进 `fingerprint.faultInjectionFlags[]` 并参与 C1、G31 对任何交付物一律拒绝（`GT-G31-09`）。这是本轮最有价值的一条：**它把「测试设计」问题上升为「两处硬约束互斥」**。
2. **`auto` 分支与 `software` 分支的 flag 集不同**〔源码 `chunk-CJZDRHX3.js:2378-2383`，我复核〕：`auto` 与 `software` 返回同样三项，但 `--disable-gpu-compositing` 只在显式 `software` 追加 → 「`--no-browser-gpu` 强制软件」是 4 项，「自动探测后回退到软件」是 3 项。G11b 的单一期望集在 auto 路径必然误 block。→ 采纳：三分支期望集（S1/S2/S3）。
3. **结构化元数据的价值远超 captureMode**：`workerCount` 把 G11a 的「单 worker」从自证变成实测；`compositionHash` 第一次能证明**宿主渲的确实是我们编译的那份 HTML**（G6 当前最大的盲区：我们只扫自己写的文件）；`heartbeatIndex`/`framesCompleted` 让 G15 的 stall 不再只能靠 mtime。→ 采纳：新增 `RenderMetaEvent` 一等输入、G12 元数据优先、`META-COMPOSITION-MISMATCH`、`fixedHostFlags[]` 第三桶（`--force-color-profile=srgb` 等，〔源码〕`chunk-CJZDRHX3.js:2270-2290`）。

### 4.3 我接受并已回改的（按主题）

R1-01 / R1-07 / R1-08 / R1-09 / R1-19（输入表与参数面）、R1-02 / R1-03（G12）、R1-04 / R1-05 / R1-18（G14 与单位）、R1-06 / R1-14 / R1-15（阈值与 §8 落地）、R1-10 / R1-11（依赖与动词计数）、R1-12（`ctx.primitives`）、R1-13（flag 三分桶）、R1-16（`moduleDigest` 措辞）、R1-17（`C1-BLOCKED` 越界）、R1-20（vendor 内联）。另加它提出的 G31 在 A 段误报跳门、§4.4 要求 PUB 段走 `full` 造不出来、`ci:gates < 8 min` 与 19 道真跑门不匹配、`GT-G11-05` 一 id 两义。

### 4.4 我驳回或降级的，以及它的回应

| 编号 | 我的处理 | 它的回应 | 最终裁决 |
|---|---|---|---|
| **B1** | 降级：「zod 违反架构 11.1 已裁项」不成立（11.1 的理由是 declare 能在无浏览器无 ffmpeg 的机器跑，zod 是纯 JS）；登记 A13 即可 | 撤回「违反已裁项」的定性，**但坚持一条**：“§1.3 的条件句（若用户不接受则反向生成）与 §1.11 的 `dependencies` 清单对同一选择给出相反状态，登记 A13 不消除矛盾” | **部分采纳**：A13 登记 + §1.3 把条件句改为「替代方案脚注」、`dependencies` 状态唯一化为「已选 zod」 |
| **B2** | 驳回：「`PCFSoftShadowMap` 零命中 → 白名单项无正向 fixture 是缺陷」不成立，§4.4 的正向 fixture 只约束否定断言 | 澄清该条从未进它的 20 条；同意我的读法，补一条「白名单项要钉 `producedBy` + 版本」 | **驳回（不成立）** + 采纳它的补充：§4.4 增「白名单项不要求正向 fixture，但必须写 `producedBy`」`UT-FIX-03` |
| **B3** | 部分采纳：不改 G22 的口径，改为**双 hash**（`frameFileSha256` 供 C1、`framePixelSha256` 供 G18） | 接受双 hash「优于我的单 hash」，并指出必须补第三态：**像素相等而文件字节不等**是 H2 被破坏的独立故障，必须单列 `REP-FILE-NONDETERMINISM`，不能落进 C3 统计；且 `framePixelSha256` 不惰性（G18 要全帧，同一趟流式扫描里算） | **采纳**：§2.3.3 双 hash + §4.3 G22 增 `REP-FILE-NONDETERMINISM` |
| **B4** | 部分采纳：保留 pending 请求为辅助信号，登记「探针通过 ≠ 渲染时就绪」 | 接受，但要求给合成规则：主判据失败 → block；主判据全过而辅助失败 → `warn`，**不得**升 `needs-evidence`（否则 G31(5) 交付死锁，且 G28 在候选 Chrome 上跑 G8 会因跨版本差异误伤） | **采纳**：G8④ 改为 `warn`（`READY-RESOURCE-PENDING` 进 §2.1 warn 白名单） |
| **B5** | 我主动加的：`--resolution` 只有预设，`GR-G01-02`（320×240 端到端）不可执行 | 确认并升级：机制是改 `deviceScaleFactor`，**输出尺寸与合成尺寸解耦**，而 `plan.width/height` 同时被 G6-b/G14②/G17① 使用 → 必须拆字段；另指出 `--hdr` 与 `--resolution` 不兼容 | **采纳**：§2.3.1 拆 `composition*`/`output*`、§3.7 `resolutionPresetFor`、`UT-RT-05`；§8 A15 登记 |

### 4.5 它给出的「唯一结构性弱点」（我接受并落地）

原文要点：*所有依赖外部观测的门禁都只定义「观测到坏东西」时的裁决，没有定义「观测缺失 / 截断 / 不可解析」时的裁决，而缺失目前等价于 pass*；并指出 §4.5 的四类 SIL 全部构造「输出错了」，没有一类构造「观测没来」。

→ 采纳并超出它的建议：§2.5 明确「缺失时状态」的落点（默认 `needs-evidence`，唯一例外是主判据已成立时的辅助信号 → `warn`）；新增 **SIL-06（`fx-no-observation`）**，期望 G12/G24 为 `needs-evidence` 而非 pass、G15 在 mtime 可用时仍可判；登记 §8 A14。
## 5. 第 3 轮（R3）：收敛检查——它给出反例，我用实测裁定

我把 v0.2 的 10 条实际落地摘要发回，要求它「只挑一条会引入新缺陷的改法，给触发场景与观测」。它挑中了我改法链里的第 5 条（G12 元数据优先）与第 1 条（缺失即 `needs-evidence`）**相乘后的自锁**，并给出可验证的预测。

### 5.1 它的反例（原文要点）

> 第 5 条把 `RenderMetaEvent` 变成 G12/G11b/G14/G15 的主判据，第 1 条规定 X 类输入缺失一律 `needs-evidence`，G31(5) 又规定 `qualified` 不得含 `needs-evidence`——于是只要成功渲染时那条结构化流没出现，每一次交付都到不了 `qualified`。而这恰好**不会被测出来**：SIL-06 的期望值就是 `needs-evidence`，所以「全局通道缺失」与「SIL-06 的正确行为」在裁决上完全同形，门禁套件全绿而生产 100% 不可交付。

它给的检验方法与预测：“拿一个最小 png-sequence 夹具跑三次（默认 / `--json` / `--debug`），分别数 `captureMode`/`heartbeatIndex`/`compositionHash`/`workerCount` 的出现次数；**我预测默认与 `--json` 两次都是 0**。若为 0，第 5 条必须把元数据降为交叉证据，第 1 条必须把「通道未启用」与「通道启用但事件缺失」拆成两种裁决。”

### 5.2 我按它给的方法实测（结果与它预测一致，但结论不同）

命令（本机，hyperframes 0.10.17，〔2026-12-08 更正〕出片实际用捕获浏览器 chrome-headless-shell 158.0.8127.88；152.0.7977.82 是系统 Chrome，`--start 0 --end 0.25`、`--workers 1`、四项承诺参数）：

```
npx hyperframes render --composition index.html --format png-sequence --output /tmp/meta-probe/plain \
  --fps 24 --resolution 1080p --workers 1 --start 0 --end 0.25 \
  --experimental-fast-capture=false --no-browser-gpu --strict --no-best-effort
```

| 运行 | exit | `captureMode` | `framesCompleted` | `compositionHash` | `heartbeatIndex` | `forceScreenshot` |
|---|---|---|---|---|---|---|
| 默认 | 0 | 0 | 0 | 0 | 0 | 0 |
| `--json`（非 batch） | 0 | 0 | 0 | 0 | 0 | 0 |
| `--debug` | 0 | 4 | 4 | 2 | 0 | 10 |

〔实测，2026-12-08〕默认与 `--json` 的 stdout 只有 `@hf-progress {"code","pct"}`；`--debug` 才打出 `[INFO] [Render:trace] {"renderJobId":…,"phase":"capture_strategy","status":"checkpoint",…}`。**它的预测准确**（默认/`--json` 为 0），但由此推出的「把元数据降级」不成立——`--debug` 是一条真实、稳定的通道。

同一批实测还纠正了我两处按字段名猜出来的错误（这两处都已改回文档）：

| # | 我 v0.2 初稿的写法 | 实测 | 改法 |
|---|---|---|---|
| 1 | G11b：`captureModeActual === 'beginframe'`，承诺模式禁止 screenshot | `--experimental-fast-capture=false` 下宿主自报 `captureMode: "screenshot"` | 判据改为 `=== 'screenshot'`；`beginframe` 是快照路径的名字，不是承诺模式的值 |
| 2 | G12：`forceScreenshot` 不得为 `true` | 承诺参数下 `forceScreenshot` **恒为 `true`**（它是「已解析为截图路径」的标记） | 从阻断条件里删除，降为记录项 |
| 3 | G15：用 `heartbeatIndex` 推进判 stall | 0.10.17 只读取该字段、**从未发出** | 改用 `framesCompleted` 单调递增 |

### 5.3 裁决

- **R3-1「元数据通道可能不存在」→ 采纳（部分）**：通道确实不是默认就有，必须显式 `--debug`。落法不是降级，而是把 `--debug` 加入 `REQUIRED_FLAGS`（代价：中间产物进 G10 磁盘预算、argv 变化进 G11c 与 fingerprint），并把「通道未启用」（G11c 阻断）与「通道启用但事件缺失」（`needs-evidence`）拆成两种裁决。**这一条是它给出的、直接改变了设计的批评。**
- **R3-2「G11b 的 `beginframe` 是 H2 之外的硬断言，会让正常渲染被阻断」→ 改判（它说对了）**：实测值就是 `screenshot`；另据它指出 dist 里 BeginFrame 是探测式的（`BeginFrameSupport`/`BeginFrameProbeTimeout`/`BeginFrameLiveness`），把探测结果写成硬断言会随 Chrome 构建漂移。已改。
- **R3-3「第一个红测应是 `UT-RT-05` 而不是 `GT-G06-01`」→ 采纳**（见 §8）。

### 5.4 本轮的方法学记录

R3 之所以有效，是因为它没有重复「文档内部对照」，而是给了一个**能证伪的预测**（某两次运行为 0）并指定了观测方法。我照做后预测成立、但推论不成立——**预测正确不等于结论正确**：真正的分歧在「0 是因为通道不存在，还是因为没打开通道」。这也说明「外部事实类争议必须实测」这条约束是必要的：仅按字段名推断，我在 v0.2 初稿里已经写错了三处（`beginframe`、`forceScreenshot`、`heartbeatIndex`）。
## 6. 逐条裁决汇总表

证据列：〔源〕=源码/命令一手核实；〔测〕=本机实测；〔规〕=规范原文；〔证〕=两处文档互证；〔推〕=推理（仅出现在被驳回或降级项里）。

| ID | 批评（要点） | 证据 | 结论 | 落点 |
|---|---|---|---|---|
| M1 | §2.5 自称全量表但不全，按其自身降级规则会自锁 | 〔证〕§2.5 表与 §4.2/§4.3 输入列做差 | 采纳 | §2.5 补 12 类 + `UT-GATE-07` |
| M2 | `--start/--end` 是秒，`buildHyperframesArgv` 收帧 | 〔源〕TECH_STACK.md:94/:413；宿主 help | 采纳 | §3.7 换算 + `UT-RT-04` |
| M3 | 「同一 browser 实例内 seek」不可达，`seekReplay` 放错模块 | 〔源〕架构 8.5 connect 零命中；§1.7 依赖只有 node:fs | 采纳 | §4.3 G14 改独立进程、移到 `driver.ts` |
| M4 | SIL-01 用 CSS 动画构造会被 DET-005 先拦；SIL-02 无双路径 | 〔证〕§4.3 G3a 判据 ⑤ 与架构 4.2 | 采纳 | §4.5 改 `drawAt` 分支、SIL-02 双路径 |
| M5 | `fonts.ready` 在加载失败时也 resolve | 〔规〕CSS Font Loading §2.2；〔源〕MDN | 采纳 | §4.3 G8 改 `check()`+`status`，新增 SIL-05 |
| M6 | G6 样例缺 remediation；G26 样例 current=false limit=false 却阻断 | 〔证〕§2.1 规则 + `UT-GATE-04` | 采纳 | §4.3 G6/G26 消息改写 |
| M7 | `--resolution` 只有预设，320×240 端到端不可执行 | 〔源〕dist/render-LVPNHU3C.js:986 | 采纳（并被 R3 升级） | §3.7 `resolutionPresetFor`、§2.3.1 拆尺寸、A15 |
| M8 | 28 行缺 GR-；`GT-GR-G31-01` 不存在；§5.8 多一列；开关未登记 | 〔证〕机械核对 | 采纳 | §4.2/§0.2/§5.8/§3.1 |
| R1-01 | 同 M1（对方独立提出，作为其「最脆弱假设 A1」） | 〔证〕 | 采纳 | 同 M1 |
| R1-02 | G12④「新模式默认阻断」缺良性日志封闭集 | 〔证〕 | 采纳 | §4.3 G12 改元数据枚举 |
| R1-03 | G12 禁 `Failed to load` 与 favicon 豁免冲突 | 〔证〕§6.5 fixture 自证 | 采纳 | §4.3 G12 带豁免集 |
| R1-04 | `--start/--end` 秒制 + seek 机制不可达 | 〔源〕 | 采纳 | 同 M2/M3 |
| R1-05 | G14 抽样窄于架构 12.3#1 的 20 帧验收 | 〔证〕架构 12.3 第 1 项 | 采纳 | §4.3 G14 加 `GT-G14-06`（nightly） |
| R1-06 | §2.6 只登记 5 项，§4.3 另有 ≥9 个硬编码 | 〔证〕 | 采纳 | §2.6 扩到 13 项 + `UT-SCHEMA-12` |
| R1-07 | `ProbeReport` 无类型定义 | 〔证〕§2.3 只定义 6 个类型 | 采纳 | §2.3.4 新增 |
| R1-08 | `captureModeRequested` 无产出规则 | 〔证〕§2.4 只给 actual | 采纳 | §2.4 新增派生规则 |
| R1-09 | `DET-*` 在 29 张卡里无裁决方 | 〔证〕架构 4.4 说裁决在 G7 | 采纳 | §4.3 G7 增 `GT-G07-04` |
| R1-10 | `ajv` 在 §1.3 是 devDep、§1.11 是 dep | 〔证〕 | 采纳（部分） | §1.11 口径唯一化；`zod` 另案 A13 |
| R1-11 | 六个导出动词 vs「不新增第六个动词」 | 〔证〕 | 采纳 | §1.4 改「五个业务动词 + run 编排器」 |
| R1-12 | `DrawContext` 无原语入口，§3.5 的归属落不了地 | 〔证〕 | 采纳 | §3.4 加 `primitives`/`ease`/`random` |
| R1-13 | flag 二分装不下 `--force-color-profile=srgb` 等固定注入 | 〔源〕chunk-CJZDRHX3.js:2270-2290 | 采纳 | §2.4 新增 `fixedHostFlags[]` 第三桶 |
| R1-14 | A4/A12 只登记未落到判据；`dissolveMaxFrames` 未登记 | 〔证〕 | 采纳 | §4.3 G18/G19 + §2.6 + §8 标注 |
| R1-15 | 同 R1-06 | 〔证〕 | 采纳 | 同 R1-06 |
| R1-16 | `moduleDigest` 一处「必须定死」一处「待确认」 | 〔证〕§2.4 vs §7.2 | 采纳 | §2.4 改〔建议口径·待确认〕 |
| R1-17 | `'C1-BLOCKED-BY-DRIFT'` 越出 `CompareMode` 三值 | 〔证〕§1.3 vs §2.7 | 采纳 | §2.7 删除该值 |
| R1-18 | `seekReplay` 与宿主能力（并入 R1-04） | 〔源〕 | 采纳 | 同 M3 |
| R1-19 | `gate-selftest` 缺 `--force`/`--fake-clock`；`GT-` 被用于非 block 期望 | 〔证〕 | 采纳 | §4.6 补参数 + `GN-` 前缀 |
| R1-20 | 宿主类依赖会被 esbuild 内联进组件包 | 〔推〕未实测内联；〔证〕§1.11 与 §3.4 冲突 | 采纳（改法按推理，未实测） | §1.6 `external` + `GT-G25-07` |
| R2-a | `--no-best-effort` 在 dist 不存在 | 〔源〕:920/:633 | **驳回**（对方已自行撤回） | 不改 |
| R2-b | software 模式可能不注入 `--disable-gpu-compositing` | 〔源〕chunk-CJZDRHX3.js:2291-2293 | **驳回**（它作废该条） | 不改 |
| R3-R1 | `--strict`/`--no-best-effort` 使四类静默失败无法复现（两处硬约束互斥） | 〔证〕TECH_STACK.md:91 + 宿主 help | 采纳 | §3.7 `faultInjection` + `GT-G31-09` |
| R3-R2 | `auto` 与 `software` 的 flag 集不同，单一期望集必然误 block | 〔源〕chunk-CJZDRHX3.js:2378-2391 | 采纳 | §4.3 G11b 三分支 |
| R3-R3 | 结构化元数据的价值远超 captureMode（workerCount/compositionHash/framesCompleted） | 〔源〕+〔测〕 | 采纳 | §2.3.4、G12、G15 |
| B1 | `zod` 违反架构 11.1 已裁项 | 〔证〕11.1 的理由是 declare 不依赖浏览器/ffmpeg | **部分采纳**：不定性为违反，登记 A13；接受其重述版（§1.3 条件句与 §1.11 矛盾）并修 | §8 A13、§1.3 |
| B2 | 白名单项无正向 fixture 是缺陷 | 〔证〕§4.4 只约束否定断言 | **驳回**（不成立）；采纳其补充「钉 producedBy」 | §4.4 |
| B3 | G18 的 SHA-256 未分文件/像素 | 〔证〕 | **部分采纳**：双 hash（不改 G22 口径）+ 其补充 `REP-FILE-NONDETERMINISM` | §2.3.3、§4.3 G22 |
| B4 | resource timing 判在途请求不可靠 | 〔推〕各浏览器行为差异 | **部分采纳**：保留为辅助信号，改为 `warn` | §4.3 G8④ |
| B5 | `--resolution` 使输出/合成尺寸解耦 | 〔源〕:986 + 帮助文本 | 采纳（它升级为字段拆分） | §2.3.1、A15 |
| R3-1 | 元数据通道可能根本不存在 → 「缺失即 needs-evidence」自锁 | 〔测〕默认与 `--json` 均 0 命中 | **部分采纳**：通道存在但需 `--debug`；加入 `REQUIRED_FLAGS`，并把「通道未启用」与「事件缺失」拆开 | §3.7、§2.5、§4.3 G12/G15 |
| R3-2 | `captureModeActual === 'beginframe'` 是错误硬断言 | 〔测〕实际为 `screenshot`；〔源〕BeginFrame 是探测式 | **改判**（我错它对） | §4.3 G11b |
| R3-3 | 第一个红测应是 `UT-RT-05` | 〔证〕G6-a/G6-b 的字段 v0.2 才加，会红在缺类型 | 采纳 | §5.10、§8 |

统计（共 41 条）：采纳 31 条，部分采纳/改判 7 条（B1、B3、B4、R1-10、R1-20、R3-1、R3-2），驳回 3 条（R2-a、R2-b、B2，均附一手证据或由对方自行撤回）。

## 7. 仍未解决（交用户，不写成硬约束）

| # | 事项 | 现状 | 为什么不自行拍板 |
|---|---|---|---|
| 1 | D1–D8 八项待裁决 | §7.1 逐项给建议默认与替换点 | 属用户裁决范围（H3）；D8 仍决定「默认是否渲两次」这一产品行为 |
| 2 | 色差 `space`/`metric` 与 LUFS/TP 正式值 | 保持 `needs-threshold`，只启用 `solid` 默认 6（0–255） | 无豁免通道的阈值等于替需求侧定交付规格（架构 12.4） |
| 3 | `moduleDigest` 的取 hash 范围 | 标〔建议口径·待确认〕= bundle 文本 | 架构 12.2 第 4 项仍属未解决，不能写成裁决 |
| 4 | `--debug` 的磁盘代价 | 已加入 `REQUIRED_FLAGS`，代价记为「Phase A 实测后写进 §2.6」 | 具体倍数需实测；不影响正确性，只影响 G10 的预算系数 |
| 5 | `heartbeatIndex` 字段 | 宿主读取端有、发出端无 | 属宿主实现细节，本文只记「不得用」；若宿主补发，v0.3 可改回 |
| 6 | `compositionHash` 的算法与可比范围 | 实测可见 `"84c3937ee0d85758"`，但未确认其输入 | 不能据此写「必须相等」的强判据；v0.2 只让 G12 判「能否对应本次产物」 |

## 8. 因质询而改变的决定（具体到段落）

1. **结构化观测从「可选装饰」变成契约成员**：`--debug` 进 `REQUIRED_FLAGS`，`RenderMetaEvent` 进 §2.3.4，G12 主判据从自由文本正则改为 `status`/`phase` 枚举，G15 从「只有 mtime」改为「`framesCompleted` 与 mtime 双源」。若没有这轮质询，`--debug` 不会被发现是唯一通道，而「用日志正则判静默失败」会长期带着误报与漏报。
2. **`captureMode` 的期望值从 `beginframe` 改判为 `screenshot`**，并删掉 `forceScreenshot` 作为阻断条件——这两条是我在 v0.2 初稿里按字段名推断写下的，实测把它们打掉。**这是本轮唯一一处「我自己改错、由对方反例 + 实测纠正」的记录**。
3. **尺寸契约拆成 `compositionWidth/Height` 与 `outputWidth/Height`**，并把 `--resolution` 改成「匹配预设，否则不传」。v0.1 用一个字段同时喂 G1/G6-b/G14②/G17①，注定自相矛盾。
4. **`/tdd` 的起点从 `GT-G06-01` 换成 `UT-RT-05`**（R3-3）：G6 依赖的 `compositionId`/`compositionWidth` 是 v0.2 才补的字段，直接写 G6 红测会红在「类型不存在」而不是断言；`UT-RT-05` 是纯函数、Phase 0 可跑、且是四处判据共同依赖的「尺寸→预设」规则。`GT-G06-01` 降为 Phase A 的第一个**门禁**红测。
5. **新增两类静默失败（SIL-05 字体回退、SIL-06 观测缺失）**，并给每类 X 输入定「缺失时状态」——这是把「门禁被『让宿主少说话』静默击败」这一结构性弱点变成可测条目的唯一办法。

## 9. 会话定位与复核方式

- Paseo agent：`d52bc5dc-a88b-4164-a998-e2b780f155f5`，provider `hermes/minimax-cn:MiniMax-M4`，workspace `wks_be296e18e039d18c`，label `debate-id=rds-dev-2026-12-08`。轮次消息首行为 `<debate-id>rds-dev-2026-12-08</debate-id> / R1|R1-steer|R2|R3`。
- R1 中止与续跑：见 §3 末段（steer 收尾，原因如实记录为「对方在 dist 上核实超出轮次预算」，不是文件变动导致的重复读取）。
- 本记录引用的实测命令均可重放：`npx hyperframes render` 三次（默认 / `--json` / `--debug`），输出目录 `/tmp/meta-probe/{plain,json,dbg}`；`google-chrome --version`、`node -v`、`ffmpeg -version`、`ffprobe -version` 与本机锁定值一致（152.0.7977.82 / v26.8.1 / 8.0.1 / 8.0.1）。
- 源码核对点：`dist/render-LVPNHU3C.js:920`（`--no-best-effort` 帮助）、`:633`（组装）、`:986`（resolution 预设）、`:1658`（`captureMode` 读取）；`dist/chunk-CJZDRHX3.js:2291-2293`（CPU 合成注入）、`:2378-2391`（`getBrowserGpuArgs` 分支）、`:2270-2290`（固定 Chrome 参数）。
