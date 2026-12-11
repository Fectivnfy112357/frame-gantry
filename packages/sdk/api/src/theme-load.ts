import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Theme } from '@framegantry/schema'

export function loadTheme(root: string, id: string, packagedRoot?: string): Theme | null {
  const projectPath = join(root, 'components/themes', id, 'theme.json')
  const packagedPath = packagedRoot ? join(packagedRoot, 'components/themes', id, 'theme.json') : null
  const path = existsSync(projectPath) ? projectPath : packagedPath
  if (!path || !existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as Theme
}
