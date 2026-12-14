import test from 'node:test'
import assert from 'node:assert/strict'
import { lintSource, lintThemeSources, isRegisteredFinding } from '../../../packages/engine/compiler/src/lint-theme.ts'

const theme = {
  'color.surface': '#0f172a',
  'color.text': '#e2e8f0',
  'color.accent': '#38bdf8',
  'type.family.body': 'sans-serif'
}

const src = (source: string, consumes: string[] = ['color.surface', 'color.text']) => ({
  file: 'components/shots/x/src/index.ts',
  source,
  consumes,
  optional: [] as string[],
  modality: 'dom'
})

test('GR-G29-01 只读 token 的干净源码 → 0 findings', () => {
  const f = lintSource(
    src("export default { mount(el, c) { c.fill('color.surface') }, drawAt(ctx) { ctx.text('color.text', 'ok') } }"),
    theme
  )
  assert.deepEqual(f, [])
})

test('GT-G29-01 GT-G03-05 字面色值 → LINT-THEME-001', () => {
  const f = lintSource(src("const s = { background: '#ff0000' }"), theme)
  assert.equal(f.length, 1)
  assert.equal(f[0]!.ruleId, 'LINT-THEME-001')
  assert.equal(f[0]!.line, 1)
})

test('GT-G03-06 LINT-THEME-002：字体族判定集合是封闭的', () => {
  const bad = lintSource(src('const s = { fontFamily: "Inter" }'), theme)
  assert.deepEqual(
    bad.map((x) => x.ruleId),
    ['LINT-THEME-002']
  )
  const genericOk = lintSource(src('const s = { fontFamily: "sans-serif" }'), theme)
  assert.deepEqual(genericOk, [])
  const genericWithoutToken = lintSource(src('const s = { fontFamily: "monospace" }'), theme)
  assert.deepEqual(
    genericWithoutToken.map((x) => x.ruleId),
    ['LINT-THEME-002']
  )
})

test('LINT-THEME-003：只扫 CSS 属性白名单内的数值', () => {
  const f = lintSource(src('.a { font-size: 14px; left: 14px; }'), theme)
  assert.deepEqual(
    f.map((x) => x.ruleId),
    ['LINT-THEME-003']
  )
  const camel = lintSource(src("el.style.fontSize = '14px'"), theme)
  assert.deepEqual(
    camel.map((x) => x.ruleId),
    ['LINT-THEME-003']
  )
})

test('LINT-THEME-004：读未声明 token；声明后放行', () => {
  const f = lintSource(src("ctx.fill('color.accent')"), theme)
  assert.deepEqual(
    f.map((x) => [x.ruleId, x.token]),
    [['LINT-THEME-004', 'color.accent']]
  )
  const ok = lintSource(src("ctx.fill('color.accent')", ['color.surface', 'color.accent']), theme)
  assert.deepEqual(ok, [])
})

test('LINT-THEME-005：consumes 声明了主题里不存在的 token', () => {
  const f = lintSource(src('export default {}', ['color.surface', 'color.missing']), theme)
  assert.deepEqual(
    f.map((x) => [x.ruleId, x.token]),
    [['LINT-THEME-005', 'color.missing']]
  )
})

test('GT-G03-07 LINT-THEME-006：three 参数出现直接数值；色值归 001 不重复记', () => {
  const f = lintSource({ ...src("ctx.material('#333333'); ctx.light(0.5)"), modality: 'three' }, theme)
  assert.deepEqual(
    f.map((x) => x.ruleId),
    ['LINT-THEME-001', 'LINT-THEME-006']
  )
  const ok = lintSource({ ...src("ctx.material('material.key'); ctx.light('light.key')"), modality: 'three' }, theme)
  assert.deepEqual(ok, [])
})

test('注释里的字面色值不算命中', () => {
  const f = lintSource(src('// 旧写法 #ff0000 已废弃\nconst x = 1'), theme)
  assert.deepEqual(f, [])
})

test('GR-G03-02 isRegisteredFinding：三要素齐全且主体≠审批方且未过期才算登记', () => {
  const f = { ruleId: 'LINT-THEME-001' as const, file: 'a.ts', line: 3, text: 'x' }
  const base = {
    ruleId: 'LINT-THEME-001',
    file: 'a.ts',
    line: 3,
    subject: 'alice',
    approver: 'bob',
    expiresAtVersion: '0.3.0'
  }
  assert.equal(isRegisteredFinding(f, [base], '0.1.0'), true)
  assert.equal(isRegisteredFinding(f, [base], '0.3.0'), true)
  assert.equal(isRegisteredFinding(f, [base], '0.3.1'), false)
  for (const expiresAtVersion of ['99.0.0bogus', '99.0', '-1.0.0', '01.0.0']) {
    assert.equal(isRegisteredFinding(f, [{ ...base, expiresAtVersion }], '0.1.0'), false)
  }
  assert.equal(isRegisteredFinding(f, [{ ...base, approver: 'alice' }], '0.1.0'), false)
  assert.equal(isRegisteredFinding(f, [{ ...base, expiresAtVersion: '0.0.9' }], '0.1.0'), false)
  assert.equal(isRegisteredFinding(f, [], '0.1.0'), false)
})

test('lintThemeSources 汇总多文件并保持稳定顺序', () => {
  const f = lintThemeSources({
    themeTokens: theme,
    sources: [src("ctx.fill('color.rogue')"), src("ctx.fill('color.rogue2')")]
  })
  assert.equal(f.length, 2)
  assert.deepEqual(
    f.map((x) => x.token),
    ['color.rogue', 'color.rogue2']
  )
})
