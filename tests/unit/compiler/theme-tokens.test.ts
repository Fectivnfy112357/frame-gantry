import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { themeSchema } from '@framegantry/schema'
import { resolveTheme } from '../../../packages/engine/compiler/src/theme-resolve.ts'
import { MATERIAL_GRADES } from '../../../packages/engine/authoring/src/shading/material.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const themeNames = ['dark-grid', 'light-editorial']
const readTheme = (name: string) =>
  JSON.parse(readFileSync(join(root, 'components/themes', name, 'theme.json'), 'utf8')) as {
    id: string
    primitives: Record<string, string>
    semantic: Record<string, string>
    variants?: Record<string, string>
  }

test('UT-THEME-D9 正式主题新增 token 可由既有 schema 与 resolver 解析', () => {
  for (const name of themeNames) {
    const theme = readTheme(name)
    assert.equal(themeSchema.safeParse(theme).success, true, name + ' must remain within the strict Theme schema')
    const resolved = resolveTheme(theme)
    const colors = Object.keys(theme.semantic).filter((key) => key.startsWith('color.'))
    assert.equal(colors.length, 7, name + ' has seven semantic color tokens')
    for (const key of ['type.scale.display', 'type.scale.title', 'type.scale.body', 'type.scale.caption']) {
      assert.ok(key in resolved.tokens, name + ' missing ' + key)
    }
    for (const key of ['type.family.mono', 'type.family.cjk']) {
      assert.ok(key in resolved.tokens, name + ' missing ' + key)
    }
    for (const grade of MATERIAL_GRADES) {
      assert.equal(resolved.tokens['material.grade.' + grade], grade, name + ' grade enum token ' + grade)
    }
    assert.equal(resolved.tokens['palette.ramp.accent.from'], resolved.tokens['color.accent'])
    assert.equal(resolved.tokens['palette.ramp.accent.to'], resolved.tokens['color.success'])
    assert.equal(resolved.tokens['palette.ramp.accent.derivesFrom'], 'color.accent')
    assert.throws(
      () => resolveTheme(theme, { 'color.new-token': '#fff' }),
      (error: unknown) => (error as { code?: string }).code === 'OVERRIDE_NEW_TOKEN',
      'new token override semantics stay unchanged'
    )
  }
})
