// 实验入口。构建时注入当前引擎和预设，隔离耗时合成，只接收最后一张位图。
const source = new Blob([__MACRO_WORKER__], { type: 'text/javascript' })
const pending = new WeakMap()
export function mount(view, design = {}) {
  pending.get(view)?.abort()
  const request = new AbortController()
  pending.set(view, request)
  const url = URL.createObjectURL(source)
  const job = new Worker(url)
  return new Promise((resolve, reject) => {
    request.signal.onabort = () => reject(request.signal.reason)
    job.onerror = (e) => reject(new Error(e.message))
    job.onmessage = ({ data: { image, layers, center } }) => {
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('bitmaprenderer').transferFromImageBitmap(image)
      view.replaceChildren(canvas)
      resolve({ layers, center })
    }
    job.postMessage(design)
  }).finally(() => {
    job.terminate()
    URL.revokeObjectURL(url)
    if (pending.get(view) === request) pending.delete(view)
  })
}
