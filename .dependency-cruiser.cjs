// 架构 1.3 五条硬规则 + 本文补三条 = 8 条，与 UT-DEP-01..08 一一对应。
// 该文件同时是 depcruise 的配置与测试的唯一规则表（tests/unit/deps 直接读它）。
module.exports = {
  forbidden: [
    {
      name: 'no-postprocess-writes-frames',
      severity: 'error',
      from: { path: '^packages/postprocess' },
      to: { path: '^packages/(runtime|validator)' }
    },
    {
      name: 'no-validator-mutates',
      severity: 'error',
      from: { path: '^packages/validator' },
      to: { path: '^packages/(compiler|runtime|postprocess)' }
    },
    {
      name: 'no-component-imports-runtime',
      severity: 'error',
      from: { path: '^components' },
      to: { path: '^packages/(runtime|postprocess|validator)' }
    },
    {
      name: 'no-layer-imports-gates',
      severity: 'error',
      from: { path: '^packages/(sdk|compiler|runtime|postprocess|validator|registry|cli)' },
      to: { path: '^packages/gates' }
    },
    {
      name: 'no-assets-see-project',
      severity: 'error',
      from: { path: '^packages/(registry/src/loader|compiler/src/closure)' },
      to: { path: '^packages/schema/src/project' }
    },
    { name: 'no-sdk-imports-components', severity: 'error', from: { path: '^packages' }, to: { path: '^components' } },
    {
      name: 'no-gates-import-sdk',
      severity: 'error',
      from: { path: '^packages/gates' },
      to: { path: '^packages/(sdk|cli)' }
    },
    {
      name: 'no-runtime-validator-cross',
      severity: 'error',
      from: { path: '^packages/runtime' },
      to: { path: '^packages/validator' }
    },
    {
      name: 'no-validator-imports-runtime',
      severity: 'error',
      from: { path: '^packages/validator' },
      to: { path: '^packages/runtime' }
    }
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true }
}
