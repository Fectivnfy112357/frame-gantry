# Release notes

本页记录面向调用方的行为变化与兼容提醒。当前仓库仍为 private；标为 Unreleased 的内容是发布草案，不表示已经对外发布。

## Unreleased

候选组件可在 mount 使用 `dom.vectorLayer` 或 `pixi.vectorLayer`，沿用 three 的矢量声明。SVG 几何属性投错元素会报 `E_DOM_ATTR_UNKNOWN`。复杂文字按浏览器实际排版，取消按字符宽度之和判断回退的做法。

### 收尾批（EXT-06 分数倍默认臂、QP3-05/EXT-09 字体事实、QP3-04 曝光采样内部链、EXT-04 透明证明；未冻结候选、未切生产入口、未发布）

行为变化（调用方可见）：

- **页面/contain 的分数倍默认臂改为按合成尺寸原生光栅化**（EXT-06，版本化调整）：候选页面路径的默认基准由
  「按设计尺寸出 SVG 再用 CSS 放大」改为「按 `containPanel` 给出的**分数设备尺寸**（1.125 下即 202.5）出根 SVG、
  `viewBox` 仍是设计尺寸」——浏览器在合成分辨率上直接光栅化矢量，不再对位图做重采样；设计盒外内容照旧被裁掉。
  **历史 design 臂保留**（显式传 `basis: 'design'`），`compare-basis.log` 的基准 A 段与已签四帧因此仍可复现，
  未改判据、未改冻结证据。像素等价性未在本批声称，待统一验收实测。
- **字体覆盖与排版**（QP3-05）：编译期读取 cmap 和 hmtx，支持 WOFF2 变换版 advanceWidth。单字面检查声明文本，多字面按实际文本节点检查。
  页面用加载的字体排版，逐帧读取行框，缺字报 `E_FONT_GLYPH_MISSING`。不再对连字或字距调整触发 `E_FONT_WIDTH_MISMATCH`。
  免许可口径不变：不要求许可声明、授权证明或审批；扩展名、字节完整性、路径范围与「无可执行内容」仍检查。
- **运动模糊内部启用链**（QP3-04）：给出内部选项即编译出**子帧页**（绘制时间不折叠到整数帧）、按曝光计划逐时刻
  采样并在**线性光**里预乘累加，最终帧取累加结果，交付/报告读它；普通捕获的帧、凭据、日志与门禁/指纹输入不变。
  **默认关**，没有 CLI 开关或公开动词；未授权仍由 `E_MOTION_BLUR_NOT_AUTHORIZED` 拒绝。
- **透明捕获的证明落在空窗口**（EXT-04）：声明透明底的层逐帧必须有 alpha 通道，且「该层无实例活动」的帧必须全透明
  （否则 `E_LAYER_CAPTURE_BAKED_BACKGROUND`）；段内没有空窗口帧时如实返回 `unproven`，不当作通过。
  几何铺满画幅的合法遮挡不再被误判为宿主烘底；续用段同样过这一关。

内部变化（不面向调用方）：`runtime/src/png.ts` 复用 `@framegantry/raster` 的解码/编码，只补格式上限
（文件 64 MiB、边长 16384、解压后 RGBA 128 MiB）与调色板/tRNS 的具名拒绝；曝光采样的临时目录与日志按次独占。

### S1 质感封装收尾批（EXT-01/02/03/04/09；未切生产入口、未发布）

候选包版本 `0.1.1-local.16`（仍未发布、未切生产入口；正式入口切换属 S5，本批**未启用**）。

行为变化（调用方可见）：

- **DOM 便捷糖不再有「静默无效」的属性**（EXT-02）：HTML 元素（`div`/`span`/`strong`）上的 `width`/`height` 现在按盒模型尺寸生效（等价于 `w`/`h`），此前它们被 `setAttribute` 到元素上——不生效也不报错；其余 SVG 专用属性（`stroke`/`fill`/`viewBox`/`d`…）在 HTML 元素上**显式拒绝**（`E_DOM_ATTR_UNKNOWN`）。SVG 元素上的 `width`/`height` 仍走 attrs，语义不变。既有 53 枚组件只用 `w`/`h`，行为不变。
- **DOM 受控渐变的引用按最近 `<svg>` 容器解析**（EXT-08）：`tree` 节点的 `defs` 映射不再是一张跨根、跨实例共用的表，也不再是带原型的普通对象——未声明的 `id` 不会命中 `toString`／`constructor` 这类原型键；同一容器内重复声明同一个 `id` 属于歧义，报 `E_DOM_SPEC_UNKNOWN`（不再静默覆盖前一个），引用本容器未声明的 `id` 仍报 `E_DOM_PAINT_UNKNOWN`。声明的 `id` 必须与 `url(#id)` 同一语法（`[A-Za-z0-9_-]+`），不合语法在声明期报错，不再出现「声明了却永远引用不到」的 id。`set()` 静态更新沿用元素所在容器的映射。裁剪补上显式的 `clipPathUnits=userSpaceOnUse`（默认值本如此，现在写死，不依赖默认）。未使用 `defs`/`clip` 的工程行为不变。
- **盒体效果与相机轨同时出现时，前提只按实例活动帧窗口校验**（EXT-09）：宿主不再把整片相机轨交给每个三维实例——窗口外的相机运动不构成拒绝理由。对齐按**真实视线方向**（`target − position`）判，不按目标坐标判：相机在轴上、目标是 −Z 一侧同轴上的任意一点都成立（看不看原点无关），同轴朝 +Z 或目标与相机重合（零方向）显式拒绝；深度按**体积切片面到相机的距离**判，必须落在 `(near, far)` 内（新增近裁面），线网／遮挡是原生三维盒、不消费切片。只声明线网／遮挡（没有 `volume`）是合法输入，空规格报 `E_BOX_EFFECTS`。未声明体积层的工程行为不变。
- **装配阶段拒绝的建议臂不再自指**（EXT-01）：阶段被拒时，建议里不再出现被拒的那一档（也不会建议能力旗标不齐的阶段）。错误码 `E_ASM_STAGE_MISMATCH`、指针与退出码不变。
- **受控调色的作用层必须显式声明**（EXT-04）：LUT 资产可带 `scope`（`scene`／`film`）；缺声明报 `E_GRADE_SCOPE_UNDECLARED`，`film` 还必须写 `includesDisplayReference: true`（否则 `E_GRADE_FILM_UNDECLARED`）。声明了 `scene` 的 LUT 进 three 合成趟（显示参考层之前），声明了 `film` 的 LUT 进编码滤镜链（含 UI/字幕/视频层）。恒等 LUT 不改色；场景与全片各碰一次 sRGB 域仍被拒（`E_GRADE_DOMAIN_TWICE`）。**未声明 LUT 的工程行为逐字不变**。`renderFilm` 这条路径不接全片臂（拿不到组件目录就不猜）。
- **粒子与路径共用唯一时钟**（EXT-09）：`motionPhase` 从 `@framegantry/det` 包根导出；粒子按同一时钟采样并受共用预算约束（`hold=0` 时逐帧读数与按帧号采样一致，**画面不变**）；宿主给组件多一个 `ctx.frames`（实例帧数）。

内部变化（不面向调用方）：结构记录的相机/操作两来源不一致时，冲突落进内部记录并把该节降级为「已声明未证实」（`UT-EXT-03-01..04`）。镜绑定路径的相机节现在把 **plan 的声明硬切并入 `cutBreaks`**，并丢掉被硬切断开那一帧的速度读数——与相机计划路径同一口径；没有声明硬切的工程记录逐字不变。真实三维附件仍受外部前置阻塞，未做。

### S1 续作（EXT-04 生产接线；**未冻结候选**、未切生产入口、未发布）

本段描述**已提交但尚未冻结进任何候选包**的行为变化；它不改变上一段那个候选包（`0.1.1-local.16`，开发快照）的身份。

行为变化（调用方可见）：

- **全片作用域 LUT 在单段出片里现在也生效**（EXT-04）：此前只有分段路径把 LUT 交给编码器，
  单段路径漏传，导致「声明了全片 LUT」在单段出片时不生效——同一个声明两种结果。
  现在单段与分段两条路径用同一个 `.cube`（同 LUT、同域）。**未声明 LUT 的工程行为逐字不变**。
- **LUT 资产的哈希口径改正**（EXT-04）：清单 `assets[].sha256` 是**文件字节**哈希（与 G5 同一口径），
  条目字节哈希改由 LUT 文件内自报的 `entriesSha256` 承担。此前两套口径混用，
  任何 LUT 资产都会在编译期抛 `E_GRADE_LUT_DIGEST`——生产路径的调色臂一直不可达。
  现在文件字节与清单不一致报 `E_GRADE_ASSET_HASH`（新增拒绝码，不改判据与退出码口径）。
- **沿路径运动的相位改由 `path.at` 的归一化弧长给出**（EXT-09）：页侧 L1 查询通道新增 `ctx.authoring.query.path`，
  相位取引擎唯一时钟 `motionPhase`，组件不自己算弧长也不另起时钟。未使用该通道的组件行为不变。
- **场景作用域 LUT 在没有 three 实例的工程里编译期就拒**（EXT-04）：场景臂的唯一消费方是 three 合成趟，
  没有消费方时报 `E_GRADE_SCENE_NO_THREE`（与既有 `E_PIXI_CAPABILITY_MISMATCH` 同一条拒绝路径），
  不再静默忽略这条声明。

- **三维盒体附件的遮挡关系补上正反例**（EXT-09）：同一显式世界盒，遮挡盒在前时**线网**被按深度遮掉一部分，
  遮挡盒在后时线网像素不变（`CT-EXT-09-04`）——遮挡盒的 z 范围切介质尾长、前后关系切线网边，两者互不替代。
- **三维盒体附件接上受控入口**（EXT-09）：组件现在能经受控通道 `ctx.boxEffects` 声明**显式世界盒**
  （体积／遮挡／线网），引擎按实例的声明相机算出切片投影后建实体。体积是沿 −Z 的密度切片（**不是泛光**），
  遮挡盒只切断声明足迹内的介质尾长，世界盒越界／非法颜色／负密度报 `E_BOX_EFFECTS`。
  未使用该入口的组件行为不变。

- **受控矢量原子在三维模态出帧**（EXT-08）：组件可经受控入口 `ctx.vectorLayer` 声明矢量原子
  （路径／带洞路径／矩形裁剪／圆环弧／宽虚线／线性与径向渐变），引擎建受控原子后经**受控栅格表面**
  光栅化成可信纹理进 three 合成——不另写 SVG→three 几何转换器。颜色只写 token 名（未知 token 显式拒绝）。
  未使用该入口的组件行为不变。
- **通用锚点路由接上生产链**（EXT-08）：authoring 新增成员 `anchor.route`（成员数 31 → 32），
  组件可经 `ctx.authoring.query.anchor`（逐帧）或 `opts.authoring.solve.anchor`（挂载期）拿到正交直角折线；
  DOM 侧经引擎受控的 SVG 路径闭集出图，三维侧经受控的模型描述通道（ModelDoc `tube`）出图。
  路线随声明的容器 rect 变化，不是固定位置。
- **DOM 原子的 `abs` 对 SVG 元素生效**（EXT-08）：此前 SVG 层留在流式里，会被同级的绝对定位层盖住
  （声明了却画不出来）。仓内既有组件没有用 `abs: true` 声明 SVG 层，行为不变。

未验证：层组（指定层组）作用域仍未实现——仓库没有分层产物，生命周期归属未定，按计划记 blocked，不用全片冒充。

未验证：盒体附件的切片投影按声明相机算一次（相机轨运动时不跟随）；真实三维附件（模型／贴图／环境）仍受外部前置阻塞，不在本项承诺内。

### S1 续作（EXT-04 指定层组；**未冻结候选**、未切生产入口、未发布）

本段描述已落盘但尚未冻结进任何候选包的行为变化；不改变任何既有候选包的身份。

- **LUT 资产新增 `fglut/1.1.0`：可按层组调色**。资产声明 `layers`（`backdrop`／`three`／`pixi`／`dom` 的非空子集），
  调色只作用在这些层上；碰到显示参考层（`pixi`／`dom`）必须同时写 `includesDisplayReference: true`
  （否则 `E_GRADE_LAYERS_DISPLAY_REF`）。**`fglut/1.0.0` 资产逐字不变**，旧解析器遇到 1.1.0 明确报
  `E_GRADE_LUT_VERSION`，不会把它当成 `scene`。
- **层组调色的产物形态**：编译期为每个实际用到的层产出独立合成页（`index.layer-<id>.html`），
  runtime 在同一段、同一批绝对帧上逐层捕获（`<段目录>/layers/<层>`），续渲要求层集合、页摘要与
  每层 `1..N` 帧序列都一致（段帧本身也从「计数相等」改为「编号集合恰好 1..N」）；声明了本片不存在的层在编译期报 `E_GRADE_LAYERS_NO_SUCH_LAYER`，
  不再出现「声明了却没有作用对象」的无声出片。
- **合成只认真实序列**：postprocess 先验每个输入层恰好是 `1..N`（各层等长），合成结果写进每次新建的唯一目录（不复用、不删除已存在目录），
  并按编号集合复核输出；缺帧、旧图残留、短输入被补末帧都不再能冒充完整序列。
- **three 层按整片页原样捕获**：不为分层把 three 画布切成 alpha（仍是 `alpha:false` 加主题底色），
  层组合成因此不会改变未被调色的 three；DOM／pixi 的源 alpha 保留。
- **`renderFilm` 现在共用同一套调色接线**：全片臂与层组臂都由编译产物携带的作用链/绑定驱动，
  分段逐段合成后再编码；`renderFilm(format: none)` 在层组声明下报 `E_GRADE_LAYERS_REQUIRE_ENCODE`。
  帧序列出口（`--format=png-sequence`）与只交捕获帧的 `renderFrames` 同样拒绝。
- **帧阶段分开记身份**：门禁/指纹/基线仍读捕获帧（冻结口径不变）；编码、交付包帧目录与输出摘要读
  **最终画面帧**，其目录/帧数/逐帧 sha256 写在 `grade-layers.json` 的 `frames` 字段。
  分段路径会把逐段合成结果按整片编号硬链成 `frames/final`，交付包不再指向未调色的捕获帧。
- **等价性未验证**：按层调色后重新合成的画面与单趟直渲的逐像素等价性**尚未测量**；
  本段不声称画面等价，等价性需另做像素比对（含 DOM 文字在透明底上的抗锯齿差异）。
- **层可分离性由宿主输出能力决定，不由 LUT 条数决定**：不切透明时 three 块不透明（renderer `alpha:false`，
  合成趟五个 pass 的 `gl_FragColor` 都写死 alpha 1.0，`post.enabled` 恒为 true，没有能保 alpha 的原生直渲分支），
  画布内非几何像素就是 `color.surface`。两种能力：**统一映射**（同一条 LUT 作用 three 与 backdrop 两个块，
  每个可见像素各调一次，等价整帧调一次；不切捕获，放行，但不声称两者同一表面）；**独立调色**
  （两者各一条不同 LUT）在「两者同时可见」的帧段把 `index.layer-three.html` 切到**透明捕获**
  （`captureAlpha`：`alpha:true`、清屏 alpha 0、无 `scene.background`、合成趟换成末行 alpha = `uScene.a` 的变体；
  正式合成趟字符串不变），three 块只交几何体覆盖、背景归 backdrop 层。互不同时的镜头（满幅 3D 的镜头、
  只有背景的镜头）仍用不透明捕获，成片逐位不变。旧判据 `E_GRADE_LAYERS_NOT_SEPARABLE`（按声明条数判）已废弃。
  只声明 `backdrop` 时保留不透明捕获：调的是铺底容器块，画布内烘入底色不在范围内。
  **透明捕获的分层合成等价性未测量**，不声称与单趟直渲逐像素等价。
  只有静态可证 three 在片长内每一帧都联合盖满画幅（按活动窗口逐段判定）时，单独调 backdrop 才报
  `E_GRADE_LAYERS_OCCLUDED`；证明不足时允许。`layers: ["three"]` 的语义是「three 画布输出（含烘入底色/后效）」，不是「仅几何」。
- **合成输出不复用旧目录**：每次在请求路径旁新建唯一目录（`composited`、`composited-1`…），不递归删除任何已有目录；
  调用方使用返回路径，失败残留不会被当作本次结果。
- **链与绑定不一致直接拒绝**：有绑定无作用链、有层组声明无绑定、声明层未被捕获分别报
  `E_GRADE_LAYERS_CHAIN_MISSING`／`BINDING_MISSING`／`BINDING_INCONSISTENT`／`BINDING_INCOMPLETE`；
  有分层绑定时必须校验产物上的原链（不回算掩盖缺链），无绑定时才回算并拒绝「有声明无绑定」。
- **装配契约 `qpa/1.1.0`**：`camera.plan` 为可选独立相机计划（`unit: "declared-scene-unit"`），
  与镜绑定解算轨同语义同单位，两条都进生产结构记录归并：同帧同值去重，不一致记 `conflicts` 并降级，不择一。
  不写历史兼容路径、不读旧版本；不改变 fingerprint，不放宽重复 ID，记录不外发。未写 `camera.plan` 的装配图行为不变。
- 未声明 1.1.0 资产的工程：不多产页、不打开分层捕获，行为逐字不变。

### 1.0.0 破坏性候选：装配契约成为唯一入口（未发布、未切生产）

候选包升到 `1.0.0-local.15`（主版本显式递增，**没有兼容开关、别名或过渡代码**）。只接受 qpa/1.1.0 装配图：

- 移除 CLI `--project/--stdin` 与 `declare/preflight/probe/render/full` 的 Project 入口、`--components-dir/--primitive` 与项目级原语执行；候选包不再编排发布门禁（装配链只返回 12）。
- 移除作者 raw（`ctx.raw` 与宿主 raw 通道）与宿主元素句柄（`mount` 首参为 null，DOM 组件不得写 `el.innerHTML/textContent`）；DOM 内容改用 `ctx.dom.box/text` 盒子声明。three/pixi 宿主通道保留（设计 `doc/design-3d-and-game.md:884`）。
- 写宿主元素/自建 canvas 的旧组件在候选包中**明确拒绝**（`components/registry/rejected.json`：缺 `dom.declared-tree` 原子，归属 QP1-02/D2）；本轮转换 `shot.blacksilent`、`layout.device-shell`、`effect.pulse` 三枚，随包 18 枚（15 three + 3 DOM），其余 35 枚拒绝。
- 随包携带只读 `SDK.md`、`UPGRADE.md` 与运行时 `DESCRIBE.json`（引擎事实由 `describe()` 导出，不自述复制）。
- 升级：Project JSON 改写为装配图；删除对 `defineProject/compile/render/run` 的导入；不再传项目根/原语旗标。退出码 11/12/20 与 `inspect` 的 0/13/20 不变。

### SDK 新增显式诊断入口 `inspectFilm` 与 CLI `inspect`（不入门禁、不改出片）

`inspectFilm`（`@framegantry/sdk`）与 `framegantry inspect --media <film.mp4>` 读一份**已产出**的成片，给覆盖率、偏离时码、黑场豁免与预设对照。它不在 `run` / `compile` / `renderFrames` / `renderFilm` 的任何路径上：不写帧、不改运行状态、不产生默认提示、不进候选排序或验收条件，报告里没有 pass/block 一类判定字段。体检前后成片的字节、大小与 mtime 不变（`CT-QC-07`）。

口径：长边 320 px、保比例、area 缩放、按真实 PTS 逐帧；覆盖率分母恒为全片时长；98–100% 只作软提示。黑场只在凭证同时对上成片摘要、fps 与整段区间时豁免告警；作者自标（`plan.expectedBlack`）只标注不豁免；豁免不改变分母，也不另报「去黑场覆盖率」。预设对照要求调用方声明 `comparability: 'established'`，否则只报「不可比」。

退出码：`inspect` 体检完成 0、用法错 20、成片不可解码 13。它不是新的 `Entry`，原有入口枚举与 0/10/11/12/20 语义未改。

### 打包的 SDK 现在带 `framegantry` 可执行入口

`src/tooling/scripts/package-sdk.mjs` 除 SDK API bundle 外再产出 CLI bundle，并在生成包的 `package.json` 里声明 `bin.framegantry`：安装后用 `<工程>/node_modules/.bin/framegantry` 即可跑，不需要 postinstall 复制、软链接或仓库源码。bundle 外置 `esbuild`（它的 JS API 不能在被打包的文件里跑），并挂 `require`/`__filename`/`__dirname` 的 CJS 兼容垫片。直接执行判定改为认 `cli/src/index.ts` 后缀或 `realpath(argv[1]) === import.meta.url`，因此 npm bin shim（`.bin/` 下的软链）也能正常进入 `main`。包版本随之升到 `0.1.1-local.8`；这只是候选包，未发布、未切换生产入口。

### 渲染时同时产出内部结构记录（不公开、不进 fingerprint）

候选装配线（`compileAssembly` → `renderFilm`）在产物目录下写 `internal/structure-record.json`（契约 `qps/1.0.0`）：实体与表象表、相机位姿与速度、操作链的声明延迟、合成时刻的绝对帧与分片明细、成片输出摘要与裁剪/PTS 对账。它带四栏（已证实／已声明未证实／未声明／不适用），缺证写 null 与原因，不填 0。

它不是公开 sidecar、不是 `fingerprint.json`、不是捕获凭据，也不是 G30/G31 的证据；唯一的生产消费者是上面的按需体检。缺记录不影响出片与凭据成立，写盘失败也不改变出片结果。生产 `Project` 路径本轮未接入。
### 候选装配图：R2 实体可声明「一实体多表象」（加性字段）

`entities[]` 新增可选 `additionalInstances: string[]`：同一实体在其它镜/段的表象实例。**省略时与旧图逐字等价**，版本线仍是 `qpa/1.1.0`（加性可选字段，不改变任何既有字段的含义与校验）。

约束与拒绝：额外表象必须指向真实实例（`E_ASM_R2_UNBOUND`）、同一实体里不得重复（`E_ASM_R2_APPEARANCE_DUPLICATE`）、同一实例不得被两个实体认领（`E_ASM_R2_INSTANCE_CLAIMED`）；**同名不同实体仍被拒**（`E_ASM_R2_ENTITY_DUPLICATE`，不合并）。额外表象只承载身份，外观 token 仍绑 `instance`。结构记录里同一 `entityId` 会给出多条 `appearances`（各自实例、组件版本、阶段与帧窗），去重实体数仍按实体计。

### 合成期可见性见证（引擎内部，opt-in，不是公开 SDK 面）

新增三段内部能力：`visibilityWitnessVariant`（`@framegantry/compiler`，把目标实例的时间窗推到渲染窗口之外，造只差这一处时间窗的对照图）、`witnessFrames`（`@framegantry/postprocess`，`qpv/1.0.0`，同一帧两版整帧 RGB24 逐像素差）、`applyVisibilityWitness`（`@framegantry/schema/internal`，把见证套到操作链的 `firstVisible`）。

它只在调用方**显式跑过见证**时把 `firstVisible` 从「已声明未证实」变成 `confirmed(composition, frame)`；`compileAssembly` 自己不渲染，生产装配线仍产出「已声明未证实」。窗口缺帧记「不完整曝光窗」不判；整窗差为 0 记「完全遮没／未进入画面／半透明到透不出来，见证区分不开」——**完全遮挡不会被判成首次可见**。不凭边框、深度或子采样。

候选包版本随之升到 `0.1.1-local.12`（仍未发布、未切生产入口）。A03 的三处**加性**变化：装配镜新增可选 `scale`（主体/参照高度、单位、取景比例）与 `view`（方位/俯仰/焦距/滚转），`response` 新增可选 `curve`（linear/ease/expo + gain + cap）与 `binds`；声明了 `curve` 却没有 `scale` 会被 `E_ASM_R4_SCALE_MISSING` 拒绝（旧图只有效果区间的 `response` 不受影响）。声明了 `scale` 的装配线会由镜绑定解出逐帧机位（结构记录 camera 节变 `confirmed/solve`），并在宿主里逐帧应用；没有 `scale` 的图行为不变。随包新增 `shot.scale-flight`（three）：1.0 单位参照杆、速度绑定且封顶的尾迹、被遮挡时的强调色标记；它不设相机，机位由声明决定。

同一轮补了一处加性边界的收口：归属检查只对 `additionalInstances` 生效——两个实体共享同一个主 `instance`、且都省略 `additionalInstances` 的旧图仍可编译；额外表象抢任何实体的既有实例仍被 `E_ASM_R2_INSTANCE_CLAIMED` 拒绝。

### 声明的响应曲线驱动画面（A03 补齐，候选包 `0.1.1-local.13`）

`response` 新增可选 `source`：绑定量取自主体实例的哪一个数值输入（缺省等于 `binds`）。声明了 `curve` 的镜由 `response-track.ts` 解出逐帧响应值，按实例注入宿主页的 `ctx.response`；尾迹长度/不透明度与材质自发光强度、粗糙度偏移都由声明值驱动，组件不再自带封顶常量。绑定源不在主体声明的输入里 → `E_ASM_R4_RESPONSE_SLOT_MISSING`（装配拒绝，退出码 11，不出帧）；没有声明 `curve` 的旧图行为不变。旧的「只是效果区间」的 `response` 仍按原义通过。

同一子路径另增 `auditResponseBinding`：期望长度按 `curve`（kind/gain/cap）算，要求至少一个样本在封顶以下——封顶以下不随声明变报 `E_RESPONSE_TRAIL_FORGED`（伪拖影），封顶以上与 cap 不符报 `E_RESPONSE_TRAIL_NOT_REALIZED`，全部饱和报 `E_RESPONSE_BINDING_NOT_SWEPT`（不冒充通过）；合法封顶饱和不误拒。反例夹具 `tests/fixtures/quality-qp4/forged-trail` 只用于安装态取证，不是随包组件。候选包因这一个私有原子升到 `0.1.1-local.14`。

新增审计 `auditResponseRealization`（`@framegantry/authoring/internal` 私有子路径，不进包根导出）：两个不同 cap 的帧摘要相同、或尾迹长度极差 ≤ 1 px → `E_RESPONSE_UNCHANGED`；实测长度与 `cap × 像素/单位` 超出容差 → `E_RESPONSE_NOT_REALIZED`；没有可扫的声明 → `E_RESPONSE_DECLARATION_NOT_SWEPT`。它只判读数，不重渲、不改出片。

随包的 `shot.scale-flight` 改为响应驱动：尾迹只来自 `ctx.response`，另加一块固定位置的材质响应板（自发光强度、粗糙度随绑定量变化，便于在同一屏幕区域测量），`speed` 输入改为决定本次横穿跨度。**未声明 `curve` 时该组件不再画尾迹**——不拿组件常量顶替声明。仍未发布、未切生产入口。


### 场景层色彩按 v1 映射出帧（three 通道）

three 场景在线性空间整合后统一过一次场景色调映射，再按 sRGB 编码；DOM 与 pixi 仍按 sRGB 恒等，不做场景映射。这条变化会改变所有 three 场景的实际像素（含未启用后处理的直渲路径），同一个线性输入现在有确定的目标输出。算子与参考向量见 [development](development.md) §3.16；这是开发技术基线，不是发布承诺。

同时两点实现前提：场景与泛光的中间渲染目标是半浮点（8 位目标会在映射前夹断高光），three 仍保持 `antialias:false` 与采样格 1，DOM 的 4×4 超采样不变。

### 视频编码显式声明 limited range

`-color_range tv` 写进唯一的编码参数构造点，码流里的 range 从「ffmpeg 默认」变成「已声明」。颜色原色/传递/矩阵三项仍严格来自 `encodeSpec`。已有成片不受影响，新编码的码流只多一个显式标记。

### 资产按 kind 与扩展名判支持，脚本类内容在规划期拒绝

编译期的资产规划新增支持表：`model/scene/model-doc/animation/character/timeline/camera-plan/palette` 只按数据解释，`texture/environment/audio/font` 按媒体加载（字体按真实字体文件接入，不再要求声明或许可），`other` 是不分类，只走通用判据（哈希/大小/脚本），不因未分类被拒。带 `<script`／`javascript:`（ASCII 大小写不敏感）／带引号的内联事件处理器的资产、声明 `extensionsRequired` 的 glTF、kind 与扩展名不自洽的条目都会在渲染前以 `E_ASSET_UNSUPPORTED` / `E_ASSET_UNDECLARED` 拒绝，不再拷到工作目录后才发现。用非 `texture` kind 指向图片的清单需要改正。

### 分段续渲的合并日志包含全部段

`renderArtifact` 分片续渲后，`hyperframes.log` 现在按段明细合并每一段的日志（续用段也带自己的段日志），不再只含最后渲染的那几段；续用段找不到日志时在返回值的 `reusedWithoutLog` 里报出段号，而不是让日志判据看到一段缺失的证据。日志类判据此前可能在续渲场景下因证据缺失而读到空。

### 调色与曝光窗为内部能力，无公开开关

LUT 调色（`fglut/1.0.0`，sRGB 域、full range）与逐帧曝光窗只在引擎内部可用：前者需要声明作用层（scene 或 film 含显示参考层），后者默认关闭且未获授权时直接拒绝。SDK/CLI 目前没有对应参数，公开面在后续阶段自述。

### 捕获接纳需要编译凭据（候选装配线）

`compile` / `compileAssembly` 产出的 BuildArtifact 现在带一枚不透明捕获凭据（不可枚举字段，不进 fingerprint / run-manifest）。`renderArtifact` 在接纳时重算约束、组件 bundle、vendor、资产字节与宿主页摘要，任一不符即抛 `RefuseError`：`E_CAPTURE_CREDENTIAL_ABSENT`（产物不是本仓库编译产出）或 `E_CAPTURE_CREDENTIAL_MISMATCH`（编译后被替换）。该拒绝不是门禁裁决，`--force` / waiver 不能放行。分段续渲的段元数据新增 `credentialDigest`，缺该字段的旧段不续用（重渲该段，不把来历不明的帧当成功）。既有产物需重新编译后再捕获。

### CLI 新增 `--assembly`（候选装配图）

`framegantry <render|preflight> --assembly <file>` 读取独立版本线 `qpa/1.1.0` 的装配图，经生产 resolver 编译并（render 时）捕获。图不可解释返回 11（F3，`reason` 为 `E_ASM_*`，带阶段/组件版本/声明指针），旗标互斥或输入不是 JSON 返回 20；成功也只返回 12（候选链不跑发布门禁，不产出发布合格结论）。该开关与 `--project`/`--stdin`、`--components-dir`/`--primitive`、`--range`/`--segments` 互斥。生产入口与退出码语义未改。

### SDK 本地 tarball 直接使用随包组件与主题

SDK 根据自身安装位置解析包内 `components/`，外部工程不再需要手工复制内置组件。工程自己的 `components/` 与主题文件优先；缺失的组件或主题由包内内容补充。工程目录没有 `packages/engine` 源码也可调用 SDK 流程。该说明是本地包行为记录，不表示仓库已对外发布。

### 栅格通道增加连续材质合成

组件可在 mount 期使用 `opts.authoring.solve.ribbon(scene)` 把具名锚点、宽度曲线和相对附着位置展开为轮廓。已有 raster 通道的组件可通过 `opts.raster.compositeMaterials(scene)` 合成色标、遮罩、开口、定向补光和接触阴影，并通过 `opts.raster.inspectMaterials(scene, layerId)` 检查指定层的可见覆盖贡献。详见 [development](development.md) §3.13.1。

### 阶段实现归位至 engine owner，SDK 根仅保留流程入口

S1–S9 的归一化、解析与计划、gate 映射、分段策略/渲染、编码、作者文档解析、PlayDoc 装配和颜色 token 转换由对应 engine 包拥有。SDK 根不再暴露这些内部阶段 helper，也不再转发 `encodeFrames`；使用方应调用 SDK 高层流程入口。`RunManifest` 与 `OutputArtifact` 等跨层契约仍归 schema。`checkDoc` / `assertDoc` 的唯一用户入口归 SDK；`@framegantry/authoring` 不再额外导出 `checkDoc`。

### 移除遗留的确定性原语转发与 authoring 类型别名

`@framegantry/compiler` 不再导出 `det.*` 的转发符号；调用方应从 `@framegantry/det` 导入确定性函数。`@framegantry/authoring` 不再导出 `MotionDoc` 别名，运动求解入参类型为 `MotionDocLike`。这两项均移除旧入口，不提供过渡别名。

### Project timeline 节点支持 rect

Project 的 `timeline[]` 节点可选声明 `rect: { x, y, w, h }`，以合成画幅像素定位实例；该值传入对应 RenderPlan 组件并供栅格面板解析。旧项目不需要迁移数据，缺省仍按整帧渲染；SDK 契约版本由 0.2.0 升至 0.3.0。

### ModelDoc 工具名单缺省时 fail-closed

`ModelDoc.tool` 现在必须属于注入的 authoring 工具名单。`createModelDoc()` 未收到 `toolNames` 时名单为空，因此任何已声明的 `tool` 都会在 `validate` / `build` 阶段以 `E_MODEL_TOOL_UNKNOWN` 拒绝；不含 `tool` 的 ModelDoc 不受影响。编译宿主会注入 authoring 派生名单；直接调用者如需使用 `tool`，必须显式提供名单，或删除该字段。

这项变化只闭合名称校验，不执行 `params` 中声明的求解工具。此前未注入名单时可接受未知工具名的调用方，需要按上述规则调整。此说明尚未发布。
