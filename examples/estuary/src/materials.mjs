// 图集从左上向下排，三个纹理槽由整座城市共享。把选区写进 UV0，避免按广告复制贴图。
function panel(base, id) {
  const geometry = base.clone()
  const { uv } = geometry.attributes
  const col = id % 4,
    row = 7 - Math.floor(id / 4)
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (col + 0.006 + 0.988 * uv.getX(i)) / 4, (row + 0.006 + 0.988 * uv.getY(i)) / 8)
  }
  return geometry
}

// glass.png 横向 64 个开间，纵向 32 层。按建筑尺度分组，共享同一组窗格布局。
function curtain(base, round, bays, floors, offset) {
  const geometry = base.clone()
  const { uv, position, normal } = geometry.attributes
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.7) {
      // 屋面与底板取楼间暗带，避免把窗灯铺到楼顶。
      uv.setXY(i, 0.5, 6 / 2048)
      continue
    }
    const nx = normal.getX(i),
      nz = normal.getZ(i)
    const u = round
      ? uv.getX(i)
      : 0.5 + (Math.abs(nx) > Math.abs(nz) ? -Math.sign(nx) * position.getZ(i) : Math.sign(nz) * position.getX(i))
    uv.setXY(i, (u * bays + offset * 13) / 64, ((position.getY(i) + 0.5) * floors + offset * 7) / 32)
  }
  return geometry
}

function bucket(n) {
  return Math.max(1, Math.round(2 ** (Math.round(2 * Math.log2(n)) / 2)))
}

export function citySurfaces(ctx, { field, glass, ads }, hybrid = false) {
  const T = ctx.three
  const variants = new WeakMap()
  const materials = new Map()
  function variant(base, key, create) {
    if (!variants.has(base)) variants.set(base, new Map())
    const cache = variants.get(base)
    if (!cache.has(key)) cache.set(key, create())
    return cache.get(key)
  }
  function finish(kind, col, power) {
    const color = new T.Color(...col)
    // 不透明的室内层先绘制。单面玻璃混合室内颜色后写入深度，反射射线从玻璃表面出发。
    if (hybrid && (kind === 'glazing' || kind === 'canopy')) {
      const office = kind === 'glazing'
      const pane = new T.MeshPhysicalMaterial({
        color: office ? 0x7899b1 : 0x577489,
        metalness: office ? 0.67 : 0.58,
        roughness: office ? 0.066 : 0.096,
        clearcoat: office ? 0.93 : 0.7,
        clearcoatRoughness: office ? 0.035 : 0.06,
        transparent: true,
        opacity: office ? 0.32 : 0.41,
        depthWrite: true
      })
      pane.userData.rayStrength = 0.25
      return pane
    }
    switch (kind) {
      case 'screen':
        return new T.MeshPhysicalMaterial({
          color: 0x171d24,
          roughness: 0.32,
          clearcoat: 0.42,
          clearcoatRoughness: 0.185,
          emissive: 0xffffff,
          emissiveIntensity: power,
          emissiveMap: ads
        })
      case 'tubeLight':
        return new T.MeshStandardMaterial({
          color: 0x333b42,
          roughness: 0.32,
          emissive: color,
          emissiveIntensity: 1.34
        })
      case 'glazing':
        return new T.MeshPhysicalMaterial({
          color: 0xd3e2ed,
          metalness: 0.22,
          roughness: 0.027,
          transmission: 0.81,
          thickness: 0,
          ior: 1.52,
          clearcoat: 0.93,
          clearcoatRoughness: 0.035
        })
      case 'office':
        return new T.MeshStandardMaterial({
          color: 0x262833,
          roughness: 0.67,
          emissive: 0xffffff,
          emissiveMap: glass,
          emissiveIntensity: 3.1
        })
      case 'curtain':
        // 室内亮度来自幕墙图，外侧镀膜则反射真实邻楼、港池和灯牌。
        return new T.MeshPhysicalMaterial({
          color: color.multiplyScalar(0.68).lerp(new T.Color(0x829db1), 0.52),
          metalness: 0.64,
          roughness: 0.094,
          clearcoat: 0.9,
          clearcoatRoughness: 0.048,
          emissive: 0xffffff,
          emissiveMap: glass,
          emissiveIntensity: 0.89
        })
      case 'canopy':
        return new T.MeshPhysicalMaterial({
          color: 0x809ba7,
          roughness: 0.064,
          transmission: 0.69,
          thickness: 0.02,
          ior: 1.5,
          clearcoat: 0.7,
          clearcoatRoughness: 0.06
        })
      case 'paint': {
        const paint = new T.MeshPhysicalMaterial({
          color,
          metalness: 0.52,
          roughness: 0.235,
          clearcoat: 1,
          clearcoatRoughness: 0.09
        })
        if (hybrid) paint.userData.rayStrength = 0.19
        return paint
      }
      case 'alloy':
        return new T.MeshStandardMaterial({ color, metalness: 0.79, roughness: 0.54, roughnessMap: field })
      default:
        return new T.MeshStandardMaterial({
          color: color.multiplyScalar(0.76),
          metalness: 0.52,
          roughness: 0.87,
          roughnessMap: field
        })
    }
  }
  return function surface(type, k, col, v, w, h, d, baseGeometry) {
    let geometry = baseGeometry
    let kind = 'frame'
    if (k === 1 || k === 7) {
      kind = k === 7 ? 'office' : 'curtain'
      const round = type === 'tube' || type === 'rounded'
      const span = (w + d) * 0.5 * (type === 'rounded' ? 3.684 : round ? Math.PI : 1)
      const bays = k === 7 ? Math.round(span / 3.65) : bucket(span / 3.65)
      const floors = k === 7 ? Math.max(1, Math.round(h / 4.2)) : bucket(h / 4.5)
      const offset = Math.floor(v * 4)
      geometry = variant(baseGeometry, kind + '/' + bays + '/' + floors + '/' + offset, () =>
        curtain(baseGeometry, round, bays, floors, offset)
      )
    } else if (k === 2) kind = 'tubeLight'
    else if (k === 6) kind = 'glazing'
    else if (k === 3) {
      kind = 'screen'
      geometry = variant(baseGeometry, kind + '/' + v, () => panel(baseGeometry, v))
    } else if (type === 'canopy' || type === 'face') kind = 'canopy'
    else if (type === 'tube' || type === 'ring' || type === 'wire') kind = 'alloy'
    else if (k === 4) kind = 'paint'
    // 原灯箱功率连续变化，按半档合并，材质数不随地块数线性增长。
    const power = Math.round(col[0] * 2) / 2
    const key = kind + '/' + (kind === 'screen' ? power : col.join('/'))
    if (!materials.has(key)) materials.set(key, finish(kind, col, power))
    return { geometry, material: materials.get(key) }
  }
}
