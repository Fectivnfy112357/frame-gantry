export default {
  mount(el, { scene, camera, three: T, slots, world, scene3d, material }) {
    world.motion('path', {
      partId: 'hinge',
      keys: [
        { frame: 0, position: [0, 0, 0] },
        { frame: 120, position: [1, 0, 0] }
      ]
    })
    world.bind('pose')
    const g = new T.PlaneGeometry(2, 2, 2, 1)
    const indices = [],
      weights = []
    for (let i = 0; i < 6; i++) {
      indices.push(i % 3 === 2 ? 1 : 0, 0, 0, 0)
      weights.push(1, 0, 0, 0)
    }
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4))
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
    const paint = material('color.accent', { emissive: 'color.accent' })
    paint.side = T.DoubleSide
    const mesh = new T.SkinnedMesh(g, paint)
    const base = new T.Bone(),
      wing = new T.Bone()
    base.add(wing)
    mesh.add(base)
    mesh.bind(new T.Skeleton([base, wing]))
    mesh.castShadow = slots.shadow === 'yes'
    const wall = new T.Mesh(new T.PlaneGeometry(10, 8), material('color.text'))
    wall.position.z = -1.25
    wall.receiveShadow = true
    const sun = new T.DirectionalLight()
    sun.intensity = 2.5
    sun.position.set(3, 0, 5)
    sun.castShadow = true
    scene.add(mesh, sun, sun.target, wall)
    camera.position.set(0, 0, 4)
    camera.lookAt(0, 0, 0)
    el.wing = wing
    el.board = scene3d.geom.deformation([{ surfaceId: 'fold', mesh }], { units: 'm', record: 'pose', archive: true })
  },
  drawAt({ el, world }) {
    const [sample] = world.read('pose')
    el.wing.rotation.y = (sample.position[0] * Math.PI * 2) / 3
    const surface = el.board.at(sample)
    surface.ray({ origin: [0.25, 0, 4], direction: [0, 0, -1], maxDistance: 8 })
  }
}
