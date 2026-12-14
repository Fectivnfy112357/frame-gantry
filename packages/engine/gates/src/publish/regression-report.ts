import { checkRegressionReportShape, type RegressionReport } from '@framegantry/schema'

const requiredItems = ['sequentialRerender', 'seek', 'spec', 'validator'] as const
export const requiredRegressionChecks = requiredItems.join(' + ')

export function inspectRegressionReport(report: RegressionReport) {
  const shape = checkRegressionReportShape(report)
  if (!shape.ok) return { malformed: true as const, failure: shape.issues.join('; '), missing: [] }
  const missing = requiredItems.filter((key) => report[key] === undefined)
  const failed = requiredItems.filter((key) => report[key]?.status === 'fail')
  const failure =
    report.status === 'fail' ? 'fail' : failed.length ? 'pass with failing items: ' + failed.join(',') : undefined
  return { malformed: false as const, failure, missing }
}
