export function districts() {
  let seed = 19851
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  // 四个地块抽取一块作普通街区，不把港池、轨道和码头计成建筑。
  const sites = []
  for (let ix = -25; ix < 25; ix++)
    for (let iz = -32; iz < 32; iz++) {
      const x = (ix + 0.5) * 125,
        z = (iz + 0.5) * 125
      if (Math.abs(x) < 500 && z < 250 && z > -1000) continue
      sites.push({ x, z })
    }
  for (let i = 0; i < sites.length; i += 4) {
    const plain = Math.floor(r() * 4)
    for (let j = 0; j < 4; j++) {
      const site = sites[i + j]
      site.kind =
        j === plain
          ? 'block'
          : [
              'obelisk',
              'fork',
              'orbit',
              'antenna',
              'gateway',
              'canopy',
              'terrace',
              'drum',
              'console',
              'fin',
              'spire',
              'vault'
            ][Math.floor(12 * r())]
      site.seed = Math.floor(r() * 2147483646) + 1
    }
  }
  // 入口与码头保留专门设计的信号塔，为其换出等量普通地块。
  for (const [x, z] of [
    [-187.5, 2312.5],
    [187.5, 2062.5],
    [-62.5, 1812.5],
    [62.5, 1937.5],
    [-312.5, -1062.5],
    [312.5, -1062.5],
    [-562.5, -562.5],
    [562.5, -562.5]
  ]) {
    const site = sites.find((p) => p.x === x && p.z === z)
    if (site.kind === 'block') sites.find((p) => p.z < -3000 && p.kind !== 'block').kind = 'block'
    site.kind = 'beacon'
  }
  return sites
}
