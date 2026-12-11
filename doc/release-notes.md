# Release notes

本页记录面向调用方的行为变化与兼容提醒。当前仓库仍为 private；标为 Unreleased 的内容是发布草案，不表示已经对外发布。

## Unreleased

### Project timeline 节点支持 rect

Project 的 `timeline[]` 节点可选声明 `rect: { x, y, w, h }`，以合成画幅像素定位实例；该值传入对应 RenderPlan 组件并供栅格面板解析。旧项目不需要迁移数据，缺省仍按整帧渲染；SDK 契约版本由 0.2.0 升至 0.3.0。

### ModelDoc 工具名单缺省时 fail-closed

`ModelDoc.tool` 现在必须属于注入的 authoring 工具名单。`createModelDoc()` 未收到 `toolNames` 时名单为空，因此任何已声明的 `tool` 都会在 `validate` / `build` 阶段以 `E_MODEL_TOOL_UNKNOWN` 拒绝；不含 `tool` 的 ModelDoc 不受影响。编译宿主会注入 authoring 派生名单；直接调用者如需使用 `tool`，必须显式提供名单，或删除该字段。

这项变化只闭合名称校验，不执行 `params` 中声明的求解工具。此前未注入名单时可接受未知工具名的调用方，需要按上述规则调整。此说明尚未发布。
