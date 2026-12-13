import { manifestKey } from '@framegantry/schema'
import { checkInputs } from '@framegantry/registry'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const slotValuesGate: Gate = {
  id: 'G2',
  stage: 'A',
  title: '槽位',
  run(ctx: GateContext) {
    const out = []
    for (const inst of ctx.plan.components) {
      const m = ctx.manifestSet.get(manifestKey(inst.id, inst.version))
      if (!m) continue
      const slots = ctx.slotsByPath?.[inst.instancePath] ?? {}
      for (const v of checkInputs(m.inputs, slots, inst.instancePath)) {
        out.push(
          makeVerdict({
            gateId: 'G2',
            ruleId: v.ruleId,
            status: 'block',
            objectKind: 'component',
            objectId: inst.id + '@' + inst.version,
            field: 'manifest.' + v.field,
            current: v.message,
            limit: 'within the declared input constraints',
            remediation:
              v.ruleId === 'G2/SLOT-MAXLEN'
                ? 'shorten slots.' +
                  v.field.replace(/^inputs\[/, '').replace(/\]$/, '') +
                  ' to at most ' +
                  String(
                    m.inputs.find((input) => 'inputs[' + input.name + ']' === v.field)?.maxLength ??
                      'the declared maxLength'
                  ) +
                  ' Unicode code points'
                : 'adjust slots.' + v.field.replace(/^inputs\[/, '').replace(/\]$/, '') + ' to satisfy manifest.inputs',
            evidence: 'plan.json#/components/' + inst.instancePath,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G2',
          ruleId: 'G2/SLOT-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.project.id,
          current: 'all slots satisfy manifest.inputs',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
