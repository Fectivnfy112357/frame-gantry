// Bake the paired lamps and the contact patch together, in metres relative to the chassis.
// Increasing V points towards the front bumper after rotating the plane onto the road.
function footprint(T) {
  const width = 96,
    height = 384
  const pixels = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) {
    const z = 7 - (20 * (row + 0.5)) / height
    const front = -z - 2.52,
      back = z - 2.47
    for (let col = 0; col < width; col++) {
      const x = Math.abs((6 * (col + 0.5)) / width - 3)
      const shadow = 0.86 * Math.exp(-((x / 1.2) ** 4 + (z / 2.57) ** 6))
      const wheel = 0.72 * Math.exp(-(((x - 0.98) / 0.23) ** 2 + ((Math.abs(z) - 1.56) / 0.4) ** 2))
      // A narrow reflection along the lane softens into the wider light cone.
      const head =
        front > 0
          ? (1 - Math.exp(-front * 3)) *
            (0.48 * Math.exp(-(((x - 0.69) / 0.23) ** 2 + front / 1.6)) +
              0.2 * Math.exp(-(((x - 0.69) / (0.48 + front * 0.1)) ** 2 + (front / 4.6) ** 2)))
          : 0
      const tail =
        back > 0
          ? (1 - Math.exp(-back * 5)) *
            (0.64 * Math.exp(-(((x - 0.67) / 0.28) ** 2 + back / 0.89)) +
              0.21 * Math.exp(-((x / 1.08) ** 4 + (back / 1.8) ** 2)))
          : 0
      const alpha = 1 - (1 - shadow) * (1 - wheel) * (1 - head - tail)
      if (alpha < 1 / 510) continue
      const i = (row * width + col) * 4
      pixels[i] = Math.round((194 * head + 255 * tail) / alpha)
      pixels[i + 1] = Math.round((226 * head + 8 * tail) / alpha)
      pixels[i + 2] = Math.round((255 * head + 3 * tail) / alpha)
      pixels[i + 3] = Math.round(255 * alpha)
    }
  }
  const map = new T.DataTexture(pixels, width, height)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

export function vehicleLight(T, parent, cars, side) {
  const plane = new T.PlaneGeometry(6, 20).rotateX(-Math.PI / 2).translate(0, 0, -3)
  if (side < 0) plane.rotateY(Math.PI)
  const material = new T.MeshBasicMaterial({ map: footprint(T), transparent: true, depthWrite: false })
  const mesh = new T.InstancedMesh(plane, material, cars.length)
  const matrix = new T.Matrix4()
  cars.forEach(({ x, z }, i) => mesh.setMatrixAt(i, matrix.makeTranslation(x, 0.021, z)))
  parent.add(mesh)
}
