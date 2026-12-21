export default {
  mount(_el, opts) {
    const T = opts.three
    const crop = { kind: 'crop', rect: [90, 18, 58, 92] }
    const blur = { kind: 'blur', footprintPx: 10 }
    const order = opts.slots.order
    const glow = order === 'glow'
    // At distance 64 with a 90° vertical field, one world unit is one output pixel.
    opts.camera.fov = 90
    opts.camera.position.set(0, 0, 64)
    opts.camera.lookAt(0, 0, 0)
    opts.camera.updateProjectionMatrix()
    const ink = new T.Mesh(new T.PlaneGeometry(52, 52), opts.material('color.accent', { emissive: 'color.accent' }))
    ink.position.x = -28
    opts.scene.add(ink)
    if (glow) {
      const lamp = new T.Mesh(new T.PlaneGeometry(10, 52), opts.material('color.text', { emissive: 'color.text' }))
      lamp.position.x = 28
      opts.scene.add(lamp)
      opts.layerEffects([{ kind: 'glow', footprintPx: 10, gain: 1 }], { emissive: [lamp] })
    } else {
      opts.layerEffects(order === 'crop-first' ? [crop, blur] : [blur, crop])
    }
  },
  drawAt() {}
}
