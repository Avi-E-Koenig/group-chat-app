// Spike 3b: does the storage enforce the size and content type baked into a
// presigned PUT? If not, the app must check after upload (HEAD) before use.
// Usage: set -a; . ~/.config/usuals/.env; set +a; node upload-limits.mjs
import crypto from 'node:crypto'
import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
const Bucket = process.env.STORAGE_BUCKET
const s3 = new S3Client({ region: process.env.AWS_REGION, endpoint: process.env.AWS_ENDPOINT_URL_S3, forcePathStyle: true })
const cases = [
  ['signed 1000 B, sent 2000 B', 1000, 'image/jpeg', 2000, 'image/jpeg'],
  ['signed 1000 B, sent 500 B', 1000, 'image/jpeg', 500, 'image/jpeg'],
  ['signed image/jpeg, sent text/html', 1000, 'image/jpeg', 1000, 'text/html'],
  ['control: matches', 1000, 'image/jpeg', 1000, 'image/jpeg'],
]
// SIGN_TYPE=1: include content-type in the signature (signableHeaders).
const signOpts = process.env.SIGN_TYPE === '1' ? { signableHeaders: new Set(['content-type']) } : {}
console.log(process.env.SIGN_TYPE === '1' ? 'with content-type signed' : 'default signing')
for (const [name, signedLen, signedType, sendLen, sendType] of cases) {
  const Key = `spike/${crypto.randomUUID()}`
  const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key, ContentLength: signedLen, ContentType: signedType }), { expiresIn: 60, ...signOpts })
  let status
  try { status = (await fetch(url, { method: 'PUT', headers: { 'content-type': sendType }, body: new Uint8Array(sendLen) })).status } catch (e) { status = 'error ' + e.message }
  let stored = 'not stored'
  try { const h = await s3.send(new HeadObjectCommand({ Bucket, Key })); stored = `stored ${h.ContentLength} B ${h.ContentType}` } catch {}
  await s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {})
  const enforced = name.startsWith('control') ? status === 200 : status !== 200 && stored === 'not stored'
  console.log(`${enforced ? 'PASS' : 'FAIL'} ${name}: PUT ${status}, ${stored}`)
}
