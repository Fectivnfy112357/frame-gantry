import { writeRegistryIndex, REGISTRY_INDEX_PATH } from '@render-sdk/registry'

const root = new URL('../', import.meta.url).pathname
const index = writeRegistryIndex(root, REGISTRY_INDEX_PATH, new Date().toISOString())
console.log('[registry-index] entries=' + index.entries.length + ' -> ' + REGISTRY_INDEX_PATH)
for (const e of index.entries) console.log('  ' + e.id + '@' + e.version + '  ' + e.manifestDigest.slice(0, 12))
