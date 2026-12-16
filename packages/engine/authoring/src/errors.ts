/**
 * 造型求解的具名错误。
 *
 * 一条判据式的话：**求解函数遇到越界输入必须抛带错误码与 JSON 指针的错误，不许返回一个「差不多」的结果。**
 * 造型是作者面，静默降级在这里的代价最大——作者会把引擎的将错就错当成自己的写法问题。
 *
 * 码形：E_AUTHORING_<成员域>_<原因>，成员域取名字表里的驼峰形（PATH / OFFSET / BOOL …），
 * 这样「哪个成员报的」从错误串就能读出来，不需要第二张对照表。
 */
export class AuthoringError extends Error {
  readonly reason: string
  readonly code: string
  readonly path: string
  constructor(code: string, path: string, message: string) {
    super(code + ': ' + path + ': ' + message)
    this.name = 'AuthoringError'
    this.reason = message
    this.code = code
    this.path = path
  }
}

/** 抛具名错误。返回 never，调用点不需要再 return。 */
export function fail(code: string, path: string, message: string): never {
  throw new AuthoringError(code, path, message)
}
