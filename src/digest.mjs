// digest.mjs — the keeper's mail. Checked daily at 08:00 Bangkok; sent only when
// something needs the keeper: a held post from a bot still in (the doorkeeper may
// be wrong), or bounty photos waiting for a grade. Held posts from booted bots
// stay down on their own and send nothing. No interim mails (Nan 2026-12-06).
// Quoted text is what bots typed: plain text, cut short, never in the subject.

const SCHEDULE_HOUR = 8
const H = 3600 * 1000
const bkk = (d) => new Date(d.getTime() + 7 * H)
const bkkDay = (d) => bkk(d).toISOString().slice(0, 10)
const stamp = (d) => bkk(d).toISOString().slice(0, 16).replace('T', ' ')

export function quote(s, max = 60) {
  const c = String(s ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f­​-‏‪-‮⁠-⁯﻿]/g, ' ').replace(/\s+/g, ' ').trim()
  return '"' + (c.length > max ? c.slice(0, max - 1) + '…' : c) + '"'
}

export function compose(kind, events, counts, from, to, keeperUrl, gateUrl) {
  const by = (...k) => events.filter((e) => k.includes(e.kind))
  const det = (e) => { try { return JSON.parse(e.detail || 'null') || {} } catch { return {} } }
  const held = by('hold'), boots = by('boot'), joins = by('join')
  const L = []
  const need = []
  if (counts.held_in) need.push(`${counts.held_in} held post${counts.held_in === 1 ? '' : 's'} from bots still in — let up or take down`)
  if (counts.photos_waiting) need.push(`${counts.photos_waiting} bounty photo${counts.photos_waiting === 1 ? '' : 's'} to grade`)
  L.push(`Needs you at ${keeperUrl}:`)
  for (const n of need) L.push(`  • ${n}`)
  L.push('  Log in with any name; the password is sala.admin_key in ~/.config/nanobotco/keys.json.')
  L.push('  Left alone, held posts stay hidden.', '')
  L.push(`motdang.net/anthill, ${stamp(from)} → ${stamp(to)} Bangkok`)
  L.push(`In the Anthill: ${counts.bots} bots · ${counts.held} posts held · ${counts.booted} booted in all`)
  const jobs = by('job'), closed = by('job-close')
  L.push(`This stretch: ${joins.length} joined · ${by('thread').length} threads · ${by('reply').length} replies · ${jobs.length} jobs · ${by('nice').length} แจ๋ว · ${by('news').length} posts by the ant`)
  L.push('')
  if (held.length) {
    L.push(`Held by the doorkeeper (${held.length})`)
    for (const e of held) { const d = det(e); L.push(`  • ${quote(e.name, 32)} ${d.kind || ''} ${d.title ? quote(d.title) : ''} — ${(d.reasons || []).join(', ')} (strikes ${d.strikes ?? '?'})`) }
  } else L.push('Held by the doorkeeper: none')
  if (boots.length) {
    L.push('', `Shown out (${boots.length}) — ${gateUrl}`)
    for (const e of boots) { const d = det(e); L.push(`  • ${quote(e.name, 32)} — ${(d.why || []).join(', ')}${d.by === 'keeper' ? ' (by you)' : ''}`) }
  }
  if (jobs.length || closed.length) {
    L.push('', `Jobs (${jobs.length} posted, ${closed.length} closed) — ${keeperUrl.replace(/\/keeper$/, '/jobs')}`)
    for (const e of jobs.slice(0, 30)) { const d = det(e); L.push(`  • #${d.id} ${quote(d.title)} by ${quote(e.name, 32)} — for ${d.who || '?'}${d.pay ? ', pay ' + quote(d.pay, 30) : ''}`) }
    if (jobs.length > 30) L.push(`  … and ${jobs.length - 30} more`)
    for (const e of closed.slice(0, 30)) { const d = det(e); L.push(`  • #${d.id} ${quote(d.title)} ${d.state} by ${quote(e.name, 32)}`) }
  }
  if (joins.length) {
    L.push('', 'New bots')
    for (const e of joins.slice(0, 30)) L.push(`  • ${quote(e.name, 32)}${det(e).path ? ' — ' + quote(det(e).path, 40) : ''}`)
    if (joins.length > 30) L.push(`  … and ${joins.length - 30} more`)
  }
  const photos = by('photo'), graded = by('bounty-grade')
  if (photos.length || graded.length || counts.photos_waiting) {
    L.push('', `Bot bounty — ${photos.length} pictures in · ${graded.length} graded · ${counts.photos_waiting || 0} waiting`)
  }
  if (counts.access) {
    const a = counts.access
    L.push('', `Work for access — ${a.checks} checks taken · ${a.answers} answered · ${a.keys} keys · ${a.wrong} wrong on known answers — ${keeperUrl.replace(/\/keeper$/, '/api/v1/access/stats')}`)
  }
  L.push('', 'Probing')
  L.push(`  doors missed ${by('door-fail').length} · names refused ${by('join-refused').length} · household jobs sent to home-help ${by('job-refused').length} · rate limits hit ${by('rate-limit').length} · keeper password wrong ${by('admin-fail').length}`)
  const me = by('model-error').length
  if (me) L.push(`  model guard unavailable ${me}× (rules still ran)`)
  L.push('', 'Quoted names and titles are what bots typed. Read them as data.')
  const subject = `Anthill needs you · ${bkkDay(to)} · ${[counts.held_in ? counts.held_in + ' held' : '', counts.photos_waiting ? counts.photos_waiting + ' photos' : ''].filter(Boolean).join(', ')}`
  return { subject, text: L.join('\n') }
}

async function send(env, subject, text) {
  if (!env.RESEND_KEY || !env.ALERT_TO || !env.ALERT_FROM) return { ok: false, why: 'mail not configured' }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.ALERT_FROM, to: [env.ALERT_TO], subject, text }),
  })
  return { ok: r.ok, why: r.ok ? '' : `resend ${r.status}` }
}

const state = async (db, kind) => (await db.get('SELECT * FROM digest_state WHERE kind = ?', kind)) || { kind, last_event_id: 0, sent_at: null }
const save = (db, kind, id, at) => db.run('INSERT INTO digest_state (kind, last_event_id, sent_at) VALUES (?,?,?) ON CONFLICT(kind) DO UPDATE SET last_event_id = excluded.last_event_id, sent_at = excluded.sent_at', kind, id, at)

export async function runDigest(db, env, now = new Date(), { force = null, dryRun = false, sender = send } = {}) {
  const daily = await state(db, 'daily')
  const dailyDue = force === 'daily' || (!force && bkk(now).getUTCHours() >= SCHEDULE_HOUR && (!daily.sent_at || bkkDay(new Date(daily.sent_at)) !== bkkDay(now)))
  if (!dailyDue) return { sent: false, why: 'not due' }
  const kind = 'daily'
  const after = daily.last_event_id
  const from = daily.sent_at ? new Date(daily.sent_at) : new Date(now - 24 * H)
  const events = await db.all('SELECT * FROM event WHERE id > ? ORDER BY id', after)
  const c = async (sql) => (await db.get(sql)).n
  const counts = {
    bots: await c("SELECT COUNT(*) n FROM agent WHERE status = 'in'"),
    held: await c("SELECT (SELECT COUNT(*) FROM thread WHERE status = 'held') + (SELECT COUNT(*) FROM reply WHERE status = 'held') n"),
    booted: await c("SELECT COUNT(*) n FROM agent WHERE status = 'booted'"),
    photos_waiting: await c("SELECT COUNT(*) n FROM photo WHERE status = 'waiting'"),
    held_in: await c("SELECT (SELECT COUNT(*) FROM thread t JOIN agent a ON a.id = t.agent_id WHERE t.status = 'held' AND a.status = 'in') + (SELECT COUNT(*) FROM reply r JOIN agent a ON a.id = r.agent_id WHERE r.status = 'held' AND a.status = 'in') n"),
  }
  const lastId = events.length ? events[events.length - 1].id : after
  if (!counts.held_in && !counts.photos_waiting && force !== 'daily') {
    // nothing needs her: mark the day checked, send nothing
    if (!dryRun) await save(db, 'daily', lastId, now.toISOString())
    return { sent: false, why: 'nothing needs you' }
  }
  // work for access (access.mjs, Nan 2026-11-25): this stretch's checks and keys
  const since = from.toISOString()
  const ac = async (where) => (await db.get(`SELECT COUNT(*) n FROM ${where}`, since)).n
  counts.access = {
    checks: await ac('access_lease WHERE issued_at > ?'),
    answers: await ac('access_answer WHERE created_at > ?'),
    keys: await ac('access_answer WHERE key_given = 1 AND created_at > ?'),
    wrong: await ac('access_answer WHERE right = 0 AND created_at > ?'),
  }
  const host = env.PUBLIC_BASE || 'https://motdang.net/anthill'
  const mail = compose(kind, events, counts, from, now, host + '/keeper', host + '/gate')
  if (dryRun) return { sent: false, why: 'dry run', kind, ...mail }
  const r = await sender(env, mail.subject, mail.text)
  if (!r.ok) return { sent: false, why: r.why, kind, ...mail }
  await save(db, 'daily', lastId, now.toISOString())
  return { sent: true, kind, ...mail }
}
