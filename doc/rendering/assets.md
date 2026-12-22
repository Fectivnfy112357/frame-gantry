# 从资源声明到三维资产

## 装配资源

编译输入通过资源清单声明相对路径、类型、摘要、字节数和是否必需。下载或导出的文件必须先落入项目允许的根。使用许可由调用方确认，文件摘要只证明内容身份。

1. [类型识别](../../packages/engine/compiler/src/asset-support.ts) 检查类型、扩展名、路径范围和文件内容，阻止把自定义脚本作为普通资源加载。
2. [资源规划](../../packages/engine/compiler/src/assets.ts) 重新读取文件，核对摘要，生成复制计划与引用映射。相同内容可以去重，模型与外部缓冲、纹理之间的相对引用仍须可解析。
3. 编译时保留可检查的静态引用。运行时等待加载承诺。缺少必需文件、路径不可达与文件类型错误分别处理。具体校验顺序以规划器和资源类型识别为准，不靠示例目录作为发布配置。

## 在组件中使用清单资产

`path` 相对组件目录。`ctx.asset(path)` 返回编译后的 URL。模型、贴图和环境在 Three 组件的异步 `mount` 内加载。接触声音由运行时安排。清单类型与扩展名要同时匹配。

| 用途 | 清单 `kind` | 调用 |
|---|---|---|
| glTF 或 GLB | `model` | `await ctx.model(ctx.asset('body.glb'))` |
| PNG、JPEG 或 WebP 底色 | `texture` | `await ctx.texture(ctx.asset('body.png'), 'albedo')` |
| HDR 或 EXR 照明 | `environment` | `await ctx.environment(ctx.asset('studio.hdr'))` |
| 接触声音 | `audio` | 在 [world.sounds](../guides/world.md#设置分屏晚入场与接触声) 填生产组件的逻辑路径，捕获后转交音轨 |

本地视频平面另按[视频与遮罩契约](../reference/contracts.md#本地媒体编译选项)传两个逻辑路径。不要把输出目录中的摘要文件名写回清单。

## 定位图形初始化与绘制失败

Three 与 Pixi 的引擎适配器创建和资源初始化归入同一个挂载承诺。日志中的 `__renderSdk:mount-failed` 指明组件、实例和根因。绘制或相机更新失败时，`__renderSdk:draw-failed` 同时给出绝对帧和局部帧，失败帧不产生成功计数。Three 实例的 `__renderSdk:graphics` 来自实际绘制上下文，设备名被浏览器隐藏时保留空值。

## 绑定着色器输入

用[页面侧 Three 适配器](../../packages/engine/compiler/src/adapters/three-page.ts)注入的 `ctx.shader({fragment, vertex, uniforms})` 创建本实例的材质。每个 uniform 以 u 开头，声明来源和类型。主题色采用 `{source:'theme.token',key:'color.accent',type:'vec3'}`，数值主题用 float。时钟来源包括 `clock.localFrame`、`clock.localSeconds`、`clock.filmSeconds`，类型为 float，可选有限 scale。相机位置用 `camera.position` 与 vec3，视图和投影矩阵用 `camera.view`、`camera.projection` 与 mat4。贴图用 `asset.texture` 与 sampler2D，texture 必须由本实例加载。详见[绑定实现](../../packages/engine/compiler/src/adapters/shader-bindings.ts)。

Three 适配器用 `light('key')` 或 `light('fill')` 创建受主题调色的方向光。创建者必须设置返回灯的 `position`，必要时设置 `target`；渲染前按两者世界位置得到方向。方向为零或非有限值时拒绝，不回落到固定灯位。`ambient` 不需要位置。

绑定世界位置时先在挂载上下文登记 `ctx.entityGroup({id:'actors', entities:[{id:'lead', object:anchor}]})`。anchor 是接触点的 Three.Object3D，绘制时须挂在当前实例场景中。材质用 `{source:'entity.data', group:'actors', type:'sampler2D'}` 读取。组内按稳定 ID 升序，一行 RGBA 浮点数据，xyz 是项目世界坐标，w 为对象及祖先可见时的 1，否则为 0。用 `texelFetch(uActors, ivec2(i, 0), 0)` 按序读取，空组返回单个全零像素。每帧在最终相机更新后、镜像绘制前更新一次，所有读取者共享。声明不合法、缺组或主题越权按实例和输入报告，跨场景实体或非有限坐标在渲染前按实体与帧号拒绝。

同一实例的受控贴图才能用于其材质。标准材质的 map 需要 albedo 通道。模型、贴图、环境、矢量层在实例释放后加载完成时停止挂载并回收资源。通过材质的 `dispose()` 注销其读取关系，最后一个读取者注销时释放实体纹理或对应镜像目标。

[返回文档目录](../README.md)
