import { fileURLToPath } from 'node:url'
import { GRANULARITIES, type ComponentManifest, type Theme } from '@framegantry/schema'

export const engineComponentRoot = fileURLToPath(new URL('../fixtures/engine-components', import.meta.url))

/** Small controlled palette and numerical settings for compositor tests, not a shipped theme. */
export function fixtureTheme(id = 'engine-fixture'): Theme {
  return {
    id,
    primitives: {},
    semantic: {
      'color.surface': '#243047',
      'color.text': '#f3f5fa',
      'color.accent': '#38bdf8',
      'color.muted': '#79879c',
      'color.warning': '#ffbd63',
      'color.success': '#3ca874',
      'color.danger': '#bf5c59',
      'type.family.body': 'sans-serif',
      'type.scale.body': '16px',
      'material.roughness': '0.55',
      'material.metalness': '0.16',
      'light.key.intensity': '1.4',
      'light.key.color': '#ffffff',
      'light.fill.intensity': '0.5',
      'light.fill.color': '#aec8fe',
      'light.ambient.intensity': '0.35',
      'light.ambient.color': '#ffffff',
      'light.shadow.softness': '0.35',
      'camera.fov': '42',
      'camera.near': '0.5',
      'camera.far': '120',
      'post.bloom.threshold': '0.65',
      'post.bloom.strength': '0',
      'post.grain.amount': '0',
      'post.vignette': '0',
      'post.dof.aperture': '0',
      'post.dof.focus': '6',
      'post.dof.range': '3.2'
    }
  }
}

export function fixtureManifest(
  id: string,
  modality: ComponentManifest['modality'],
  uses: string[] = []
): ComponentManifest {
  const kind = id.split('.')[0] as ComponentManifest['granularity']
  if (!GRANULARITIES.includes(kind)) throw new Error('Invalid fixture component id: ' + id)
  return {
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    modality,
    granularity: kind,
    inputs: [],
    children: null,
    themeTokens: { consumes: uses, optional: [] },
    assets: [],
    license: { source: 'test fixture', license: 'MIT', redistributable: true },
    timing: {},
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: {
      requiresThree: modality === 'three',
      requiresWebGL: modality === 'three',
      requiresPixi: false,
      perFrameRender: modality === 'three'
    },
    drawContract: { perFrameRender: modality === 'three', awaitReady: true, deterministic: true },
    failureHints: {}
  } as ComponentManifest
}
