import { z } from 'zod'
import { projectSchema } from './project.ts'
import { manifestSchema } from './manifest.ts'
import { planSchema } from './plan.ts'

export interface SchemaError {
  instancePath: string
  keyword: string
  message: string
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: SchemaError[] }

function fromZod<T>(schema: z.ZodType<T>, input: unknown): ValidationResult<T> {
  const parsed = schema.safeParse(input)
  if (parsed.success) return { ok: true, value: parsed.data }
  return {
    ok: false,
    errors: parsed.error.issues.map((i) => ({
      instancePath: '/' + i.path.join('/'),
      keyword: i.code,
      message: i.message,
    })),
  }
}

export function validateProject(input: unknown): ValidationResult<unknown> {
  return fromZod(projectSchema as unknown as z.ZodType<unknown>, input)
}

export function validateManifest(input: unknown): ValidationResult<unknown> {
  return fromZod(manifestSchema as unknown as z.ZodType<unknown>, input)
}

export function validatePlan(input: unknown): ValidationResult<unknown> {
  return fromZod(planSchema as unknown as z.ZodType<unknown>, input)
}

/** 对已落盘的 JSON Schema 做校验（CT-SCHEMA-01 用：证明存在机器可校验形态，而不是只有 TS 类型）。 */
export function validateArtifactFact(
  schemaValidator: (data: unknown) => { valid: boolean; errors: SchemaError[] },
  data: unknown,
): { valid: boolean; errors: SchemaError[] } {
  return schemaValidator(data)
}
