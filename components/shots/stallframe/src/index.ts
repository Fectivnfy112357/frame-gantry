// G15 的真实链路夹具：第 1 帧用一个纯 CPU 循环制造 >3s 的帧间隔（宿主 watchdog 应阻断）。
// 不能用 Date.now()/performance.now()：hyperframes lint 会判 non_deterministic_code（G7 block）。
// 循环上界是常量、无时钟无随机，代价只是耗时（本机约数秒）。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="bar" style="position:absolute;left:0;top:150px;width:40px;height:24px;background:var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    if (ctx.frameIndex === 1) {
      let acc = 0
      // 上界必须远高于 stall-gap（3000ms）：1.2e10 实测约 2.5–3.9s，正好压在阈值边缘会抖；
      // watchdog 到 3s 就会杀掉进程，所以循环再长也不额外花时间。
      for (let i = 0; i < 60000000000; i++) {
        acc = (acc + i) | 0
      }
      if (acc === 12345) console.warn('unreachable')
    }
    const bar = ctx.el.querySelector('.bar')
    if (bar) bar.style.left = (ctx.frameIndex % 20) * 8 + 'px'
  }
}
