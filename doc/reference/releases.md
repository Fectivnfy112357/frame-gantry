# 版本与调用方变化

## 未发布

当前版本用于本地开发，尚未对外发布。

### 二维部件图案

安装包可通过 `describe('drawing.part-pattern')` 查到二维部件图案组件，使用现有装配槽控制轮廓、表面带和重复位置；不需要迁移装配文档。示例见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#装配二维部件图案)。

### 三维镜头编排

组件可用 [direct](../../packages/sdk/api/docs/assembly-sdk.md#按镜头声明三维场景) 声明建筑、布景、演员和水体交互。宿主提供主画面硬件多重采样。水面每轴分段上限由 128 提高至 256。省略 direction 的太阳光跟随天空参数。实例时长已统一按排他结束帧计算，路径相机支持子帧并在最后一个整数帧到达终点。作者可移除多减一帧的补偿。水面与喷溅调用改为按轨迹绑定接触来源；从宿主挂载上下文取得实例路径，旧事件数组调用不再接受，具体签名见随包手册。

### 当前契约与重新生成

- 舞台与 `geo.array` 共用阵列输入。线性阵列仍需 `step`，环形阵列必须填写正数 `radius`，可省略 `step`。
- `manifest@1.2.0` 组件清单只接受当前版本，资产必须声明种类。修改清单后重新生成组件索引与交叉报告。
- `describe().domains` 从随包生成目录读取可用领域运算。路径机位与车辆采样改由领域工厂按实例绑定，车辆表在调度准备期创建。移除组件注入层的平铺烘焙和估算函数，调用方式见[随包手册](../../packages/sdk/api/docs/assembly-sdk.md#查询场景运算)。
- `plan@0.4.0` 计划增加可选的跨实例结果引用声明；只接受当前版本，重新编译装配输入生成计划，拒绝读取其他版本的缓存。显式求解声明在挂载后绑定实际结果；找不到、存在歧义或不支持要求的等级时以 `E_DOMAIN_OUTPUT` 拒绝首帧。
- `project@0.4.0` 时间线节点增加可选的跨实例结果引用。`audio[].sampleRate` 的终片目标限制在输入时执行，移除非 48000 的声明或改为 48000。源文件无需预先转码。重新编译前按当前字段表核对输入与阈值。
- `results@0.4.0` 冻结共享结果与三段引用的数据形状。实例间读取限定空间锚点与屏幕投影；组件必须声明消费，结果按同一采样时刻只读，失败在首帧前拒绝。更新定义后重新生成 JSON Schema 与快照。
- `fingerprint@1.1.0` 重新运行渲染生成指纹，缺失的捕获信息不再由历史记录补齐。栅格后端无法确认时记录 `unknown`。

LUT 统一使用 `fglut/1.1.0`，显式声明作用域。修改文件后重新计算资产字节数和摘要。

### 人物静帧
- 人物姿态不再隐式选择道具、前后层序或水体。散步持伞明确填写 `prop: "umbrella"`，漂浮人物可独立选择布景；扰动仅作用于场景提供的蒙版。

- 新增可选的高清与自适应采样、晶体虹膜、合十姿态、长发长裙、拱廊和夜街透视布景。默认画幅上限不变。组件可使用 `raster.compositeTiled` 合成跨块材质。
- 预览捕获检测到宿主明确报告的挂载或就绪失败时会抛出异常。调用方应处理 `E_COMPONENT_MOUNT` 与 `E_PAGE_READY`，不能只检查产物帧数。

静帧可从 `@framegantry/sdk/illustrate` 独立导入，不加载装配编译、浏览器或 Three。SDK 根入口也提供同一个 `illustrate`。Pixi 组件挂载时用 `authoring.solve.illustrate(pixi, design)` 建立受控纹理。两者共享 [设计参数与错误规则](../../packages/sdk/api/docs/assembly-sdk.md)。旧的装配输入、CLI 退出码和低层求解器保持不变。实验中的 DOM 挂载脚本和参考图预设不随包提供。

### 装配与运行

- 浏览器捕获默认使用硬件 GPU，去掉生产 SwiftShader 强制选项。`runAssembly` 与命令行支持分段续渲、总时限与停滞时限。
- `describe()` 提供装配求解预算和级别约束，装配校验共用槽类型规则，半色调从光栅上下文读取默认步长。
- 捕获期间组件绘制抛错时，SDK 抛出 `E_COMPONENT_DRAW`，包含全片帧和实例局部帧。开启检查时可在输出目录查看逐帧切点证据。短闪两端分别检查，硬切不再共享观测峰。
- 音频归一化补偿限幅器的前瞻延迟。逐帧审片复用扫描行缓冲，保留原采样尺度与累加顺序。

- CLI 和 SDK 接受 `qpa/1.1.0`。项目组件根写入 `roots.extras`。安装包提供 `framegantry` 命令、内置组件和主题。
- `preflight` 编译并执行静态检查。`render` 默认输出 PNG 序列，`--format mp4` 追加封装，`--check` 启用完整开发检查。SDK 使用 `compileAssembly` 与 `runAssembly`，底层捕获接口为 `renderArtifact`。
- `inspect` 与 `inspectFilm` 按需诊断成片。`describe` 查询支持范围，`checkDoc` 校验声明文档。
- 原语目录与实现不一致时，SDK 报 `E_PRIMITIVE_CATALOG_MISMATCH`。按错误码分支的调用方应使用该名称。

### 质量与证据

- 安装包包含 `describe()` 查询需要的创作目录与文档 schema。开发运行写入已观测的指纹数据，发布审计核对原始计划与捕获环境。`runAssembly` 拒绝未知运行参数及非法输出格式。
- `--quality` 提供项目预算、实例隔离、颜色、音轨和网点设置。字段见 [项目质量参数](thresholds.md)。
- 同一组件的不同实例独立统计颜色，探针按实际声明的字体族检查加载状态。组件声明与执行记录冲突会阻断，失败时保留已有检查结论。
- `verdicts.json` 记录检查明细。发布审计单独调用 `auditPublication`，按阶段与编号核对证据。更新组件后用 `npm run registry:contracts` 生成双主题、双内容对照。
- 检查阻断返回 10，装配拒绝返回 11，开发结果返回 12 并保持 `deliverable: false`。完整返回值见 [运行指南](../guides/render.md)。

### 画面与音频

- 调色后帧序列由 `framesDir` 指定。编码使用明确的色彩标记和 limited range。透明层按实例隔离，分段日志合并后保留各段记录。
- `atom.dither` 支持有序抖动、Floyd–Steinberg 误差扩散与渐变。材质、字体覆盖、曝光和捕获凭据边界见 [捕获说明](../rendering/capture.md) 与 [合成说明](../rendering/compositing.md)。
- 多轨先混音再处理响度，短音轨补静音至视频末尾。音频质量依据最终成片的解码结果判断。


### 仓库内的导入与工具

检查实现和测试按职责命名，运行报告中的 `gateId` 与 `ruleId` 仍可用于程序读取。仓内脚本若直接导入引擎的检查子路径，请从[注册入口](../../packages/engine/gates/src/all.ts) 查找当前导出。浏览器契约测试使用 `HYPERFRAMES_BROWSER_PATH`，可选输出目录使用 `VECTOR_TEST_OUTPUT` 和 `COLOR_TEST_OUTPUT`。

[返回文档目录](../README.md)
