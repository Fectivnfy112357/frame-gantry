import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

process.chdir(import.meta.dirname)
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 19)) throw Error('需要 Node.js >= 22.19，推荐仓库 .nvmrc 版本')
if (process.argv.slice(2).some((arg) => arg !== '--examples')) throw Error('用法 node install.mjs [--examples]')

function run(command, ...args) {
  console.log('>', command, ...args)
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(command + ' 失败 ' + (result.signal ?? result.status))
}
function probe(command, ...args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error && result.error.code !== 'ENOENT') throw result.error
  return result.status === 0 ? result.stdout : null
}
function npm(...args) {
  // cmd 只执行固定 npm 子命令，不拼接用户参数。
  if (process.env.npm_execpath) run(process.execPath, process.env.npm_execpath, ...args)
  else if (process.platform === 'win32') run('cmd.exe', '/d', '/c', 'npm.cmd', ...args)
  else run('npm', ...args)
}
function installSystemTool(name) {
  if (process.platform === 'win32') {
    run(
      'winget',
      'install',
      '--exact',
      '--id',
      name === 'ffmpeg' ? 'Gyan.FFmpeg' : 'Python.Python.3.12',
      '--source',
      'winget'
    )
    // winget 新增的 PATH 在当前终端中不会自动生效。
    const paths = probe(
      'powershell.exe',
      '-NoProfile',
      '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"
    )
    if (paths) process.env.PATH = paths.trim() + ';' + process.env.PATH
  } else if (process.platform === 'darwin') run('brew', 'install', name === 'ffmpeg' ? name : 'python')
  else {
    const elevate = process.getuid() === 0 ? [] : ['sudo']
    if (probe('apt-get', '--version') !== null)
      run(...elevate, 'apt-get', 'install', '-y', ...(name === 'ffmpeg' ? [name] : ['python3', 'python3-venv']))
    else if (probe('dnf', '--version') !== null) run(...elevate, 'dnf', 'install', '-y', name)
    else if (probe('pacman', '--version') !== null)
      run(...elevate, 'pacman', '-S', '--needed', name === 'ffmpeg' ? name : 'python')
    else throw Error('请先安装 ' + name + '，再重试')
  }
}

npm('ci', '--include=dev', '--include=optional', '--no-audit', '--no-fund')
const { Browser, install } = await import('@puppeteer/browsers')
const { LOCKED_VERSIONS, resolveBrowserPath } = await import('./packages/engine/runtime/src/chrome-lock.ts')
const { detectChromeVersion } = await import('./packages/engine/runtime/src/render-env.ts')
const override = resolveBrowserPath(process.env).path
console.log('检查 Chrome Headless Shell', LOCKED_VERSIONS.chrome)
const browser =
  override ??
  (
    await install({
      browser: Browser.CHROMEHEADLESSSHELL,
      buildId: LOCKED_VERSIONS.chrome,
      downloadProgressCallback: 'default',
      cacheDir: join(homedir(), '.cache/hyperframes/chrome')
    })
  ).executablePath
// 仅对自动安装的浏览器使用随包提供的 Debian 依赖清单。
if (!override && process.platform === 'linux' && probe(browser, '--version') === null) {
  const deps = join(dirname(browser), 'deb.deps')
  if (existsSync(deps) && probe('apt-get', '--version') !== null) {
    const packages = readFileSync(deps, 'utf8').trim().split(/\r?\n/).join(',')
    run(
      ...(process.getuid() === 0 ? [] : ['sudo']),
      'apt-get',
      'satisfy',
      '-y',
      '--no-remove',
      '--no-install-recommends',
      '--',
      packages
    )
  }
}
const version = detectChromeVersion(browser)
if (version !== LOCKED_VERSIONS.chrome)
  throw Error('请核对浏览器路径变量，当前 ' + version + '，需要 ' + LOCKED_VERSIONS.chrome)
console.log('Chrome', version, browser)
const media = ['ffmpeg', 'ffprobe']
if (media.some((name) => probe(name, '-version') === null)) installSystemTool('ffmpeg')
for (const name of media) {
  const info = probe(name, '-version')
  if (!info) throw Error(name + ' 不可用，请检查 PATH 或重开终端后重试')
  console.log(info.split('\n')[0])
  if (!info.includes('version ' + LOCKED_VERSIONS[name]))
    console.warn(name + ' 与参考环境 ' + LOCKED_VERSIONS[name] + ' 不同')
}
const encoders = probe('ffmpeg', '-hide_banner', '-encoders')
for (const codec of ['libx264', 'aac']) if (!encoders?.split(/\s+/).includes(codec)) throw Error('FFmpeg 缺少 ' + codec)
if (process.argv.includes('--examples')) {
  const findPython = () =>
    (process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']).find(
      (name) => probe(name, '-c', 'import sys;sys.exit(sys.version_info.major!=3)') !== null
    )
  if (!findPython()) installSystemTool('python3')
  const python = findPython()
  if (!python) throw Error('未找到 Python 3，请刷新 PATH 后重试')
  if (
    process.platform === 'linux' &&
    probe(python, '-c', 'import venv, ensurepip') === null &&
    probe('apt-get', '--version') !== null
  )
    installSystemTool('python3')
  const env = join(import.meta.dirname, 'out', 'python')
  run(python, '-m', 'venv', env)
  run(
    join(env, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    '-m',
    'pip',
    'install',
    'numpy',
    'Pillow'
  )
}
npm('run', 'build')
console.log('FrameGantry 工作区安装完成', import.meta.dirname)
