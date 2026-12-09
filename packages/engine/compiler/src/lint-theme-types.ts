export type LintThemeRuleId =
  | 'LINT-THEME-001'
  | 'LINT-THEME-002'
  | 'LINT-THEME-003'
  | 'LINT-THEME-004'
  | 'LINT-THEME-005'
  | 'LINT-THEME-006'
  | 'LINT-THEME-007'

export interface LintThemeFinding {
  ruleId: LintThemeRuleId
  file: string
  line: number
  text: string
  token?: string
}

export interface RegisteredWaiver {
  ruleId: string
  file: string
  line: number
  subject: string
  approver: string
  expiresAtVersion: string
}
