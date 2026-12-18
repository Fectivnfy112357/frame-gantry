import { readFileSync } from 'node:fs'
import type { ComponentManifest } from '@framegantry/schema'
import type { buildCatalog } from './catalog-source.ts'
export interface DescribeEntry {
  namespace: string
  member: string
  params: Record<string, unknown>
  defaults: Record<string, unknown> | unknown[]
  returns: Record<string, unknown>
  determinism: string
  errors: string[]
  since: string
  examples: string[]
  summary: string
}

interface DomainDescription {
  name: string
  component: { id: string; version: string }
  manifest: string
  inputs: ComponentManifest['inputs']
  assets: ComponentManifest['assets']
  resources: string[]
  field: string
  result: string
  phase: string
  constraints: string
  level: string
  example: { path: string; stage: string; component: { id: string; version: string } }
}
export interface ComponentDomainDescription {
  name: string
  audience: 'component-developer'
  entry: string
  phase: string
  input: string
  units: string
  constraints: string
  missing: string
  result: readonly string[]
  resources: readonly string[]
  example: Record<string, unknown>
}
export interface DescribeResult {
  assembly: ReturnType<typeof buildCatalog>['assembly']
  domains: DomainDescription[]
  componentDomains: ComponentDomainDescription[]
  namespaces: DescribeEntry[]
  docs: { kinds: string[]; schemas: Record<string, unknown> }
  observations: { primitiveCount: number; authoringCount: number; docKindCount: number }
}

function readSchema(file: string): unknown {
  return JSON.parse(
    readFileSync(new URL('../../../engine/schema/src/json-schema/docs/' + file, import.meta.url), 'utf8')
  ) as unknown
}

const AUTHORING_EXAMPLES: Record<string, string[]> = {
  geometry: ['shape-basic', 'figure-basic'],
  linkage: ['linkage-basic'],
  typography: ['type-title'],
  shading: ['raster-chain'],
  motion: ['motion-basic']
}

export function describe(query?: string): DescribeResult {
  const {
    assembly,
    entries,
    docs: files,
    domains,
    componentDomains
  } = JSON.parse(
    readFileSync(new URL('../../../../components/registry/capabilities.json', import.meta.url), 'utf8')
  ) as ReturnType<typeof buildCatalog> & {
    domains: DomainDescription[]
    componentDomains: ComponentDomainDescription[]
  }
  const authoring = JSON.parse(
    readFileSync(new URL('../../../engine/authoring/catalog.json', import.meta.url), 'utf8')
  ) as { members: Array<Record<string, unknown>> }
  const members: DescribeEntry[] = authoring.members.map((entry) => {
    const name = String(entry.name)
    const [namespace = '', member = ''] = name.split('.')
    const examples = AUTHORING_EXAMPLES[String(entry.dir)]
    if (!examples) throw new Error('Missing authoring example for ' + name)
    return {
      namespace,
      member,
      params: entry.params as Record<string, unknown>,
      defaults: entry.defaults as Record<string, unknown>,
      returns: { type: 'object', description: String(entry.summary) },
      determinism: String(entry.level) + ' authoring solve; explicit inputs, no wall clock.',
      errors: entry.errors as string[],
      since: String(entry.since),
      examples: examples.map((dir) => 'packages/sdk/api/examples/authoring/' + dir),
      summary: String(entry.summary)
    }
  })
  const queryText = query?.trim()
  const all = [...entries, ...members]
  const filtered = queryText
    ? all.filter((x) => x.namespace === queryText || x.namespace.startsWith(queryText + '.') || x.member === queryText)
    : all
  const docs = {
    kinds: files.map(([kind]) => kind!),
    schemas: Object.fromEntries(files.map(([kind, file]) => [kind, readSchema(file!)]))
  }
  return {
    assembly,
    domains: domains.filter((op) => !queryText || op.name === queryText || op.name.startsWith(queryText + '.')),
    componentDomains: componentDomains.filter(
      (op) => !queryText || op.name === queryText || op.name.startsWith(queryText + '.')
    ),
    namespaces: filtered,
    docs,
    observations: { primitiveCount: entries.length, authoringCount: members.length, docKindCount: docs.kinds.length }
  }
}

export const describeToolchain = describe
