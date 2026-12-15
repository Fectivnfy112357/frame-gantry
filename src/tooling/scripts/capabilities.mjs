import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { findComponentDir, loadManifest } from '@framegantry/registry'
import { domains, bindDomain, validateSceneDoc } from '@framegantry/scene3d'
import { buildCatalog } from '../../../packages/sdk/api/src/catalog-source.ts'

export function generateCapabilities(root) {
  const operations = []
  for (const [domain, members] of Object.entries(domains)) {
    // 工厂只绑定依赖，生成描述不创建场景或 GPU 对象。
    bindDomain(members, {})
    for (const [member, { bind: _bind, acceptsScene, component: id, ...description }] of Object.entries(members)) {
      const name = domain + '.' + member
      const dir = findComponentDir(root, id)
      const manifest = loadManifest(root, id)
      if (!dir || !manifest || description.resources.some((key) => manifest.capabilities[key] !== true))
        throw Error('E_DOMAIN_RESOURCE: ' + name + ' ' + id)
      const scene = manifest.assets.find((asset) => asset.required && asset.kind === 'scene')
      if (!scene) throw Error('E_DOMAIN_RESOURCE: missing scene ' + name)
      for (const asset of manifest.assets.filter((a) => a.required)) {
        const data = readFileSync(join(dir, asset.path))
        if (data.length !== asset.bytes || createHash('sha256').update(data).digest('hex') !== asset.sha256)
          throw Error('E_DOMAIN_RESOURCE: ' + id + '/' + asset.path)
      }
      const doc = validateSceneDoc(JSON.parse(readFileSync(join(dir, scene.path), 'utf8')))
      if (!acceptsScene(doc)) throw Error('E_DOMAIN_RESOURCE: ' + name + ' is not supported by scene of ' + id)
      const component = { id, version: manifest.version }
      operations.push({
        name,
        ...description,
        component,
        manifest: relative(root, join(dir, 'manifest.json')).split('\\').join('/'),
        inputs: manifest.inputs,
        assets: manifest.assets,
        example: { path: 'subject', stage: manifest.modality, component }
      })
    }
  }
  return JSON.stringify({ ...buildCatalog(), domains: operations }, null, 2) + '\n'
}
