import { registerGate } from './registry.ts'
import { g01 } from './pre/g01-schema.ts'
import { g02 } from './pre/g02-slot.ts'
import { g03 } from './pre/g03-theme.ts'
import { g04 } from './pre/g04-comp.ts'
import { g05 } from './pre/g05-asset.ts'
import { g06 } from './pre/g06-host.ts'
import { g07 } from './pre/g07-lint.ts'
import { g09 } from './pre/g09-refs.ts'
import { g10 } from './pre/g10-scale.ts'
import { g11a } from './pre/g11a-env.ts'
import { g11c } from './pre/g11c-argv.ts'
import { g08 } from './probe/g08-ready.ts'
import { g11b } from './probe/g11b-backend.ts'
import { g11bRender } from './mid/g11b-render.ts'
import { g12 } from './mid/g12-exit.ts'
import { g3b } from './mid/g03b-guard.ts'
import { g14 } from './mid/g14-frames.ts'
import { g15 } from './mid/g15-stall.ts'
import { g18 } from './post/g18-black.ts'
import { g19 } from './post/g19-cut.ts'
import { g20 } from './post/g20-color.ts'
import { g17 } from './post/g17-int.ts'
import { g21 } from './post/g21-audio.ts'
import { g23 } from './post/g23-attr.ts'
import { g25 } from './publish/g25-publish.ts'
import { g27 } from './publish/g27-deps.ts'
import { g29 } from './publish/g29-theme-audit.ts'
import { g30 } from './publish/g30-version.ts'
import { g28 } from './publish/g28-chrome.ts'
import { g31 } from './publish/g31-deliver.ts'

let registered = false

/** 按 §4.2 的顺序注册（段内顺序即执行顺序）。 */
export function registerAllGates(): void {
  if (registered) return
  registered = true
  for (const g of [
    g01,
    g02,
    g03,
    g04,
    g05,
    g06,
    g07,
    g09,
    g10,
    g11a,
    g11c,
    g08,
    g11b,
    g11bRender,
    g12,
    g3b,
    g14,
    g15,
    g17,
    g18,
    g19,
    g20,
    g21,
    g23,
    g25,
    g27,
    g28,
    g29,
    g30,
    g31
  ]) {
    registerGate(g)
  }
}
