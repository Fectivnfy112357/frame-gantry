import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseAccessLogText,
  isExternalRequest,
  mergeRequestSources,
  normalizeRequestPath
} from '../../../packages/engine/runtime/src/requests.ts'

test('nginx combined 行解析并聚合计数', () => {
  const log = [
    '127.0.0.1 - - [08/Dec/2026:06:00:00 +0800] "GET /assets/x.png HTTP/1.1" 200 123 "-" "ua"',
    '127.0.0.1 - - [08/Dec/2026:06:00:01 +0800] "GET /assets/x.png HTTP/1.1" 200 123 "-" "ua"',
    '127.0.0.1 - - [08/Dec/2026:06:00:02 +0800] "GET /index.html HTTP/1.1" 200 9 "-" "ua"'
  ].join('\n')
  const r = parseAccessLogText(log)
  assert.equal(r.length, 2)
  assert.equal(r[0]!.path, 'assets/x.png')
  assert.equal(r[0]!.count, 2)
  assert.equal(r[1]!.path, 'index.html')
})

test('简化行与 JSON lines 都能解析（JSON 形态给 url 也认）', () => {
  const simple = parseAccessLogText('GET /a.js 200\nGET /b.js 404')
  assert.deepEqual(
    simple.map((x) => [x.path, x.status]),
    [
      ['a.js', 200],
      ['b.js', 404]
    ]
  )
  const json = parseAccessLogText('{"method":"get","url":"/c.css","status":200}')
  assert.deepEqual(
    json.map((x) => [x.method, x.path]),
    [['GET', 'c.css']]
  )
})

test('空日志/全是不认识的行 → 空数组（由调用方判 needs-evidence）', () => {
  assert.deepEqual(parseAccessLogText(''), [])
  assert.deepEqual(parseAccessLogText('garbage line\n# comment'), [])
})

test('normalizeRequestPath 去查询串与前导斜杠，但保留绝对 URL', () => {
  assert.equal(normalizeRequestPath('/assets/x.png?v=2'), 'assets/x.png')
  assert.equal(normalizeRequestPath('./cards/a.png'), 'cards/a.png')
  assert.equal(normalizeRequestPath('http://cdn.x/a.png'), 'http://cdn.x/a.png')
})

test('isExternalRequest：只有 127.0.0.1/localhost/::1 算本地', () => {
  assert.equal(
    isExternalRequest({ method: 'GET', path: 'http://127.0.0.1:9/a', status: 200, count: 1, origin: 'server-log' }),
    false
  )
  assert.equal(
    isExternalRequest({ method: 'GET', path: 'http://localhost/a', status: 200, count: 1, origin: 'server-log' }),
    false
  )
  assert.equal(
    isExternalRequest({ method: 'GET', path: 'https://example.com/a.js', status: 200, count: 1, origin: 'server-log' }),
    true
  )
  assert.equal(
    isExternalRequest({ method: 'GET', path: 'assets/a.png', status: 200, count: 1, origin: 'server-log' }),
    false
  )
})

test('mergeRequestSources：两来源不一致时以服务器日志为准并标 diverged', () => {
  const server = [{ method: 'GET', path: 'a.js', status: 200, count: 1, origin: 'server-log' as const }]
  const page = [
    { method: 'GET', path: 'a.js', status: 200, count: 1, origin: 'page-observer' as const },
    { method: 'GET', path: 'b.js', status: 200, count: 1, origin: 'page-observer' as const }
  ]
  const m = mergeRequestSources(server, page)
  assert.equal(m.diverged, true)
  assert.deepEqual(
    m.records.map((r) => r.path),
    ['a.js']
  )
  assert.deepEqual(m.onlyPage, ['GET b.js'])
  const same = mergeRequestSources(server, server)
  assert.equal(same.diverged, false)
})
test('不从截断 JSON 中猜测访问记录，仍保留后面的完整行', () => {
  const log = '{"log":"GET /fake HTTP/1.1" 200\n{"path":"bad","status":"x"}\n{"method":"GET","path":"/ok","status":200}'
  assert.deepEqual(
    parseAccessLogText(log).map((r) => r.path),
    ['ok']
  )
})
