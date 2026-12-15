# 矢量绘制与局部帧夹具

`brief.json` 定义两种画幅和观察点。`decl-authored.json` 是待渲染的声明，`fonts.json` 是测试字体生成源；运行时读取对象由其生成的真实 TrueType 字节提供。`declaration.ts` 解释声明，`probes.ts` 读取输出像素。更改生成逻辑时保持探针独立，避免渲染和检查共用一个错误。

从仓库根运行 `node --test tests/contract/vector-declaration.test.ts tests/contract/local-frame-timing.test.ts`。两条测试覆盖画面可见性、局部帧和乱序重绘。需要保留输出时设置 `VECTOR_TEST_OUTPUT`。

要检查单个声明，使用 `render-declaration.ts`，按它的用法传入声明、画幅和输出目录。捕获浏览器由 `HYPERFRAMES_BROWSER_PATH` 指定。
