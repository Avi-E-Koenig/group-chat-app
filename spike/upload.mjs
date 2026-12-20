// Spike 3: can a browser upload a photo straight to Neon Object Storage with a
// progress bar, read it back through a short-lived signed link, and does that
// link stop working when it expires?
//
// A tiny local server stands in for our Next.js app: it serves a page and a
// /presign endpoint (the app would check channel membership here). Headless
// Chromium plays the user. Each upload gets a unique key and is deleted at
// the end.
//
// Usage: set -a; . ~/.config/usuals/.env; set +a; node upload.mjs
import http from 'node:http'
import crypto from 'node:crypto'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const require = createRequire(execSync('npm root -g').toString().trim() + '/')
const { chromium } = require('playwright')

const Bucket = process.env.STORAGE_BUCKET
const s3 = new S3Client({ region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3, forcePathStyle: true })
const PORT = 4173
const READ_TTL_S = 5
const SIZE = 8 * 1024 * 1024 // a large phone photo
const keys = []

const page = `<!doctype html><meta charset=utf-8><title>upload spike</title>
<progress id=p max=100 value=0></progress>
<script>
window.runSpike = async () => {
  const out = { progress: [] }
  const blob = new Blob([crypto.getRandomValues(new Uint8Array(65536))], { type: 'image/jpeg' })
  const file = new Blob(Array.from({ length: ${SIZE / 65536} }, () => blob), { type: 'image/jpeg' })
  const { putUrl, getUrl, key } = await (await fetch('/presign?type=image/jpeg&size=' + file.size)).json()
  out.key = key
  const t0 = performance.now()
  out.put = await new Promise((resolve) => {
    const x = new XMLHttpRequest()
    x.open('PUT', putUrl)
    x.setRequestHeader('Content-Type', 'image/jpeg')
    x.upload.onprogress = (e) => { if (e.lengthComputable) { const pct = Math.round(e.loaded / e.total * 100); document.getElementById('p').value = pct; out.progress.push(pct) } }
    x.onload = () => resolve({ status: x.status, ms: Math.round(performance.now() - t0) })
    x.onerror = () => resolve({ status: 'network/CORS error', ms: Math.round(performance.now() - t0) })
    x.send(file)
  })
  try {
    const r = await fetch(getUrl)
    out.get = { status: r.status, bytes: (await r.arrayBuffer()).byteLength }
  } catch (e) { out.get = { status: 'network/CORS error: ' + e.message } }
  out.getUrl = getUrl
  await new Promise((r) => setTimeout(r, ${(READ_TTL_S + 3) * 1000}))
  try {
    const r = await fetch(getUrl)
    out.expired = { status: r.status }
  } catch (e) { out.expired = { status: 'network/CORS error: ' + e.message } }
  return out
}
</script>`

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  if (url.pathname === '/presign') {
    // The app: check membership, validate type and size, pick the key.
    const key = `spike/${crypto.randomUUID()}.jpg`
    keys.push(key)
    const putUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentType: url.searchParams.get('type'), ContentLength: Number(url.searchParams.get('size')) }), { expiresIn: 60 })
    const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: READ_TTL_S })
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ putUrl, getUrl, key }))
    return
  }
  res.writeHead(200, { 'content-type': 'text/html' }).end(page)
})
await new Promise((r) => server.listen(PORT, r))

const browser = await chromium.launch()
let result
try {
  const p = await browser.newPage()
  await p.goto(`http://localhost:${PORT}/`)
  result = await p.evaluate(() => window.runSpike())
  // The same expired link from Node, to see the real status code (a browser
  // may hide it behind a CORS error).
  const direct = await fetch(result.getUrl)
  result.expiredDirect = { status: direct.status, body: (await direct.text()).slice(0, 160) }
  // CORS headers the bucket sends for our origin.
  const pre = await fetch(result.getUrl.split('?')[0], { method: 'OPTIONS', headers: { Origin: `http://localhost:${PORT}`, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } })
  result.preflight = { status: pre.status, allowOrigin: pre.headers.get('access-control-allow-origin'), allowMethods: pre.headers.get('access-control-allow-methods') }
} finally {
  await browser.close()
  server.close()
  for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {})
}

const steps = new Set(result.progress)
const checks = [
  ['browser PUT 8 MB via presigned URL', result.put.status === 200, `${result.put.status} in ${result.put.ms} ms`],
  ['upload progress events', steps.size >= 3, `${result.progress.length} events, ${[...steps].slice(0, 12).join(',')}${steps.size > 12 ? '…' : ''}`],
  ['browser GET via 5 s signed link', result.get.status === 200 && result.get.bytes === SIZE, JSON.stringify(result.get)],
  ['expired link refused (browser)', result.expired.status !== 200, JSON.stringify(result.expired)],
  ['expired link refused (direct)', result.expiredDirect.status === 403, `${result.expiredDirect.status} ${result.expiredDirect.body.replace(/\s+/g, ' ')}`],
]
for (const [name, ok, detail] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
console.log('INFO CORS preflight for our origin:', JSON.stringify(result.preflight))
console.log(`cleanup: ${keys.length} test object(s) deleted`)
