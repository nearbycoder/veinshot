import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bin } from './build.mjs'

const types = {
  '.js':'text/javascript', '.html':'text/html', '.css':'text/css', '.json':'application/json',
  '.wasm':'application/wasm', '.webmanifest':'application/manifest+json', '.webp':'image/webp',
  '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.mp4':'video/mp4',
  '.webm':'video/webm', '.vtt':'text/vtt', '.txt':'text/plain',
  '.ogg':'audio/ogg', '.mp3':'audio/mpeg', '.woff2':'font/woff2',
}

export function serve(port = 0, host = '127.0.0.1') {
  const server = createServer(async (req, res) => {
    try {
      const uri = new URL(req.url,'http://localhost')
      let path = resolve(bin, '.' + decodeURIComponent(uri.pathname))
      if (path !== bin && !path.startsWith(bin+sep)) throw new Error('Outside web root')
      if ((await stat(path)).isDirectory()) {
        if (!uri.pathname.endsWith('/')) {
          res.writeHead(308,{ Location: encodeURI(uri.pathname + '/') + uri.search })
          return res.end()
        }
        path = join(path,'index.html')
      }
      const data = await readFile(path)
      res.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream')
      res.setHeader('Cache-Control','no-store')
      res.setHeader('Permissions-Policy','xr-spatial-tracking=(self)')
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
      res.setHeader('Accept-Ranges','bytes')
      if (range) {
        const hi = Math.min(data.length-1,Number(range[2]||data.length-1))
        if (Number(range[1])>hi) {
          res.writeHead(416,{'Content-Range':`bytes */${data.length}`})
          return res.end()
        }
        res.setHeader('Content-Length',hi-Number(range[1])+1)
        res.writeHead(206,{'Content-Range':`bytes ${range[1]}-${hi}/${data.length}`})
        return res.end(data.subarray(Number(range[1]),hi+1))
      }
      res.setHeader('Content-Length', data.length)
      res.end(data)
    } catch { res.writeHead(404).end('Page not found') }
  })
  return new Promise((ok, fail) => {
    server.on('error',fail).listen(port,host,()=>ok({server, url: `http://${host}:${server.address().port}/`}))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {url} = await serve(Number(process.env.PORT || 4173), process.env.HOST || '127.0.0.1')
  console.log('Veinshot at', url)
}
