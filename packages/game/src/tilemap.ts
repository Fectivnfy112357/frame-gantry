export interface TileMapSpec {
  columns: number
  rows: number
  /** 行优先的 tile id 表；长度必须 >= columns*rows */
  data: number[]
}

/** 越界返回 null（不用 0 冒充「空瓦片」，0 是合法的 tile id）。 */
export function tileAt(map: TileMapSpec, column: number, row: number): number | null {
  if (!Number.isInteger(column) || !Number.isInteger(row)) return null
  if (column < 0 || row < 0 || column >= map.columns || row >= map.rows) return null
  const i = row * map.columns + column
  const v = map.data[i]
  return typeof v === 'number' ? v : null
}

/** 扫描一行的可见 tile（供逐帧绘制用；不做裁剪，裁剪属于组件）。 */
export function tileRow(map: TileMapSpec, row: number): Array<number | null> {
  const out: Array<number | null> = []
  for (let c = 0; c < map.columns; c++) out.push(tileAt(map, c, row))
  return out
}
