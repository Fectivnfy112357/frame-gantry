import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { BUILTIN_PRIMITIVES } from '../../..//packages/engine/compiler/src/primitives/builtin.ts'
import { AUTHORING_DOC_KINDS } from '../../..//packages/engine/schema/src/docs/types.ts'
import { AUTHORING_CATALOG } from '../../..//packages/engine/authoring/src/catalog.ts'
import { describe } from '../../..//packages/sdk/api/src/describe.ts'

const ROOT = process.cwd()

function hasSchemaPath(params, path) {
  let node = params
  for (const part of path.split('.')) {
    const properties = node?.properties ?? {}
    if (!(part in properties)) return false
    node = properties[part]
  }
  return true
}

export function checkParameterCoverage(params, defaults, label) {
  const problems = []
  const properties = params?.properties ?? {}
  const required = new Set(params?.required ?? [])
  const groups = params?.branchGroups ?? []
  for (const group of groups) {
    const referenced =
      group.relation === 'conditional-default' ? Object.keys(group.defaults ?? {}) : (group.members ?? [])
    for (const name of referenced) {
      if (!(name in properties))
        problems.push(label + ': branch group ' + group.id + ' references unknown parameter ' + name)
    }
    if (group.relation === 'exactly-one' && (group.members?.length ?? 0) < 2)
      problems.push(label + ': branch group ' + group.id + ' must name at least two alternatives')
  }
  for (const name of Object.keys(defaults ?? {})) {
    if (!hasSchemaPath(params, name)) problems.push(label + ': default references unknown parameter ' + name)
  }
  for (const name of Object.keys(properties)) {
    const isRequired = required.has(name)
    // For a required object argument, defaults under its object value describe its optional fields.
    const hasDefault =
      !isRequired && (Object.hasOwn(defaults ?? {}, name) || Object.hasOwn(properties[name] ?? {}, 'default'))
    const inBranchGroup = groups.some((group) =>
      group.relation === 'conditional-default'
        ? Object.hasOwn(group.defaults ?? {}, name)
        : (group.members ?? []).includes(name)
    )
    const methods = Number(isRequired) + Number(hasDefault) + Number(inBranchGroup)
    if (methods === 0)
      problems.push(label + ': parameter ' + name + ' needs required, a real default, or a declared branch group')
    else if (methods > 1) problems.push(label + ': parameter ' + name + ' has multiple coverage methods')
  }
  return problems
}

function sampleDirectories(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return []
    const path = resolve(dir, entry.name)
    const children = readdirSync(path)
    const isSample = children.includes('doc.json') || children.includes('call.json')
    return isSample ? [path] : sampleDirectories(path)
  })
}

export function checkDescribeSync() {
  const problems = []
  const result = describe()
  const primitives = BUILTIN_PRIMITIVES.map((item) => item.name).sort()
  const authoring = Object.keys(AUTHORING_CATALOG).sort()
  const describedPrimitive = result.namespaces
    .slice(0, primitives.length)
    .map((item) => item.namespace + '.' + item.member)
    .sort()
  const describedAuthoring = result.namespaces
    .slice(primitives.length)
    .map((item) => item.namespace + '.' + item.member)
    .sort()
  for (const name of primitives)
    if (!describedPrimitive.includes(name)) problems.push('missing primitive in describe: ' + name)
  for (const name of describedPrimitive)
    if (!primitives.includes(name)) problems.push('unknown primitive in describe: ' + name)
  for (const name of authoring)
    if (!describedAuthoring.includes(name)) problems.push('missing authoring member in describe: ' + name)
  for (const name of describedAuthoring)
    if (!authoring.includes(name)) problems.push('unknown authoring member in describe: ' + name)

  const docKinds = [...AUTHORING_DOC_KINDS].sort()
  const schemaKinds = Object.keys(result.docs.schemas).sort()
  for (const kind of docKinds) if (!schemaKinds.includes(kind)) problems.push('missing schema for DocKind: ' + kind)
  for (const kind of schemaKinds) if (!docKinds.includes(kind)) problems.push('schema without DocKind: ' + kind)

  for (const entry of result.namespaces) {
    problems.push(...checkParameterCoverage(entry.params, entry.defaults, entry.namespace + '.' + entry.member))
    if (!entry.params || !Array.isArray(entry.errors) || !Array.isArray(entry.examples) || entry.examples.length === 0)
      problems.push(entry.namespace + '.' + entry.member + ': incomplete descriptor')
    for (const sample of entry.examples) {
      const full = resolve(ROOT, sample)
      if (!existsSync(full))
        problems.push(entry.namespace + '.' + entry.member + ': missing example directory ' + sample)
    }
  }

  const examplesRoot = resolve(ROOT, 'packages/sdk/api/examples')
  const allSamples = sampleDirectories(examplesRoot).sort()
  const referencedSamples = new Set(
    result.namespaces.flatMap((entry) => entry.examples.map((sample) => resolve(ROOT, sample)))
  )
  for (const sample of allSamples)
    if (!referencedSamples.has(sample))
      problems.push('unreferenced example directory: ' + sample.replace(ROOT + '/', ''))
  for (const sample of referencedSamples)
    if (!allSamples.includes(sample))
      problems.push('example reference is not an executable directory: ' + sample.replace(ROOT + '/', ''))
  return problems
}

if (process.argv.includes('--probe-uncovered')) {
  const problems = checkParameterCoverage(
    {
      type: 'object',
      properties: { requiredValue: { type: 'string' }, unclassifiedValue: { type: 'string' } },
      required: ['requiredValue']
    },
    {},
    'synthetic'
  )
  const caught = problems.some((problem) =>
    problem.includes('unclassifiedValue needs required, a real default, or a declared branch group')
  )
  if (!caught) {
    process.stderr.write('sdk:describe-sync NEGATIVE-PROBE FAIL (uncovered optional parameter was not rejected)\n')
    process.exitCode = 1
  } else {
    process.stderr.write(
      'sdk:describe-sync NEGATIVE-PROBE FAIL (synthetic uncovered parameter rejected)\n' +
        problems.map((x) => '- ' + x).join('\n') +
        '\n'
    )
    process.exitCode = 1
  }
} else {
  const problems = checkDescribeSync()
  if (problems.length) {
    process.stderr.write(
      'sdk:describe-sync FAIL (' + problems.length + ' mismatches)\n' + problems.map((x) => '- ' + x).join('\n') + '\n'
    )
    process.exitCode = 1
  } else {
    const result = describe()
    process.stdout.write(
      'sdk:describe-sync PASS primitives=' +
        result.observations.primitiveCount +
        ' authoring=' +
        result.observations.authoringCount +
        ' docKinds=' +
        result.observations.docKindCount +
        '\n'
    )
  }
}
