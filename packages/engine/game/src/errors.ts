/** 游戏原语的具名结构错误；调用方可按 code 处理，不解析 message。 */
export class GameFunctionError extends Error {
  readonly code: string
  readonly pointer: string

  constructor(code: string, pointer: string, message: string) {
    super(code + ' at ' + (pointer || '/') + ': ' + message)
    this.name = 'GameFunctionError'
    this.code = code
    this.pointer = pointer
  }
}

export function gameFail(code: string, pointer: string, message: string): never {
  throw new GameFunctionError(code, pointer, message)
}
