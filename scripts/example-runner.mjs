import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'out/python', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
export const python = existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3'
export function run(file, args = [], options = {}) {
  const py = file.endsWith('.py')
  return execFileSync(
    py ? python : process.execPath,
    [...(py ? [] : ['--experimental-strip-types']), file, ...args.map(String)],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PYTHONUTF8: '1' },
      stdio: 'inherit',
      ...options
    }
  )
}
export function filmDirectory(name) {
  const [mode = 'film', extra] = process.argv.slice(2)
  if (extra !== undefined || !['film', 'preview'].includes(mode)) {
    console.error('用法 node examples/' + name + '/make-film.mjs [preview|film]')
    process.exit(2)
  }
  mkdirSync(join(root, 'out'), { recursive: true })
  const work = mkdtempSync(join(root, 'out', name + '-'))
  console.log('工作目录', work)
  const preview = mode === 'preview' ? join(work, 'preview') : null
  if (preview) mkdirSync(preview)
  return { work, preview }
}
