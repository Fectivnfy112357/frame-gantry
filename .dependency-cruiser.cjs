// 架构 1.3 五条硬规则 + 本文补三条 = 8 条，与 UT-DEP-01..08 一一对应。
// 该文件同时是 depcruise 的配置与测试的唯一规则表（tests/unit/deps 直接读它）。
//
// M1 骨架搬迁后的路径口径：
//   - 内核包在 src/engine/<pkg>/，SDK 在 src/sdk/{api,cli}/，组件库与数据在 src/components/。
//   - 规则里的路径前缀是**新树**。搬迁前的 packages/** 前缀不再出现于磁盘，因此这里不做双写；
//     需要同时识别新旧前缀的只有「读历史 diff 的判据」（G25⑥，见 schema/src/publish.ts）。
module.exports = {
  forbidden: [
    {
      name: 'no-postprocess-writes-frames',
      severity: 'error',
      from: { path: '^src/engine/postprocess' },
      to: { path: '^src/engine/(runtime|validator)' }
    },
    {
      name: 'no-validator-mutates',
      severity: 'error',
      from: { path: '^src/engine/validator' },
      to: { path: '^src/engine/(compiler|runtime|postprocess)' }
    },
    {
      name: 'no-component-imports-runtime',
      severity: 'error',
      from: { path: '^src/components' },
      to: { path: '^src/engine/(runtime|postprocess|validator)' }
    },
    {
      name: 'no-layer-imports-gates',
      severity: 'error',
      from: { path: '^src/(engine/(compiler|runtime|postprocess|validator|registry)|sdk)' },
      to: { path: '^src/engine/gates' }
    },
    {
      name: 'no-assets-see-project',
      severity: 'error',
      from: { path: '^src/engine/(registry/src/loader|compiler/src/closure)' },
      to: { path: '^src/engine/schema/src/project' }
    },
    {
      name: 'no-sdk-imports-components',
      severity: 'error',
      from: { path: '^src/(engine|sdk)' },
      to: { path: '^src/components' }
    },
    {
      name: 'no-gates-import-sdk',
      severity: 'error',
      from: { path: '^src/engine/gates' },
      to: { path: '^src/sdk' }
    },
    {
      name: 'no-runtime-validator-cross',
      severity: 'error',
      from: { path: '^src/engine/runtime' },
      to: { path: '^src/engine/validator' }
    },
    {
      name: 'no-validator-imports-runtime',
      severity: 'error',
      from: { path: '^src/engine/validator' },
      to: { path: '^src/engine/runtime' }
    }
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true }
}
