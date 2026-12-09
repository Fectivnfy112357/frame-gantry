// ESLint 10 flat config（"type": "module" 下本文件按 ESM 解析）。
// 判据边界：这里只负责「代码正确性」。
// 依赖方向（层级禁入）由 .dependency-cruiser.cjs + npm run depcruise 负责，
// 不用 no-restricted-imports 在 ESLint 里复制同一套规则——同一件事两套判据必然漂移。
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  {
    ignores: [
      'node_modules/**',
      'out/**',
      '.worktrees/**',
      // 门禁夹具里有故意写坏的源码（fx-lint-error 等），lint/fix 会直接毁掉门禁输入
      'tests/fixtures/**',
      // 生成物，由 npm run registry:index 产出
      'src/components/registry/**'
    ]
  },
  {
    files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    languageOptions: { globals: { ...globals.node } },
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      // tsc 负责未定义标识符；TS 中 no-undef 会把仅类型使用的全局误报（typescript-eslint 官方建议关闭）
      'no-undef': 'off',
      // 与 JSON / 宿主对象边界打交道，显式 any 是既有取法；类型安全由 zod 校验与 tsc 承担
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]
    }
  }
])
