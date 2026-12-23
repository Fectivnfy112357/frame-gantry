import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fps } from './src/flight.mjs'

// WebGL 的第一行在底部。由编码器翻转行序，同时完成线性缓冲读回后的像素格式转换。
function encodeArgs(root, shot, movie) {
  const input = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-n',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    shot.width + 'x' + shot.height,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0'
  ]
  if (!movie)
    return [
      ...input,
      '-vf',
      'vflip',
      '-c:v',
      'png',
      '-compression_level',
      '2',
      '-start_number',
      '0',
      join(root, 'readback-%d.png')
    ]
  return [
    ...input,
    '-i',
    join(root, 'transit.wav'),
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-filter_threads',
    '4',
    '-vf',
    'vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v',
    'h264_nvenc',
    '-preset',
    'p5',
    '-tune',
    'hq',
    '-rc',
    'vbr',
    '-cq',
    '16',
    '-b:v',
    '0',
    '-colorspace',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_primaries',
    'bt709',
    '-c:a',
    'aac',
    '-b:a',
    '256k',
    '-movflags',
    '+faststart',
    movie
  ]
}

// 仅限本机的单次写入通道。每个 POST 必须恰好包含下一帧，写入管道的背压传回浏览器。
export async function frameStream(root, shot, movie, count) {
  const token = '/' + randomBytes(32).toString('hex') + '/'
  let index = 0,
    writing = false,
    failure
  const fail = (e) => {
    failure ??= e
  }
  const server = createServer(async (req, res) => {
    if (
      req.method !== 'POST' ||
      writing ||
      index >= count ||
      req.url !== token + index ||
      Number(req.headers['content-length']) !== shot.width * shot.height * 4
    ) {
      res.writeHead(400).end()
      return
    }
    writing = true
    try {
      for await (const chunk of req) {
        if (failure) throw failure
        if (!encoder.stdin.write(chunk)) await once(encoder.stdin, 'drain')
      }
      if (!req.complete || failure) throw failure ?? Error('incomplete RGBA frame')
      index++
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end()
    } catch (error) {
      fail(error)
      res.writeHead(500).end()
    } finally {
      writing = false
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const encoder = spawn('ffmpeg', encodeArgs(root, shot, movie), {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'inherit']
  })
  encoder.stdin.on('error', fail)
  encoder.on('error', fail)
  const done = new Promise((resolve) =>
    encoder.on('close', (code) => {
      if (code !== 0) fail(Error('FFmpeg exited ' + code))
      resolve()
    })
  )
  return {
    url: 'http://127.0.0.1:' + server.address().port + token,
    async finish() {
      encoder.stdin.end()
      await done
      if (failure) throw failure
      if (index !== count) throw Error('incomplete frame stream ' + index + '/' + count)
    },
    async close() {
      server.close()
      server.closeAllConnections()
      if (encoder.exitCode === null) encoder.kill()
      await done
    }
  }
}
