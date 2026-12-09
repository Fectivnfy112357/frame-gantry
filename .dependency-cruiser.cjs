// 架构 1.3 五条硬规则 + 本文补三条 = 8 条，与 UT-DEP-01..08 一一对应。
// 该文件同时是 depcruise 的配置与测试的唯一规则表（tests/unit/deps 直接读它）。
//
// 当前路径口径（M4 骨架搬迁后）：
//   - 内核包在 packages/engine/<pkg>/，SDK 在 packages/sdk/{api,cli}/，组件库与数据在 src/components/。
//   - 规则里的路径前缀就是磁盘上的前言（packages/ 与 src/components/）。
//   - 读历史 diff 的 G25⑥ 也收敛到 packages/ 一个前缀：引擎与 SDK 都在它下面（见 schema/src/publish.ts）。
module.exports = {
  forbidden: [
    {
      name: 'no-postprocess-writes-frames',
      severity: 'error',
      from: { path: '^packages/engine/postprocess' },
      to: { path: '^packages/engine/(runtime|validator)' }
    },
    {
      name: 'no-validator-mutates',
      severity: 'error',
      from: { path: '^packages/engine/validator' },
      to: { path: '^packages/engine/(compiler|runtime|postprocess)' }
    },
    {
      name: 'no-component-imports-runtime',
      severity: 'error',
      from: { path: '^src/components' },
      to: { path: '^packages/engine/(runtime|postprocess|validator)' }
    },
    {
      name: 'no-layer-imports-gates',
      severity: 'error',
      from: { path: '^packages/(engine/(compiler|runtime|postprocess|validator|registry)|sdk)' },
      to: { path: '^packages/engine/gates' }
    },
    {
      name: 'no-assets-see-project',
      severity: 'error',
      from: { path: '^packages/engine/(registry/src/loader|compiler/src/closure)' },
      to: { path: '^packages/engine/schema/src/project' }
    },
    {
      name: 'no-sdk-imports-components',
      severity: 'error',
      from: { path: '^packages/(engine|sdk)' },
      to: { path: '^src/components' }
    },
    {
      name: 'no-gates-import-sdk',
      severity: 'error',
      from: { path: '^packages/engine/gates' },
      to: { path: '^packages/sdk' }
    },
    {
      name: 'no-runtime-validator-cross',
      severity: 'error',
      from: { path: '^packages/engine/runtime' },
      to: { path: '^packages/engine/validator' }
    },
    {
      name: 'no-validator-imports-runtime',
      severity: 'error',
      from: { path: '^packages/engine/validator' },
      to: { path: '^packages/engine/runtime' }
    }
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true }
}
