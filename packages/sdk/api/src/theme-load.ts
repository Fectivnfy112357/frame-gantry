import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Theme } from '@framegantry/schema'

export function loadTheme(
  root: string,
  id: string,
  packagedRoot = fileURLToPath(new URL('../../../../', import.meta.url))
): Theme | null {
  const projectPath = join(root, 'components/themes', id, 'theme.json')
  const packagedPath = join(packagedRoot, 'components/themes', id, 'theme.json')
  const path = existsSync(projectPath) ? projectPath : packagedPath
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as Theme
}
