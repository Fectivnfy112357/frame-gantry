# 引擎调用与排错

完整参数见[客户端 API 调用手册](../reference/client-api.md)。先从仓库根按 [package.json](../../package.json) 安装依赖（`npm ci`），准备可运行的 HyperFrames 浏览器、WebGL、FFmpeg 与 ffprobe。只想检查编译和凭据可运行[装配测试](testing.md#如何写回归)。

## 从空工程画一个运动物体

把[单机位示例](world-example.mjs)复制到工作区下的空目录。下面的命令从引擎仓库根开始。脚本从新工程根运行，首个参数指定工具链根。它写入外部组件、清单、装配和主题，调用包根导出的编译、捕获和封装入口。准备本机图形、捕获与编码环境。每次启动使用新目录，以免覆盖已有输入。

```bash
engine="$(pwd)"
mkdir -p out/scene
project="$(mktemp -d "$engine/out/scene/slider-XXXXXX")"
cp doc/guides/world-example.mjs "$project/"
cd "$project"
node --experimental-strip-types world-example.mjs "$engine"
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,nb_frames,avg_frame_rate output/slide.mp4
cd "$engine"
```

成功时脚本打印 `runId`、`count: 24` 与视频路径。`output/slide.mp4` 应为 320×180、24 fps、24 帧。用 `"$project/output"` 和该次运行编号[回查世界样本](world.md#检查读取和声音)。

滑块从左向右运动，白色方点跟随滑块中心。第 13 张 PNG 对应输出帧 12、源秒 0.5、世界位置 `[0,1,0]`，投影在 `[160,90]`。相机用 `ctx.scene3d.direct` 指定固定位置。三维组件用 `ctx.domain.publish` 发布中心点投影，标注组件挂载时用 `ctx.results.bind` 绑定，在 `drawAt` 中用 `ctx.results.read` 读取已锁定视图的结果。投影点本身不证明无遮挡。

需要在运行后查某次静态射线时，在网格加入本实例场景后挂载
`ctx.scene3d.geom.query([{surfaceId:'panel',mesh}],{record:'item',units:'m'})`。在同一帧 `world.read('item')` 返回唯一一次播放后调用返回对象的 `ray({origin,direction,maxDistance},'panel')`。参数按世界米制填写，方向可不归一。双面求交按距离、表面名和原始三角形序号排序。只有完整检查后的空数组表示未命中。事后回查需要该次调用的记录，改射线不复用旧结果。换代、实例外的网格、变形着色器和未登记单位会使记录失败。仅做现场查询时沿用原有单参数入口。

扩展到多机位时，`domain.publish` 的窗口用工程秒，`sample(seconds)` 接收实例局部秒。视口优先使用设计布局的宽高，其次使用 `ctx.rect`，无矩形时取 `ctx.composition`。若组件声明了本地提示音资产，世界选项用 `sounds` 指定轨道、对象、表面、资产逻辑路径与增益。封装时将 `result.audioTracks` 原样传给 `postprocess`，`audio` 传 `null`，在编码规格副本上选 `streamLayout: 'video+audio'`。默认的 `video` 只封装画面。有预定落点仍需解码成片核对实响。

## 贴坡运动与形变查询

在三维组件挂载时，用 `ctx.scene3d.geom.surface({surfaceId,units:'m',source,material})` 创建并登记静态面。父节点可用 `parent` 指定。`source` 取以下一种。

| 来源 | 输入 | 读数与限制 |
| --- | --- | --- |
| `elevation` | `kind`、`order:'z-x'`、`origin:[x,z]`、`size:[w,d]`、`datum`、`segments:n` 和 `samples` 等于 `(n+1)²` 个相对高度 | 每轴 8 到 256 格，X 先变，Y 向上。选填 `controls` 指定 `{x,z,height}`，`colorRange` 生成顶点属性 `elevationRatio`。局部 `heightAt(x,z)` 双线性夹边，支撑按实际三角面求交 |
| `triangles` | `kind`、展平的 `position`，可选 `index`、`normal`、`uv`、`tangent`、`groups`、`drawRange` | 点、索引、材质槽和绘制范围须能形成有效三角面。无顶点法线时按实际网格生成 |
| `mounted` | `kind` 和已加入本场景的 `mesh` | 省略外层 `material` 和 `parent`，沿用原始绘制对象。禁止重复登记 |

外层的 `anchors` 把名称映射到局部点，挂载结果的 `anchor(name)` 返回世界点。`expectedSignature` 可核对一次准备得到的 `signature`。改变静态源、有效面或变换要重新挂载。支撑射线越界返回空，歧义要点名目标。原场景文档的种子地形入口不变。

贴坡滑轨用 [supportSlide](../../packages/engine/scene3d/src/geometry/support-slide.ts)。生产者挂载 `geom.supportSlide({surface,route,reader,carriage,joint,axis,tip,range,rayHeight,maxDistance,tolerance,follow,archive:true})`。轨迹用 `geom.route`，父节点 `carriage` 沿轨移动，直接子节点 `joint` 沿父坐标轴 `axis` 滑动，`tip` 是关节局部接触点。跟拍可传 `follow:{camera:ctx.camera,distance:4,height:1}`。每帧给返回值的 `at` 传入 `ctx.world.read(reader)` 返回的唯一原样本。另一机位声明世界读取端 `support:true`，绑定时加 `mode:'read'` 并省略跟拍。它采用生产者已提交的行程，复核当地接触和姿态。错时刻、改父级、冲突机位、接触不符或残差超差都会中止该次提交。运行查询的 `states` 保留轨道，`supports` 列出针尖、中心、法线、行程和残差。

固定拓扑的蒙皮、形态目标和实例可挂载 `geom.deformation([{surfaceId,mesh}],{units:'m',record:reader,archive:true})`。实例还需给每个矩阵槽一个稳定的 `placements` 名称。骨姿与缓冲更新后调用 `at(sample)`，取得当时的 `ray`、`nearest`、`support` 和 `attach`。前一次快照随下一次取样失效。保留命中的面及重心可在下一次快照上继续附着。GPU 单独位移、过期面和漏发缓冲更新会失败。归档会增加传输和落盘成本。启用后调用方可在页面关闭后用运行包的 `await queryArchivedRay(outDir,{runId,rayKey,request})` 重算新射线，`request` 给出 `origin`、`direction`、`maxDistance` 和可选的 `surfaceId`。

按格网散布用 `geom.scatterOn`。按多面的参考面积取样用 `geom.scatterArea({surface,count,seed,revision})`，把后续快照交给 `at` 保持附着。两种方式可用单位为 `1` 的 `densityField` 和源秒 `seconds` 减少密度，按 `slopeDegrees` 筛坡，`alignNormal` 沿表面法线放置。显示切换可用 [selectDetail](../../packages/engine/scene3d/src/geometry/instance-batch.ts)，提供所有主视图、反射和阴影的有效投影及层级误差上界。缺少完整视图或要求精确轮廓时保留原级。显示级别不改支撑面。

## 物理材质和照明

网格入场后在异步挂载中调用 `await ctx.scene3d.finish(mesh,slot,input)`。单材质用槽 0，多材质按有效组指定槽。见[输入类型](../../packages/engine/scene3d/src/materials/finish.ts)。`base` 选金属、玻璃或磨砂，外层可选清漆 `clear` 和虹彩膜 `film`。颜色用 `{key:'color.text',as:'srgb'}`，比例、弧度、折射率、局部厚度及以纳米计的膜厚都用 `{key,as:'number'}`。调用方须在清单声明令牌和数据图资产。方向图 RG 控制切平面方向，B 调强度，要求有效切线或可按索引和 UV 生成。膜厚图用线性 G 通道。卸载或调用结果的 `dispose()` 时恢复仍归此绑定的槽。既有模型的 `transmission` 字段仍走 Standard，可能产生 Three 警告。要实际透射，应选用物理材质并提供后景和环境。

灯轨用编译选项 `shotEffects.lamps`，同时给出 `shotEffects.limits`。在对应三维实例中以 `ctx.scene3d.bindings.point(id,mesh,local)` 登记目标。按[灯轨定义](../../packages/engine/compiler/src/shot-lamps.ts)给出绝对帧半开区间、目标、参照空间、主题光色和增益。摄影棚组 `studio` 的主灯、补光和轮廓光相互配准。`rim` 是单独带投影的背侧光。`sweep` 只贡献有限矩形卡在目标上的反射。`shaft` 需指定同实例内有实际投影的主灯或独立背侧光，提供世界包围盒、每米密度和积分步数。实深度按该主视图重建，光线穿过包围盒的部分按中点积分。

磨砂的 `mode:'transmission'` 调整物理透射粗糙度。`mode:'screen'` 还需正整数 `maxRadiusPx` 和可用附件预算，在同一视图单独绘制玻璃的实际法线和深度，按前景遮挡过滤背景。屏幕磨砂与物理透射不可叠加。屏幕磨砂、体积光各自仅限单层、透视、单样本，不与曝光、移焦、多视图转场混用。自动对焦和显式焦面不能共用。显示近似不提供多层光谱或真实透过率证明。

## 调用顺序

1. 调用方提供装配、项目根、组件定义和主题，给 [`compileAssembly`](../../packages/engine/compiler/src/assembly.ts) 指定输出目录。编译返回 `plan`、`artifact` 及解释、解析记录。不从输出页面反推或修改已采用计划。
2. 用引擎 [捕获参数构造器](../../packages/engine/runtime/src/argv.ts) 和 [`renderArtifact`](../../packages/engine/runtime/src/render-segments.ts) 捕获同一产物与计划。按需要传分段、worker 与时间预算，查看返回的分段、退出状态、帧和日志。捕获依赖 HyperFrames 配置的浏览器；导出编码媒体另外依赖 FFmpeg 和 ffprobe。
3. 有帧后用[画面校验](../../packages/engine/validator/src/index.ts)，需要封装时调用 [`postprocess`](../../packages/engine/postprocess/src/index.ts)。[检查规则](../quality/evidence.md)需要相应阶段的真实证据；调用方负责调度阶段和把需要保留的结果落盘。

## 从结果定位问题

- 编译失败先看装配错误的字段指针、实例与引用链。捕获不能替代编译输入检查。
- 页面未就绪或少帧时对照浏览器探针、实际捕获环境和进程日志，不能只看退出码。见[页面就绪与帧捕获](../quality/capture.md)。
- 出现黑场、切点、颜色或音轨问题时用相同计划复查已解码帧与媒体；帧序列和封装文件的证据不能混用。见[画面与音频](../quality/output.md)。

[返回文档目录](../README.md)
