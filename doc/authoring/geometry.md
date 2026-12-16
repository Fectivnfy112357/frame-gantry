# 造型求解与运动

[求解入口](../../packages/engine/authoring/src/index.ts) 提供几何、明暗、骨架、排版和运动能力。装配期可以构造数据或生成采样表，绘制期按帧执行只读查询。输出按调用方指定的设计空间解释，不能把归一化坐标直接当作屏幕像素。

## 如何选求解器

已知分枝关系时，用[连杆树](../../packages/sdk/api/docs/assembly-sdk.md#让部件沿分枝生长或转动)声明父段、长度和相对角。静帧和组件都会从同一段结果生成几何。改动局部角度时，未参与的分枝保持不变。

已知两段长度和接触位置时，用[接触点绑定](../../packages/sdk/api/docs/assembly-sdk.md#让关节部件跟随接触点)。求解器先扣除手掌或工具的定向偏移，复用 `linkage.ik` 计算关节，再用同一段的轴向和长度生成轮廓、浮雕与附着截面。固定关节长度可以避免为了够到目标而拉伸部件，但无法保证相邻轮廓自动拼合。铰链可用一个跨接缝的子件，分成两片会让局部高光在中心重启。

同一承托面跨多个组的起伏用 `surfaceWaves` 声明。求解器将高度和一阶偏导叠加到承托面，轮廓投影按波的二阶导数上界细分。材质的 `coats[].waves` 可独立使用，栅格阶段根据截面和逆投影的局部导数估算屏幕频率，分别衰减过密的纹理。

沿折线附着时，位置按轮廓两侧的实际截面插值。朝向取相邻节点中线切向的线性插值，在节点用两侧差分，端点用单侧差分。这样子件经过节点时不会整段切换方向。方向用于展开下一层附着。

需要多次改变弯曲方向时，用 `spine` 沿主体横移截面。两侧和表面带一起移动，附着位置取变形后的截面。若多个独立组需要在同一个方向收拢，用 `regions` 在间距校正前共同调节实例形状。栅格阶段将采样点逆投影到局部截面，再按照 `coats` 的纵横权重顺序混色。

二维部件的局部分布、变宽截面和沿父件的附着见[装配二维部件图案](../../packages/sdk/api/docs/assembly-sdk.md#装配二维部件图案)。求解阶段先在承托坐标内采样父件两侧和高度，展开子组后统一投影。遮挡按深度计算，组的引用顺序只决定谁能作为父件。局部纹带在栅格阶段按部件截面取样。

| solver | 顺序 | 来源 |
|---|---|---|
| `shapeSolve` | 部件轮廓 → 色阶对账 → 图层按 `order` 稳定排序 → 单元并集 → 逐格归属（后写覆盖先写） | `form.*` / `cel.*` |
| `cameraSolve` | 按 `span` 选镜 → ease 映射弧长 `s` → 位姿（`camera.path` 或 `camera.rig`）→ `dof` 校验 | `camera.*` |
| `stageAssemble` | 构件盒体 → 阵列变换 → 材质档 → 灯光骨架 | `geo.*` / `material.*` / `light.rig` |
| `motionSolve` | 节拍吸附 → 曲线求值 → 弹簧叠加 → 值域裁剪（顺序变了结果就变） | `anim.*` |

`StageDoc.instances`、`stageAssemble` 和 `geo.array` 使用同一阵列输入。`count` 为正整数，`origin` 默认为 `[0, 0, 0]`。默认线性阵列需要三维 `step`。环形阵列例如 `{"kind":"ring","count":6,"radius":3}` 在 XZ 平面等角分布，要求正半径，可省略 `step`。

## 版式、文字与数据图形

挂载期把空间约束交给 `opts.authoring.solve.layout`，输入容器、边距、间隔和各区域的尺寸、优先级与对齐方式。输出区分已定位区域和 `overflow`；后者包含区域 ID、轴、需要及实际可用尺寸。横竖画幅各按自己的空间重新求解，不在原方案上整体取整缩放。

文字先以加载的字体资产送入 `opts.authoring.solve.typography`，再用返回的行框作为区域尺寸，用同一次整形的轮廓绘制。字体资产需给出身份、内容摘要和字节，不传自制轮廓冒充字形。缺字或无法可靠关联文字簇时报错，不退回固定字宽。数值图用 `opts.authoring.solve.scaleSeries` 得到一致的基线和点位；`null` 留空，负值与零不同，检测到的标签冲突单独报告。

## 成员与参数速查

下表中的错误名省略 `E_AUTHORING_` 前缀。更改参数范围时同时核对 [能力目录实现](../../packages/engine/authoring/src/catalog.ts)。

| 成员 | 子目录 | 默认值 | 主要具名错误 |
|---|---|---|---|
| `anchor.route` | geometry | — | ANCHOR_PANEL / ANCHOR_FRACTION / ANCHOR_EDGE / ANCHOR_ROUTE |
| `form.path` | geometry | tolerance 0.25；closed false | PATH_INPUT / PATH_CMD / PATH_EMPTY / PATH_TOLERANCE / PATH_SUBPATH / PATH_SEGMENTS |
| `form.offset` | geometry | join miter；miterLimit 4 | OFFSET_INPUT / OFFSET_DELTA / OFFSET_JOIN / OFFSET_MITER / OFFSET_PROFILE / OFFSET_DEGENERATE / OFFSET_SPIKE / OFFSET_WIDTH / OFFSET_ROLE |
| `form.boolean` | geometry | — | BOOL_INPUT / BOOL_OP / BOOL_DEGENERATE / BOOL_UNRESOLVED |
| `form.mirror` | geometry | count 1；step [0,0]；at 0 | MIRROR_INPUT / MIRROR_AXIS / MIRROR_COUNT / MIRROR_STEP |
| `form.measure` | geometry | — | MEASURE_INPUT / MEASURE_DEGENERATE |
| `path.spline` | geometry | tension 0.5；segments 12；fit.maxAnchors 32；fit.snap.cell 1 | SPLINE_INPUT / SPLINE_CONTOUR / SPLINE_ANCHORS / SPLINE_TENSION / SPLINE_SEGMENTS / SNAP_CELL / SNAP_DEGENERATE |
| `path.at` | geometry | s 0 | PATH_S / PATH_INPUT / PATH_DEGENERATE |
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

## 运行约束

文字在挂载期通过 `opts.authoring.solve.typography` 使用实际字体资产，得到字形行盒和轮廓。输入指定字体字节与其资产摘要、文字、字号、方向和轮廓误差容限；缺字体或字形时拒绝。测量和文字揭示复用这一份整形结果，不通过比例表估宽，也不另画字形。

一次性求解放在 `opts.authoring`，绘制时从 `ctx.authoring` 查询。近似求解须说明误差，预计算须遵守内存和采样预算。具体限制见 [求解等级](../../packages/engine/authoring/src/levels.ts)。路径采样要验证端点、退化段和等速移动。跨镜头响应不应把上个镜头的末帧当作本镜头的初始速度。

## 单画布锚点遮挡

在 Three 组件的 `opts.domain.publish` 中声明 `screenProjection` 输出，在其 `sample(seconds)` 内调用 `opts.scene3d.projectOpaqueAnchor(worldPoint, viewport, identity)`。依赖组件在宿主锁定生产者的本帧机位后读取结果，再用 `screenLabel` 的 `requireVisible: true` 决定是否绘制。透视、正交和裁剪均以宿主提交的机位为准。不要在组件绘制前自行按组件相机判断。

检查对象来自宿主绑定的完整 Three 场景，不接受自选遮挡物列表。此查询只证明单画布中从机位到锚点的射线关系；不包括跨画布图层、透明、线框、骨骼、形变等一般情况。要提供可验证遮挡，使用具有稳定唯一名称、禁用视锥裁剪、完整绘制三角形的普通网格，以及简单不透明且写深度的基础材质。遇到未覆盖的渲染特性返回 `unknown`，不能把它当作无遮挡。

可选地，在挂载时将静态网格加入 `opts.scene`，再调用 `opts.scene3d.observeOpaqueMesh(mesh)`。首个可确认上传前没有索引证明，读为 `unknown`。确认上传后，机位和刚体变换不重建局部索引；仍会比对原缓冲区的身份、版本及内容。编辑缓冲区会使该网格退回 `unknown`。要重新提供索引证明，用新的几何和缓冲区替换，再在首次绘制前重新登记。索引不是实时形变路径。

可复用的[场景组件](../../tests/fixtures/opaque-anchor/shot.ts)与[标注组件](../../tests/fixtures/opaque-anchor/label.ts)展示了遮挡、标注显示、透明材质和未上传修改的区别。

[返回文档目录](../README.md)
