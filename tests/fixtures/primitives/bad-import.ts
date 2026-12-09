// 故障夹具：原语模块不得 import 运行层（会在编译期被拒绝）。
import { sha256Hex } from '@framegantry/schema'

export default {
  name: 'sample.bad',
  kind: 'draw',
  fn() {
    return sha256Hex('x')
  }
}
