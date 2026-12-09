import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Theme } from '@framegantry/schema'

export function loadTheme(root: string, id: string): Theme | null {
  const p = join(root, 'src/components/themes', id, 'theme.json')
  if (!existsSync(p)) return null
  return JSON.parse(readFileSync(p, 'utf8')) as Theme
}
