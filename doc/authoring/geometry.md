# 造型求解与运动

[求解入口](../../packages/engine/authoring/src/index.ts) 提供几何、明暗、骨架、排版和运动能力。装配期可以构造数据或生成采样表，绘制期按帧执行只读查询。输出按调用方指定的设计空间解释，不能把归一化坐标直接当作屏幕像素。

## 如何选求解器

| solver | 顺序 | 来源 |
|---|---|---|
| `shapeSolve` | 部件轮廓 → 色阶对账 → 图层按 `order` 稳定排序 → 单元并集 → 逐格归属（后写覆盖先写） | `form.*` / `cel.*` |
| `cameraSolve` | 按 `span` 选镜 → ease 映射弧长 `s` → 位姿（`camera.path` 或 `camera.rig`）→ `dof` 校验 | `camera.*` |
| `stageAssemble` | 构件盒体 → 阵列变换 → 材质档 → 灯光骨架 | `geo.*` / `material.*` / `light.rig` |
| `motionSolve` | 节拍吸附 → 曲线求值 → 弹簧叠加 → 值域裁剪（顺序变了结果就变） | `anim.*` |

`StageDoc.instances`、`stageAssemble` 和 `geo.array` 使用同一阵列输入。`count` 为正整数，`origin` 默认为 `[0, 0, 0]`。默认线性阵列需要三维 `step`。环形阵列例如 `{"kind":"ring","count":6,"radius":3}` 在 XZ 平面等角分布，要求正半径，可省略 `step`。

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
| `figure.rig` | figure | height 7；headRatio 1/7；shoulder 0.24；arm 0.18；leg 0.47 | RIG_INPUT / RIG_UNITS / RIG_PROPORTION |
| `figure.fk` | figure | angles {} | FK_INPUT / FK_RIG / FK_JOINT / FK_ANGLE |
| `figure.ik` | figure | poleHint null（= 解算器选边） | IK_INPUT / IK_TARGET / IK_LENGTH |
| `figure.attach` | figure | offset [0,0]；rotation 0 | ATTACH_INPUT / ATTACH_JOINT / ATTACH_OFFSET / ATTACH_ROTATION |
| `type.metrics` | typography | weight 400；vertical false | TYPE_INPUT / TYPE_TEXT / TYPE_SCALE / TYPE_FAMILY / TYPE_WEIGHT |
| `type.layout` | typography | tracking 0；leading 1.4；vertical false；punctuateSqueeze false | LAYOUT_INPUT / TYPE_TEXT / LAYOUT_BLOCK / LAYOUT_TRACKING / LAYOUT_LEADING |
| `type.mask` | typography | progress 0 | TYPE_MASK_INPUT / TYPE_TEXT / TYPE_PROGRESS |
| `camera.rig` | motion | fov 35；roll 0 | CAMERA_INPUT / CAMERA_KIND / CAMERA_TARGET / CAMERA_DISTANCE / CAMERA_FOV / CAMERA_ROLL |
| `camera.path` | motion | spline.tension 0.5；from 0；to 1；segments 12；roll 0 | CAMERA_INPUT / CAMERA_SPLINE / CAMERA_RANGE / CAMERA_S / CAMERA_LOOKAT |
| `camera.match` | motion | — | CAMERA_MATCH |
| `camera.dof` | motion | — | DOF_INPUT / DOF_FOCUS / DOF_APERTURE / DOF_RANGE |
| `anim.key` | motion | interp linear | ANIM_INPUT / ANIM_KEYS / ANIM_INTERP / ANIM_AT |
| `anim.curve` | motion | tension 0.5 | CURVE_INPUT / CURVE_POINTS / ANIM_KIND / CURVE_T / CURVE_TENSION |
| `anim.stagger` | motion | curve linear | STAGGER_INPUT / STAGGER_COUNT / STAGGER_INDEX / STAGGER_STEP / STAGGER_CURVE |

## 运行约束

一次性求解放在 `opts.authoring`，绘制时从 `ctx.authoring` 查询。近似求解须说明误差，预计算须遵守内存和采样预算。具体限制见 [求解等级](../../packages/engine/authoring/src/levels.ts)。路径采样要验证端点、退化段和等速移动。跨镜头响应不应把上个镜头的末帧当作本镜头的初始速度。

[返回文档目录](../README.md)
