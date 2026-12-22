# 输入、组件与资源

渲染前核对调用方输入及其能否构造完整页面。定义、主题和资产来自调用方；仓内夹具不是默认库。各项检查消费独立证据，编译产物本身不等于已执行全部检查。

## 输入结构

先区分[装配输入](../reference/contracts.md#装配输入)和检查器使用的 `ProjectInput`。装配拒绝时先查 `faults[].stage` 与 `pointer`，分别定位输入形状、目录解析、绑定和结构错误。进入项目检查后，装配的 `composition.fps` 须为 1 到 240 之间的整数，内部项目输入的帧率检查另按项目 schema 执行。检查尺寸、帧数与字段错误指针，避免宿主静默改写画幅。

依据为项目输入、归一化项目。

实现见 [project-schema](../../packages/engine/gates/src/pre/project-schema.ts)。

## 内容槽

按清单限制检查类型、长度、必填值和范围。内容越界时修改传值或选用能容纳该内容的布局。

依据为组件与槽值。

实现见 [slot-values](../../packages/engine/gates/src/pre/slot-values.ts)。

## 主题与实际读取

编译前检查令牌、覆盖值与源码。捕获后检查组件实际读到的令牌，禁止用静态声明替代运行证据。

依据为解析后的主题、执行和主题对照、主题覆盖、主题原文、组件与槽值、主题源码检查。

实现见 [theme-contract](../../packages/engine/gates/src/pre/theme-contract.ts)、[theme-usage](../../packages/engine/gates/src/mid/theme-usage.ts)。

## 组件与实例

检查清单、目录、父子关系、直接子节点数量、时长、缓动和随机性。捕获后用实际加载摘要复核模块身份。明确冲突阻断，无法独立核实则报告缺证据。

依据为帧归属、组件闭包、编译模块、执行和主题对照、组件与槽值、环境要求。

实现见 [component-integrity](../../packages/engine/gates/src/pre/component-integrity.ts)。

## 资产完整性

核对声明路径、字节数、摘要和文件类型。摘要不一致时恢复文件或更新资产版本，禁止自动接受新内容。

依据为资产文件、组件与槽值。

实现见 [asset-integrity](../../packages/engine/gates/src/pre/asset-integrity.ts)。

## 宿主页面结构

读取生成的 HTML，核对组合根、尺寸、时长、媒体标记和时间线。仅有编译器自报的结构信息不足以放行。

依据为宿主结构、页面依赖。

实现见 [host-structure](../../packages/engine/gates/src/pre/host-structure.ts)。

## 宿主静态检查

读取宿主 lint 的输出和错误项。区分工具不可用与工具已发现错误，后者必须阻断。

依据为静态检查结果。

实现见 [host-lint](../../packages/engine/gates/src/pre/host-lint.ts)。

## 文件引用闭包

比较生成页面、模块和资源表中的引用与实际资产。未声明路径、缺文件和越界引用均需修正。

依据为页面依赖、资产文件、组件与槽值、资源允许列表。

实现见 [reference-closure](../../packages/engine/gates/src/pre/reference-closure.ts)。

## 资源预算

[编译预算](../reference/thresholds.md)按装配实例数和整片像素帧检查。资源检查另外将项目规模、估算开销和可用磁盘与预算比较。减少画幅、时长或实例，不能靠删除检查规避超限。

依据为可用空间、环境要求。

实现见 [resource-budget](../../packages/engine/gates/src/pre/resource-budget.ts)。

[返回文档目录](../README.md)
