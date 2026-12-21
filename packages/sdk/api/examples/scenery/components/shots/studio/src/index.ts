export default {
  mount(el, opts) {
    const T = opts.three
    const sculpture = new T.Mesh(new T.TorusKnotGeometry(0.62, 0.19, 96, 16), opts.material('color.accent'))
    sculpture.castShadow = true
    sculpture.receiveShadow = true
    const floor = new T.Mesh(new T.PlaneGeometry(9, 9), opts.material('color.surface'))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -1.12
    floor.receiveShadow = true
    opts.scene.add(floor, sculpture)
    opts.light('ambient')
    opts.studioLighting({
      subject: sculpture,
      keyDirection: [3, 4, 5],
      sourceRange: [3, 7],
      fillRatio: 0.4,
      rimRatio: 0.22
    })
    opts.camera.position.set(0, 1.2, 4.8)
    opts.camera.lookAt(0, 0, 0)
    el.sculpture = sculpture
  },
  drawAt({ el, clock }) {
    const seconds = clock.localFrame / clock.fps
    el.sculpture.rotation.y = seconds * Math.PI
    el.sculpture.position.x = Math.sin(seconds * Math.PI) * 0.45
  }
}
