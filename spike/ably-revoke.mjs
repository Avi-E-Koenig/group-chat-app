// Spike 2: when a member is removed from a private channel, how fast does Ably
// cut their live access, and can they get it back?
//
// Mirrors the planned app flow:
// - The server publishes after the DB commit (REST, root of trust = API key).
// - Browsers connect with short-lived tokens from our auth endpoint
//   (authCallback here), whose capability lists only channels the user is a
//   member of, plus their own personal channel.
// - On removal: delete membership, then revokeTokens({clientId}).
//
// Usage: set -a; . ~/.config/usuals/.env; set +a; node ably-revoke.mjs
// Ably accounts on MAU pricing refuse the classic `ably` package (error 40168):
// servers use @ably/pubsub-server (not counted as users), browsers use
// @ably/pubsub-device (counted by clientId).
import { createHttpClient, createRealtimeClient } from '@ably/pubsub-server'
import { createClient } from '@ably/pubsub-device'

const key = process.env.ABLY_API_KEY
if (!key) throw new Error('ABLY_API_KEY required')
// queryTime: timestamp token requests with Ably's clock, not ours. With a local
// clock behind Ably's (this WSL box: -1.4 s), tokens issued right after a
// revocation look older than it and are revoked too, locking the user out of
// every channel until the next retry (~15-20 s). Toggle to reproduce:
// ABLY_QUERY_TIME=0 node ably-revoke.mjs
const rest = createHttpClient({ key, queryTime: process.env.ABLY_QUERY_TIME !== '0' })
const TRIALS = 3

const now = () => performance.now()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function trial(n) {
  const run = Math.random().toString(36).slice(2, 8)
  const channelName = `spike:club-${run}`
  const userId = 'test-ben' // Ably counts every new id as a user
  const members = new Set([userId]) // stands in for the DB membership table
  const events = []
  let t0 = 0
  const log = (what) => events.push({ ms: t0 ? Math.round(now() - t0) : null, what })

  // Our auth endpoint: capability = current memberships + personal channel.
  const authCallback = async (_params, cb) => {
    const capability = { [`spike:user:${userId}`]: ['subscribe'] }
    if (members.has(userId)) capability[channelName] = ['subscribe', 'presence']
    log(`authCallback: token ${members.has(userId) ? 'with' : 'WITHOUT'} channel`)
    try {
      cb(null, await rest.auth.createTokenRequest({ clientId: userId, capability, ttl: 60 * 60 * 1000 }))
    } catch (e) {
      cb(e, null)
    }
  }

  // NATURAL=1: no forced reconnect; rely on the client's own retry, shortened from
  // Ably's 15 s default (the app would set this).
  const NATURAL = process.env.NATURAL === '1'
  const b = createClient({ authCallback, clientId: userId, echoMessages: false, ...(NATURAL && { disconnectedRetryTimeout: 2000 }) })
  b.connection.on((s) => log(`connection ${s.previous}→${s.current}${s.reason ? ` (${s.reason.code} ${s.reason.message.slice(0, 60)})` : ''}`))
  const ch = b.channels.get(channelName)
  ch.on((s) => log(`channel ${s.previous}→${s.current}${s.reason ? ` (${s.reason.code})` : ''}`))
  // Control observer: a member who stays, proving the messages B must not get
  // were really published and delivered.
  const control = createRealtimeClient({ key })
  const controlGot = []
  await control.channels.get(channelName).subscribe((m) => controlGot.push(m.data))
  const received = []
  await ch.subscribe((m) => received.push({ name: m.data, ms: t0 ? Math.round(now() - t0) : null }))

  // Baseline: delivery while a member.
  const pubCh = rest.channels.get(channelName)
  const sent = now()
  await pubCh.publish('msg', 'before-removal')
  while (!received.length && now() - sent < 5000) await wait(10)
  const deliveryMs = Math.round(now() - sent)

  // Remove + revoke. Publish a message every 100 ms from the revoke call on,
  // to see the window in which a removed member can still receive.
  members.delete(userId)
  t0 = now()
  log('revoke: start')
  let k = 0
  let pubOk = 0
  let pubFail = 0
  const ticker = setInterval(() => pubCh.publish('msg', `after-${k++}`).then(() => pubOk++, () => pubFail++), 100)
  const res = await rest.auth.revokeTokens([{ type: 'clientId', value: userId }])
  const revokedAt = Math.round(now() - t0)
  log(`revoke: done (${res.successCount} ok, ${res.failureCount} failed)`)
  await wait(1500)
  clearInterval(ticker)

  // Reconnect for real (a token fetched during the revoke race is revoked too,
  // which leaves the client waiting ~15 s to retry), then check the channel.
  if (!NATURAL) b.connection.connect()
  await Promise.race([b.connection.once('connected'), wait(20000)])
  log(`reconnected: ${b.connection.state}`)
  await wait(1500) // let Ably push the capability change to the channel
  log(`channel after reconnect: ${ch.state}${ch.errorReason ? ` (${ch.errorReason.code})` : ''}`)
  let rejoin
  try {
    await ch.attach()
    rejoin = `ATTACHED (bad), state ${ch.state}`
  } catch (e) {
    rejoin = `refused ${e.code}`
  }
  log(`rejoin attempt: ${rejoin}`)
  const before = received.length
  await pubCh.publish('msg', 'after-reconnect')
  await wait(2000)
  const gotAfterReconnect = received.length - before
  log(`publish after reconnect: received ${gotAfterReconnect}`)

  const leaked = received.filter((r) => r.name.startsWith('after-'))
  const leakedAfterRevokeReturned = leaked.filter((l) => l.ms > revokedAt)
  const controlAfter = controlGot.filter((d) => d.startsWith('after-')).length
  control.close()
  b.close()
  return { n, delivered: received.some((r) => r.name === 'before-removal'), revokeOk: res.successCount === 1 && res.failureCount === 0, pubOk, pubFail, controlAfter, deliveryMs, events, leaked, leakedAfterRevokeReturned, revokedAt, sentAfter: k, rejoin, gotAfterReconnect }
}

const results = []
for (let i = 1; i <= TRIALS; i++) {
  const r = await trial(i)
  results.push(r)
  console.log(`\n--- trial ${i}: member delivery ${r.deliveryMs} ms; ${r.sentAfter} msgs published after revoke started; publishes ok/failed ${r.pubOk}/${r.pubFail}, control member received ${r.controlAfter} of them; B received after revoke started: ${r.leaked.length}, after it returned (+${r.revokedAt} ms): ${r.leakedAfterRevokeReturned.length}`)
  for (const l of r.leaked) console.log(`   received ${l.name} at +${l.ms} ms`)
  for (const e of r.events) console.log(`   ${e.ms === null ? '   ' : `+${e.ms}ms`.padStart(9)} ${e.what}`)
}
const lastLeak = Math.max(0, ...results.flatMap((r) => r.leaked.map((l) => l.ms)))
const ok = results.every((r) => r.delivered && r.revokeOk && r.pubFail === 0 && r.controlAfter >= r.pubOk && r.pubOk > 0 && r.rejoin.startsWith('refused') && r.leakedAfterRevokeReturned.length === 0 && r.gotAfterReconnect === 0)
console.log(`\n${ok ? 'PASS' : 'FAIL'} nothing received after revoke returned or after reconnect, rejoin refused (all trials); latest message received after revoke started: +${lastLeak} ms`)
console.log('JSON', JSON.stringify(results))
