// Local static server for ordinary-page previews of the built extension pages (development only, never shipped).
// Usage: node ui/scripts/preview-server.mjs [port] [root]   ->  http://localhost:<port>/popup/quick.html?scenario=mixed
// [root] defaults to the repository; pass another extracted tree (for example an older commit) to compare pages.
// It serves only preview assets and injects ui/preview/mock-chrome.js into the two built pages; the pages themselves are the
// committed output in popup/. A preview is NOT an extension-popup test.
import http from "node:http"
import fs from "node:fs"
import path from "node:path"

const repo = path.resolve(import.meta.dirname, "..", "..")
const root = path.resolve(process.argv[3] ?? repo)
const port = Number(process.argv[2] || 8777)
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" }
const publicAsset = relative => !relative.includes('.local.') && (
  /^popup\/(?:[^/]+\.html|assets\/[^/]+\.(?:js|css|png|svg|woff2?|wasm))$/.test(relative) ||
  /^lib\/[a-z_]+\.js$/.test(relative) || /^icons\/[a-zA-Z0-9_-]+\.(?:png|svg)$/.test(relative) ||
  /^ui\/preview\/[a-zA-Z0-9_-]+\.js$/.test(relative)
)

const server = http.createServer((req, res) => {
    const host = req.headers.host || ''
    if (!/^(?:localhost|127\.0\.0\.1):\d+$/.test(host) ||
      (req.headers.origin && req.headers.origin !== `http://${host}`)) {
      res.writeHead(403).end('forbidden'); return
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return }
    let url, pathname
    try { url = new URL(req.url ?? '/', `http://${host}`); pathname = decodeURIComponent(url.pathname) }
    catch { res.writeHead(400).end('bad request'); return }
    // Tools of the preview always come from this repository, whatever tree is being served.
    const tool = pathname.startsWith("/ui/preview/")
    const base = tool ? repo : root
    const file = path.resolve(base, '.' + pathname)
    const relative = path.relative(base, file).replaceAll('\\', '/')
    if (!publicAsset(relative) || !fs.existsSync(file) || !fs.statSync(file).isFile() ||
      !fs.realpathSync(file).startsWith(fs.realpathSync(base) + path.sep)) {
      res.writeHead(404).end("not found")
      return
    }
    let body = fs.readFileSync(file)
    if (/^\/popup\/(quick|popup)\.html$/.test(url.pathname)) {
      body = Buffer.from(body.toString("utf8").replace("<head>", '<head><script src="/ui/preview/mock-chrome.js"></script>'))
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" }).end(req.method === 'HEAD' ? undefined : body)
  })
server.listen(port, "127.0.0.1", () => console.log(`preview http://localhost:${server.address().port}/popup/quick.html?scenario=mixed`))
