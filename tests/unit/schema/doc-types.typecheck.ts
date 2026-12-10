import type {
  AudioScoreDoc,
  CameraDoc,
  CharacterDoc,
  DocVariantSet,
  MotionDoc,
  PlayDoc,
  StageDoc,
  TimelineDoc
} from '@framegantry/schema'

/**
 * 类型层判据（**不做运行期断言**，由 `npm run typecheck` 判）：
 * 资产文档的 `variants` 是**必填**，与 zod 的 `variantsSchema` 同一条铁律。
 *
 * 为什么单独一个文件、又不叫 `*.test.ts`：
 *  - tsconfig 的 include 覆盖 tests 目录下全部 .ts，所以这个文件会被 tsc 检查；
 *  - node --test 只收形如 <name>.test.ts 的文件，所以它不会被当成运行时用例（这里没有运行时判据）；
 *  - 一旦有人把某个文档的 `variants` 改回可选，下面两处会立刻红：
 *    ① `VariantsRequired<T>` 从 true 变 false（赋值不符）；
 *    ② 带 `@ts-expect-error` 的那行不再报错 → tsc 报「未使用的 @ts-expect-error」。
 */

/** 结构判据：`T` 的 `variants` 必须是非可选的 `Record<string, DocVariantSet>`。 */
type VariantsRequired<T> = T extends { variants: Record<string, DocVariantSet> } ? true : false

const characterOk: VariantsRequired<CharacterDoc> = true
const timelineOk: VariantsRequired<TimelineDoc> = true
const cameraOk: VariantsRequired<CameraDoc> = true
const stageOk: VariantsRequired<StageDoc> = true
const motionOk: VariantsRequired<MotionDoc> = true
const audioOk: VariantsRequired<AudioScoreDoc> = true
const playOk: VariantsRequired<PlayDoc> = true

/**
 * 反例：一份**其它字段都对、只缺 `variants`** 的 CharacterDoc 必须编译不过。
 * `@ts-expect-error` 只在这一行确实报错时才成立；把 variants 改回可选，这行就会变成
 * 「未使用的指令」并让 typecheck 失败——这正是这条判据要钉住的东西。
 */
// @ts-expect-error variants 必填：缺字段的 CharacterDoc 不成立
const missingVariants: CharacterDoc = {
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  atlas: { image: 'a.png', regions: [{ name: 'r', x: 0, y: 0, w: 1, h: 1 }] },
  bones: [{ id: 'root', length: 0 }],
  slots: [{ id: 's', bone: 'root', order: 1 }]
}

/** 正向对照：`variants: {}` 是合法值（「这份文档没有变体」）。 */
const withEmptyVariants: CharacterDoc = {
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  variants: {},
  atlas: { image: 'a.png', regions: [{ name: 'r', x: 0, y: 0, w: 1, h: 1 }] },
  bones: [{ id: 'root', length: 0 }],
  slots: [{ id: 's', bone: 'root', order: 1 }]
}

export const _typePins = [
  characterOk,
  timelineOk,
  cameraOk,
  stageOk,
  motionOk,
  audioOk,
  playOk,
  missingVariants,
  withEmptyVariants
]
