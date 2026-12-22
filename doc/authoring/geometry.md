# 造型求解与运动

[求解入口](../../packages/engine/authoring/src/index.ts) 提供几何、明暗、骨架、排版和运动能力。Node 脚本可直接导入下表的四个组合函数。组件则在 `mount(state,ctx)` 通过 `ctx.authoring.solve` 构造数据或生成采样表，绘制期按帧执行只读查询。输出按调用方指定的设计空间解释，不能把归一化坐标直接当作屏幕像素。

## 如何选求解器

已知分枝关系时，用[连杆树](../../packages/engine/authoring/src/linkage/index.ts)声明父段、长度和相对角。不同输出可以消费同一段几何结果。改动局部角度时，未参与的分枝保持不变。

已知两段长度和接触位置时，用[接触点绑定](illustration.md#附着与局部变形)。求解器先扣除手掌或工具的定向偏移，复用 `linkage.ik` 计算关节，再用同一段的轴向和长度生成轮廓、浮雕与附着截面。固定关节长度可以避免为了够到目标而拉伸部件，但无法保证相邻轮廓自动拼合。铰链可用一个跨接缝的子件，分成两片会让局部高光在中心重启。

同一承托面跨多个组的起伏用 `surfaceWaves` 声明。求解器将高度和一阶偏导叠加到承托面，轮廓投影按波的二阶导数上界细分。材质的 `coats[].waves` 可独立使用，栅格阶段根据截面和逆投影的局部导数估算屏幕频率，分别衰减过密的纹理。

沿折线附着时，位置按轮廓两侧的实际截面插值。朝向取相邻节点中线切向的线性插值，在节点用两侧差分，端点用单侧差分。这样子件经过节点时不会整段切换方向。方向用于展开下一层附着。

需要多次改变弯曲方向时，用 `spine` 沿主体横移截面。两侧和表面带一起移动，附着位置取变形后的截面。若多个独立组需要在同一个方向收拢，用 `regions` 在间距校正前共同调节实例形状。栅格阶段将采样点逆投影到局部截面，再按照 `coats` 的纵横权重顺序混色。

二维部件的局部分布、变宽截面和沿父件的附着见[二维部件结构](illustration.md#从结构到静帧)。求解阶段先在承托坐标内采样父件两侧和高度，展开子组后统一投影。遮挡按深度计算，组的引用顺序只决定谁能作为父件。局部纹带在栅格阶段按部件截面取样。

| solver | 顺序 | 来源 |
|---|---|---|
| `shapeSolve` | 部件轮廓 → 色阶对账 → 图层按 `order` 稳定排序 → 单元并集 → 逐格归属（后写覆盖先写） | `form.*` / `cel.*` |
| `cameraSolve` | 按 `span` 选镜 → ease 映射弧长 `s` → 位姿（`camera.path` 或 `camera.rig`）→ `dof` 校验 | `camera.*` |
| `stageAssemble` | 构件盒体 → 阵列变换 → 材质档 → 灯光骨架 | `geo.*` / `material.*` / `light.rig` |
| `motionSolve` | 节拍吸附 → 曲线求值 → 弹簧叠加；查询不做最终写入裁剪 | `anim.*` |

`MotionDoc` 的关键帧仍只接受 0–1。引擎查询按当前项目时钟取样：`step` 在下一关键帧前保持原值，`smooth` 使用原生不过冲单调曲线，两端保持端点值后再按原规则叠加显式弹簧。目标名是调用方的槽名，不定义单位、透明度、坐标轴或空间朝向。

`StageDoc.instances`、`stageAssemble` 和 `geo.array` 使用同一阵列输入。`count` 为正整数，`origin` 默认为 `[0, 0, 0]`。默认线性阵列需要三维 `step`。环形阵列例如 `{"kind":"ring","count":6,"radius":3}` 在 XZ 平面等角分布，要求正半径，可省略 `step`。

## 版式、文字与数据图形

挂载时把空间约束交给[`ctx.authoring.solve.layout`](../../packages/engine/authoring/src/geometry/layout.ts)，输入容器、边距、间隔和各区域的尺寸、优先级与对齐方式。输出区分已定位区域和 `overflow`；后者包含区域 ID、轴、需要及实际可用尺寸。横竖画幅各按自己的空间重新求解，不在原方案上整体取整缩放。

文字先以加载的字体资产送入[`ctx.authoring.solve.typography`](../../packages/engine/authoring/src/typography/prepare.ts)，再用返回的行框作为区域尺寸，用同一次整形的轮廓绘制。字体资产需给出身份、内容摘要和字节，不传自制轮廓冒充字形。缺字或无法可靠关联文字簇时报错，不退回固定字宽。绘制同一字形的多环时，原生矢量 `path.fillRule` 应传入整形结果的规则（如 `nonzero`）；省略仍用原有 `evenodd`。SVG 路径和带图层效果的 Canvas 使用同一规则，孔洞或同向重叠环不会因后端不同而换义。数值图用 [数值图计算 `scaleSeries`](../../packages/engine/authoring/src/geometry/scale.ts) 得到一致的基线和点位；`null` 留空，负值与零不同，检测到的标签冲突单独报告。

## 成员与参数速查

[生成目录](../../packages/engine/authoring/catalog.json)记录下表的成员、参数、默认值和错误。脚本导入 `{ authoring }` 后按完整键访问，如 `authoring['form.boolean']`。表中无前缀的错误名省略 `E_AUTHORING_`，已带 `E_` 的保留原名。

| 成员 | 子目录 | 默认值 | 主要具名错误 |
|---|---|---|---|
| `anchor.route` | geometry | — | ANCHOR_PANEL / ANCHOR_FRACTION / ANCHOR_EDGE / ANCHOR_ROUTE |
| `form.path` | geometry | tolerance 0.25；closed false | PATH_INPUT / PATH_CMD / PATH_EMPTY / PATH_TOLERANCE / PATH_SUBPATH / PATH_SEGMENTS |
| `form.offset` | geometry | join miter；miterLimit 4 | OFFSET_INPUT / OFFSET_DELTA / OFFSET_JOIN / OFFSET_MITER / OFFSET_PROFILE / OFFSET_DEGENERATE / OFFSET_SPIKE / OFFSET_WIDTH / OFFSET_ROLE |
| `form.boolean` | geometry | — | BOOL_INPUT / BOOL_OP / BOOL_DEGENERATE / BOOL_UNRESOLVED |
| `form.mirror` | geometry | count 1；step [0,0]；at 0 | MIRROR_INPUT / MIRROR_AXIS / MIRROR_COUNT / MIRROR_STEP |
| `form.measure` | geometry | — | MEASURE_INPUT / MEASURE_DEGENERATE |
| `path.spline` | geometry | tension 0.5；segments 12；fit.maxAnchors 32；fit.snap.cell 1 | SPLINE_INPUT / SPLINE_CONTOUR / SPLINE_ANCHORS / SPLINE_TENSION / SPLINE_SEGMENTS / SNAP_CELL / SNAP_DEGENERATE |
| `path.at` | geometry | 必填 s，显式张力时每段默认细分 12 次 | PATH_S / PATH_INPUT / PATH_DEGENERATE / SPLINE_TENSION / SPLINE_SEGMENTS |
| `geo.module` | geometry | grid {cols:1,rows:1,spacing:[0,0]}；openings [] | MODULE_INPUT / MODULE_KIND / MODULE_PARAMS / MODULE_GRID |
| `geo.array` | geometry | kind linear；origin [0,0,0] | ARRAY_INPUT / ARRAY_COUNT / ARRAY_STEP / ARRAY_ORIGIN / ARRAY_KIND / ARRAY_RADIUS |
| `geo.scatter` | geometry | avoid [] | SCATTER_INPUT / SCATTER_COUNT / SCATTER_SEED / SCATTER_REGION / SCATTER_AVOID / SCATTER_BUDGET |
| `cel.ramp` | shading | curve linear | RAMP_INPUT / RAMP_ROLE / RAMP_LEVELS / RAMP_CURVE |
| `cel.shade` | shading | light {dir:[0,−1],intensity:1,ambient:0.2}；baseLevel 0.35；step 1 | SHADE_INPUT / SHADE_RAMP / SHADE_REGION / SHADE_SAMPLE / SHADE_LIGHT / SHADE_BASE / SHADE_STEP / SHADE_HIGHLIGHT / SHADE_GRADIENT / SHADE_ALT / SHADE_FIELD |
| `palette.ramp` | shading | space rgb | PALETTE_INPUT / PALETTE_DERIVE / PALETTE_STEPS / PALETTE_SAMPLES / PALETTE_SPACE / PALETTE_STOPS / PALETTE_AXIS / PALETTE_REGION / COLOR_HEX |
| `palette.lock` | shading | — | LOCK_INPUT / PALETTE_EMPTY / PALETTE_LIMIT / COLOR_HEX |
| `material.grade` | shading | roughness 0.6；metalness 0 | MATERIAL_INPUT / MATERIAL_GRADE / MATERIAL_BASE / MATERIAL_RANGE |
| `material.surface` | shading | samples 16 | SURFACE_INPUT / SURFACE_NOISE / SURFACE_SCALE / SURFACE_AMOUNT / SURFACE_SEED / SURFACE_SAMPLES |
| `light.rig` | shading | key/fill/rim/ambient 均为 null（= 用 kind 预设） | LIGHT_INPUT / LIGHT_KIND / LIGHT_DIR / LIGHT_INTENSITY |
| `linkage.rig` | linkage | 必填 segments，无默认拓扑 | RIG_INPUT / RIG_PARENT |
| `linkage.fk` | linkage | angles {}，root [0,0] | FK_INPUT / FK_JOINT / FK_ANGLE / RIG_INPUT / RIG_PARENT |
| `linkage.ik` | linkage | poleHint null（= 解算器选边） | IK_INPUT / IK_TARGET / IK_LENGTH |
| `linkage.attach` | linkage | offset [0,0]；rotation 0 | ATTACH_INPUT / ATTACH_JOINT / ATTACH_OFFSET / ATTACH_ROTATION |
| `type.metrics` | typography | 输入字体整形结果，无默认字体 | E_DOMAIN_2D_FONT_MISSING |
| `type.layout` | typography | 输入整形结果与画幅，无默认值 | E_DOMAIN_2D_FONT_MISSING / LAYOUT_BLOCK |
| `type.mask` | typography | 输入字形轮廓与揭示进度 | TYPE_MASK_INPUT / TYPE_PROGRESS |
| `camera.rig` | motion | fov 35；roll 0 | CAMERA_INPUT / CAMERA_KIND / CAMERA_TARGET / CAMERA_DISTANCE / CAMERA_FOV / CAMERA_ROLL |
| `camera.path` | motion | spline.tension 0.5；from 0；to 1；segments 12；roll 0 | CAMERA_INPUT / CAMERA_SPLINE / CAMERA_RANGE / CAMERA_S / CAMERA_LOOKAT |
| `camera.match` | motion | — | CAMERA_MATCH |
| `camera.dof` | motion | — | DOF_INPUT / DOF_FOCUS / DOF_APERTURE / DOF_RANGE |
| `anim.key` | motion | interp linear | ANIM_INPUT / ANIM_KEYS / ANIM_INTERP / ANIM_AT |
| `anim.curve` | motion | tension 0.5 | CURVE_INPUT / CURVE_POINTS / ANIM_KIND / CURVE_T / CURVE_TENSION |
| `anim.stagger` | motion | curve linear | STAGGER_INPUT / STAGGER_COUNT / STAGGER_INDEX / STAGGER_STEP / STAGGER_CURVE |

[脚本运动入口](../../packages/engine/authoring/src/motion/index.ts)还在 `authoring` 上提供 `doc.character`、`doc.timeline`、`doc.camera` 和 `doc.subject` 四个键。前三项处理角色、时间线和机位文档。最后一项检查调用方提供的粗采与细采记录，返回 `pass`、`fail` 或 `needs-evidence`，不会自行渲染。组件的[运动准备和查询](motion-sampling.md)通过宿主注入。

## 运行约束

[`form.boolean`](../../packages/engine/authoring/src/geometry/boolean.ts) 接收两个简单闭合轮廓，坐标须有限。输出省略重复终点，外环为正有向面积，孔为负。交集可能分成多块，并集也可能围出孔，因此面积要按方向相加。不要依赖输入环的起点或冗余共线点被保留。字形的 [`type.mask`](../../packages/engine/authoring/src/typography/type.ts) 则逐环裁剪，按每个字形的非零绕数计算覆盖面积。

调用方直接用 [`@framegantry/authoring`](../../packages/engine/authoring/src/index.ts) 的 `authoring` 和组合求解器准备数据。只读采样不能推进世界；近似求解要保留误差与内存预算，见[求解等级](../../packages/engine/authoring/src/levels.ts)。路径验证至少覆盖端点、退化段和等速移动。跨镜头响应不应把上个镜头末帧当作本镜头的速度来源。

## 单画布锚点遮挡

[三维场景绑定](../../packages/engine/scene3d/src/vendor-entry.ts)的 `projectOpaqueAnchor` 使用提交后的相机、完整 Three 场景及同次主绘制的证据。`screenProjection` 身份携带视图和源秒。只有满足条件时才能将结果判成可见或遮挡；缺证据返回 `unknown`，不能当作无遮挡。

当前覆盖稳定唯一名称、完整绘制三角形的普通网格及明确的不透明写深度材质；不承诺骨骼、形变、透明、线框、跨画布或任意后处理像素的证明。静态普通网格或有唯一名称的原生 Group 可通过 `observeOpaqueMesh` 登记。组跟踪使用同次主视图实际绘制的已登记子网格；出现重名或新出现但未登记的已绘制子网格时返回未知。首次有效上传之前没有证明。更改已采用的缓冲会使索引失效，必须使用新几何重新登记。局部滤镜会改变实像时，原始主附件不能冒充最终像素见证；详见[渲染适配器的取证边界](../rendering/compositing.md#视图遮挡查证)。

[返回文档目录](../README.md)
