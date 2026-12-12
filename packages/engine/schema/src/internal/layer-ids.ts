/**
 * 分层捕获的层标识：与宿主页的 z-index 同源（设计 §8.3）。
 *
 * backdrop(z=0) 是铺底容器；three(z=1) / pixi(z=2) / dom(z=3) 是三种绘制表面。
 * 「显示参考层」= pixi + dom（含 UI/字幕/视频这类不走场景色彩管线的层）：
 * 调色作用到它们身上必须显式承认（与 film 作用域同一条规矩）。
 */
export type CaptureLayerId = 'backdrop' | 'three' | 'pixi' | 'dom'

/** 合成顺序的唯一产源：从小到大即「后画的盖住先画的」。 */
export const CAPTURE_LAYER_ORDER: readonly CaptureLayerId[] = ['backdrop', 'three', 'pixi', 'dom']

/** 显示参考层：调色碰到它们必须声明 includesDisplayReference。 */
export const DISPLAY_REFERENCE_LAYERS: readonly CaptureLayerId[] = ['pixi', 'dom']
