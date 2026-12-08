# NON_GOALS.md — 明确不做的事

这个文件登记**已经被裁决为「不做」的事**，以及理由、替代做法、和它在代码里被哪一处强制。
它存在的理由：这些决定在质询里被提过、在讨论里被反复提过。没有一处登记，下一个人会重新论证一遍，或者更糟——直接把它加回来。

只登记「不做」，不登记「要做」。每条的理由正文只在**一处**（这里给的是摘要与出处链接）；要做的事写进对应文档，不写在这里。
一条写不出「在哪被强制」的，就不是承诺，删掉或降级成偏好。

---

### 我们不做 HyperFrames 内核的 fork

**为什么。** 底座要「封装、直接依赖、不改其源码」，这是 2026-12-07 四项已裁决决定之一（[ARCHITECTURE.md](ARCHITECTURE.md) §0.3）。理由：fork 之后每次上游升级都要重新合并、且上游行为与本仓行为的差异会在归因时被混淆——像素不一致时无法判断是框架改的还是我们改的。选型阶段的排除记录见 [TECH_STACK.md](TECH_STACK.md) §11。

**那怎么办。** 需要不同行为时，用宿主已有的合法入口（argv 参数、composition 结构、注入的资源）表达；确需动内核时走 `patch-package` 薄补丁并单独立项，不把补丁写进主链路。

**在哪被强制。** `package.json` 只有 `hyperframes` 的直接依赖与 lockfile 锁定，没有 `patch-package` 的 `postinstall`；`packages/runtime/src/argv.ts` 是唯一 argv 构造点，绕不过去追加参数。

---

### 我们不引入 WebGPU，也不改光栅后端

**为什么。** 可复现口径钉在「同机 + 同 Chrome 版本 + 同光栅后端 + 单 worker」（[ARCHITECTURE.md](ARCHITECTURE.md) §8），后端一变像素就变，C1 比对失去基准。第二次 2026-12-08 更正：可复现口径用的是宿主自带的 `chrome-headless-shell`，系统 Chrome 不算。

**那怎么办。** 需要对照多后端时，把它当 C3 的**对照指标**而不是可交付路径；正式出片只走 SwiftShader 软件光栅。

**在哪被强制。** `packages/cli/src/index.ts` 对 `--backend chrome-gpu` 抛 `RefuseError E_BACKEND_GPU`（含替代参数）；G11b 检查渲染期 WebGL 可用性。

---

### 我们不复活 G22 / G24 / G26

**为什么。** 2026-12-08 裁决：G22（复渲比对）与 G24（请求白名单）退出交付链路，G26（许可准入）退役——资产不需要许可信息。理由与影响记在 [ARCHITECTURE.md](ARCHITECTURE.md) §7.6 的退役标注与 [DEVELOPMENT.md](DEVELOPMENT.md) §5.7.1 的 E1。反方向（把它们加回来）会让「哪些检查真的在阻断」重新变得不可判定。

**那怎么办。** 门禁编号保留、不复用（G13/G16 同理）；交付包的许可清单改由 `registry/index.json` 汇总，不新增资产元数据。要恢复任一条，必须同时改判据、夹具、段归属与文档，并按新裁决走，不能只改代码。

**在哪被强制。** `packages/gates/src/registry.ts` 的 `GATE_IDS` 保留编号，`STAGE_GATE_IDS` 里没有任何段包含它们；退役原因写在同一个文件的注释里。

---

### 我们不复用上一次的渲染结果，也不给打包结果做缓存

**为什么。** 缓存命中出错时**静默改变像素**，而这类错误恰好躲过「产物合法」类门禁——2026-12-08 18:5x 的提速裁决里，只做 R1/R3/R4/R6，R2（渲染结果复用）与 R5（esbuild 打包缓存）明确不做。代价是要接受重复渲染的成本，这个代价被明确承担而不是被优化掉。

**那怎么办。** 提速只从「不做重复劳动」这一侧拿：去重夹具、并发槽位、跨套件共享一次渲染；不做事后的结果复用。

**在哪被强制。** 缺少入口：`packages/runtime/src/index.ts` 每次调用都完整走 argv 构造 → 起宿主 → 帧捕获，没有命中判断；`packages/compiler/src/bundle.ts` 每次重新打包，没有产出缓存。

---

### 我们不给开发阶段的提交打标签

**为什么。** 2026-12-08 17:27 用户裁决：现在是开发阶段不是发布阶段，`baseline/*` 那套「每次提交一枚标签」的机制整体移除（11 枚标签已删，仓库无远端、历史未动）。更重要的原因是它曾经制造过假绿：标签指向 HEAD 时 G25⑥ 的 diff 恒为 0（[DEVELOPMENT.md](DEVELOPMENT.md) §5.7.1 的 E13）。

**那怎么办。** G25⑥/G27① 的基准改为**本地 main 的 HEAD**——main 只在验收合并时前进，语义上就是「上一个已验收状态」；main 不可用则 fail-closed 报 `needs-evidence`。真正发布时才打标签，且标签不参与任何判据。

**在哪被强制。** `packages/sdk/src/git-baseline.ts` 只有 `DIFF_BASE_REF = 'main'`，标签解析与回退函数已删除，没有第二个基准来源。

---

### 我们不让门禁变成各层内部的自检

**为什么。** 门禁必须是独立裁决者、以产物为输入（[ARCHITECTURE.md](ARCHITECTURE.md) §1.2）。写成各层的 `assert` 后，绕过那层就等于绕过门禁——手写 HTML 直接进渲染也能过。

**那怎么办。** 门禁只读产物与声明，判据所需的中间对象由三份冻结契约（RenderPlan / BuildArtifact / OutputArtifact）承载，不读别的层的内部状态。

**在哪被强制。** `.dependency-cruiser.cjs` 的 `no-layer-imports-gates`（L1–L7 不得 import 门禁）与 `no-gates-import-sdk`；门禁实现目录里没有对运行时/编译器内部对象的引用。

---

### 我们不让门禁或校验器修改产物

**为什么。** 校验器一旦「顺手修一下」，复渲比对就失去基准；后处理回写帧会让画面不可复现的归因失效（[ARCHITECTURE.md](ARCHITECTURE.md) §1.3）。

**那怎么办。** 门禁只出裁决，校验器只出报告，后处理只处理音频与封装；发现问题就阻断并给出「怎么改」。

**在哪被强制。** `.dependency-cruiser.cjs` 的 `no-validator-mutates`（校验器不得 import 编译器/运行时/后处理）与 `no-postprocess-writes-frames`（后处理不得 import 运行时/校验器）。

---

### 我们不在开发阶段对外分发或发布 npm 包

**为什么。** 本仓 `private: true`、无远端、无发布流程。分发会立刻带来三类义务：许可证与归属声明、版本语义承诺、漏洞披露渠道。现在没有这些义务，是因为没有分发——不是因为不需要。

**那怎么办。** 开始分发或发布的那一刻，先在 [AGENTS.md](AGENTS.md) §1 的「外部强制义务」一项补上对应的文档与检查，再执行分发；不要沿用「现在没有所以不用有」。

**在哪被强制。** `package.json` 的 `"private": true`；仓库没有发布脚本，`git remote -v` 为空。

---

### 我们不做 `docs/` 目录分层

**为什么。** 现有文档工具按**仓根**读文档：`tools/md-table-lint.mjs` 用 `readdirSync('.')` 只扫仓根，门禁与测试按仓根路径读 ARCHITECTURE / DEVELOPMENT。把文档搬进子目录，会让表格检查**静默失去覆盖**——不是报错，是不再看见。这条不是品味问题，是检查的定义域问题。

**那怎么办。** 文档留在仓根，靠 [AGENTS.md](AGENTS.md) §1 的入口表解决「找不到哪一份」。真要分层时，先改 `md-table-lint`、`docs-check` 与所有按路径读文档的门禁，再搬。

**在哪被强制。** `tools/md-table-lint.mjs` 的扫描范围；`tools/docs-check.mjs` 在 `docs/` 目录里发现任何 `.md` 时直接报错（有新生文档没被入口表与表格检查覆盖）。仓根以外的其它位置不在检查范围，靠评审。
