import test from 'node:test'
import assert from 'node:assert/strict'
import { assertNoBarrel } from '../../../src/engine/compiler/src/closure.ts'

/**
 * 定向回归：作用域改名（@render-sdk → @framegantry）后，barrel 判据必须同时认两个作用域。
 * 只认新作用域时「用旧作用域整包导入」的组件会静默通过；只认旧作用域时新写法的组件会静默通过。
 * 两边都是判据变宽，rename 本身不允许带来这种放宽。
 */
test('UT-COMPILER-BARREL-01 新旧两个作用域的整包导入都被判为 barrel', () => {
  assert.deepEqual(assertNoBarrel(['@render-sdk/schema']), ['@render-sdk/schema'])
  assert.deepEqual(assertNoBarrel(['@framegantry/schema']), ['@framegantry/schema'])
  assert.deepEqual(assertNoBarrel(['@framegantry/gates/pre/g02-slot']), ['@framegantry/gates/pre/g02-slot'])
})

test('UT-COMPILER-BARREL-02 相对 ./index 判为 barrel；具名文件与非作用域包放行', () => {
  // 该函数只认「作用域导入」与 './index'；其它 index 形态由 G25 的显式过滤处理（不在本函数）
  assert.deepEqual(assertNoBarrel(['./index']), ['./index'])
  // 组件里任何作用域导入（含深层子路径）都算整包导入：组件的合法依赖只有自身相对文件
  assert.deepEqual(assertNoBarrel(['@framegantry/schema/internal/errors']), ['@framegantry/schema/internal/errors'])
  assert.deepEqual(assertNoBarrel(['./src/util.ts', 'three']), [])
})
