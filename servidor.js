// Servidor do reino da Aldeia JURIS
// Sem dependências: basta ter o Node.js instalado. Iniciar com:  node servidor.js
const http = require('http')
const fs = require('fs')
const path = require('path')
const os = require('os')

const PORT = Number(process.env.PORT) || 3000
const DIR = __dirname
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || DIR
try { fs.mkdirSync(DATA_DIR, { recursive: true }) } catch {}
const SAVE = path.join(DATA_DIR, 'reino.json')
const PASSWORD = process.env.PALAVRA_PASSE || ''
const MAX_TRADES = 40
const MAX_CHRONICLE = 30

let state = { players: {}, regions: [], trades: [], chronicle: [], presence: {}, inbox: [], shields: {}, startedAt: Date.now() }
try { state = { ...state, ...JSON.parse(fs.readFileSync(SAVE, 'utf8')) }; console.log('Reino carregado de ' + SAVE) } catch { console.log('Novo reino criado') }

let saveTimer = null
function save() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    fs.writeFile(SAVE + '.tmp', JSON.stringify(state), (err) => { if (!err) fs.rename(SAVE + '.tmp', SAVE, () => {}) })
  }, 800)
}

const PIDS = ['bernardo', 'diogo_r', 'diogo_l', 'lucrecia', 'patricia', 'mary', 'henrique', 'tiago']
const PAIRS = ['henrique', 'tiago', 'mary']
const arePairs = (a, b) => a !== b && PAIRS.includes(a) && PAIRS.includes(b)
const PEACEFUL = ['lucrecia']
const RES = ['silver', 'gold', 'wood', 'stone', 'food']
const ONLINE_MS = 20000
const TRADE_TTL_MS = Number(process.env.TRADE_TTL_MS) || 10 * 60 * 1000
const isOnline = (pid) => Date.now() - (state.presence[pid] || 0) < ONLINE_MS
function expireTrades() {
  const now = Date.now()
  state.trades.forEach((t) => { if (t.status === 'PENDING' && (t.createdAt || 0) && now - t.createdAt > TRADE_TTL_MS) t.status = 'EXPIRED' })
}
// O servidor é o único que muda o estado de uma troca: evita aceitações duplicadas e corridas entre jogadores
function worldAction(body) {
  const { pid, action } = body || {}
  if (!PIDS.includes(pid)) return { ok: false, error: 'jogador inválido' }
  state.presence[pid] = Date.now()
  state.inbox = state.inbox || []
  if (action === 'expand') {
    const r = state.regions.find((x) => x.id === body.regionId)
    if (!r) return { ok: false, error: 'não existe' }
    if (r.owner) return { ok: false, error: 'ocupada', owner: r.owner }
    if (!r.neighbors.some((n) => state.regions.find((x) => x.id === n)?.owner === pid)) return { ok: false, error: 'longe' }
    r.owner = pid; save(); return { ok: true }
  }
  if (action === 'migrant') {
    const to = body.to
    if (!PIDS.includes(to) || to === pid || typeof body.id !== 'string') return { ok: false, error: 'inválido' }
    if (!state.inbox.some((m) => m.id === body.id)) state.inbox.push({ id: body.id, kind: 'migrant', from: pid, to, tax: Number(body.tax) || 0, at: Date.now() })
    state.inbox = state.inbox.slice(-200); save(); return { ok: true }
  }
  if (action === 'visit_req' || action === 'visit_answer') {
    state.visits = state.visits || []
    const now = Date.now()
    state.visits = state.visits.filter((v) => now - v.createdAt < 6 * 3600 * 1000).slice(0, 60)
    state.visits.forEach((v) => { if (v.status === 'PENDING' && now - v.createdAt > TRADE_TTL_MS) v.status = 'EXPIRED' })
    if (action === 'visit_req') {
      const to = body.to
      if (!PIDS.includes(to) || to === pid || typeof body.id !== 'string') return { ok: false, error: 'inválido' }
      if (state.visits.some((v) => v.from === pid && v.to === to && (v.status === 'PENDING' || (v.status === 'ACCEPTED' && now - v.decidedAt < 2 * 3600 * 1000)))) return { ok: true }
      state.visits.unshift({ id: body.id, from: pid, to, status: 'PENDING', createdAt: now })
      save(); return { ok: true }
    }
    const v = state.visits.find((x) => x.id === body.id)
    if (!v || v.to !== pid) return { ok: false, error: 'não existe' }
    if (v.status !== 'PENDING') return { ok: false, error: v.status }
    v.status = body.yes ? 'ACCEPTED' : 'DECLINED'; v.decidedAt = now
    save(); return { ok: true }
  }
  if (action === 'ally_create' || action === 'ally_accept' || action === 'ally_decline') {
    state.alliances = state.alliances || []
    const now = Date.now()
    state.alliances.forEach((a) => { if (a.status === 'PENDING' && now - a.createdAt > TRADE_TTL_MS) a.status = 'EXPIRED'; if (a.status === 'ACCEPTED' && now - (a.decidedAt || 0) > TRADE_TTL_MS) a.status = 'EXPIRED' })
    if (action === 'ally_create') {
      const { to, target, id } = body
      if (!PIDS.includes(to) || !PIDS.includes(target) || to === pid || target === pid || to === target || typeof id !== 'string') return { ok: false, error: 'inválido' }
      if ([pid, to, target].some((x) => PEACEFUL.includes(x))) return { ok: false, error: 'paz' }
      if (arePairs(pid, target) || arePairs(to, target)) return { ok: false, error: 'bando' }
      if (!isOnline(to)) return { ok: false, error: 'offline' }
      if (state.alliances.some((a) => a.id === id)) return { ok: true }
      if (state.alliances.some((a) => a.from === pid && (a.status === 'PENDING' || a.status === 'ACCEPTED'))) return { ok: false, error: 'limite' }
      state.alliances.unshift({ id, from: pid, to, target, status: 'PENDING', createdAt: now })
      state.alliances = state.alliances.slice(0, 40); save(); return { ok: true }
    }
    const a = state.alliances.find((x) => x.id === body.id)
    if (!a) return { ok: false, error: 'não existe' }
    if (a.status !== 'PENDING') return { ok: false, error: a.status }
    if (action === 'ally_accept' && a.to === pid) {
      const t = body.troops || {}, troops = {}
      Object.keys(t).forEach((k) => { const n = Math.floor(Number(t[k]) || 0); if (n > 0) troops[k] = Math.min(n, 1e5) })
      a.status = 'ACCEPTED'; a.decidedAt = now; a.troops = troops; a.barracks = Math.max(0, Math.min(10, Number(body.barracks) || 0)); a.allyName = String(body.allyName || '').slice(0, 40)
      save(); return { ok: true }
    }
    if (action === 'ally_decline' && (a.to === pid || a.from === pid)) { a.status = 'DECLINED'; a.decidedAt = now; save(); return { ok: true } }
    return { ok: false, error: 'sem permissão' }
  }
  if (action === 'battle') {
    const to = body.to
    state.shields = state.shields || {}
    if (!PIDS.includes(to) || to === pid || typeof body.id !== 'string' || !body.res || !body.res.rounds || !body.att || !body.def) return { ok: false, error: 'inválido' }
    if (PEACEFUL.includes(to) || PEACEFUL.includes(pid)) return { ok: false, error: 'paz' }
    if (arePairs(pid, to)) return { ok: false, error: 'bando' }
    if ((state.shields[to] || 0) > Date.now()) return { ok: false, error: 'trégua' }
    if (state.inbox.some((m) => m.id === body.id)) return { ok: true }
    state.shields[to] = Date.now() + 2 * 3600 * 1000
    const loot = {}; ['silver', 'wood', 'stone', 'food'].forEach((k) => { const n = Math.floor(Number(body.loot && body.loot[k]) || 0); if (n > 0) loot[k] = Math.min(n, 1e6) })
    let ally = null
    if (body.allianceId) {
      const a = (state.alliances || []).find((x) => x.id === body.allianceId)
      if (!a || a.from !== pid || a.status !== 'ACCEPTED' || a.target !== to) return { ok: false, error: 'aliança' }
      a.status = 'DONE'; ally = a.to
      const al = {}; ['silver', 'wood', 'stone', 'food'].forEach((k) => { const n = Math.floor(Number(body.allyLoot && body.allyLoot[k]) || 0); if (n > 0) al[k] = Math.min(n, 1e6) })
      state.inbox.push({ id: body.id + '-ally', kind: 'allyBattle', from: pid, to: ally, target: to, res: body.res, att: body.att, def: body.def, allyLost: body.allyLost || {}, loot: al, at: Date.now() })
    }
    state.inbox.push({ id: body.id, kind: 'battle', from: pid, ally, to, res: body.res, att: body.att, def: body.def, loot, at: Date.now() })
    state.inbox = state.inbox.slice(-200); save(); return { ok: true }
  }
  return { ok: false, error: 'ação desconhecida' }
}
function tradeAction(body) {
  const { pid, action } = body || {}
  if (!PIDS.includes(pid)) return { ok: false, error: 'jogador inválido' }
  state.presence[pid] = Date.now()
  expireTrades()
  if (action === 'create') {
    const t = body.trade || {}
    const amt = (n) => Number.isInteger(n) && n > 0 && n <= 1e6
    if (t.fromId !== pid || !PIDS.includes(t.toId) || t.toId === pid || !RES.includes(t.offerResource) || !RES.includes(t.requestResource) || t.offerResource === t.requestResource || !amt(t.offerAmount) || !amt(t.requestAmount) || typeof t.id !== 'string')
      return { ok: false, error: 'proposta inválida' }
    if (!isOnline(t.toId)) return { ok: false, error: 'offline' }
    if (state.trades.filter((x) => x.fromId === pid && x.status === 'PENDING').length >= 3) return { ok: false, error: 'limite' }
    if (state.trades.some((x) => x.id === t.id)) return { ok: true, trade: state.trades.find((x) => x.id === t.id) }
    const nt = { id: t.id, fromId: pid, toId: t.toId, offerResource: t.offerResource, offerAmount: t.offerAmount, requestResource: t.requestResource, requestAmount: t.requestAmount, status: 'PENDING', dayCreated: t.dayCreated || 0, createdAt: Date.now(), escrow: true }
    state.trades = [nt, ...state.trades].slice(0, MAX_TRADES)
    save(); return { ok: true, trade: nt }
  }
  const t = state.trades.find((x) => x.id === body.id)
  if (!t) return { ok: false, error: 'não existe' }
  if (t.status !== 'PENDING') return { ok: false, error: t.status, trade: t }
  if (action === 'accept' && t.toId === pid) { t.status = 'ACCEPTED'; t.decidedAt = Date.now(); save(); return { ok: true, trade: t } }
  if (action === 'decline' && (t.toId === pid || t.fromId === pid)) { t.status = 'DECLINED'; t.decidedAt = Date.now(); save(); return { ok: true, trade: t } }
  return { ok: false, error: 'sem permissão' }
}
function merge(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('inválido')
  const { pid, mine, regions, trades, chronicle } = body
  state.inbox = state.inbox || []
  state.shields = state.shields || {}
  const okPid = PIDS.includes(pid)
  const okMine = mine && mine.player && mine.player.resources && mine.player.buildings && mine.player.social
  if (okPid) state.presence[pid] = Date.now()
  if (okPid && okMine) state.players[pid] = { ...mine, updatedAt: Date.now() }
  // Regiões: só se semeiam aqui; as conquistas passam por /api/expand
  if (Array.isArray(regions) && state.regions.length) regions.forEach((r) => { if (r && r.id && Array.isArray(r.polygon)) { const x = state.regions.find((y) => y.id === r.id); if (!x) state.regions.push({ ...r, owner: r.isCapital ? r.owner : null }); else { x.neighbors = r.neighbors; x.polygon = r.polygon } } })
  if (Array.isArray(regions) && state.regions.length) regions.forEach((r) => { if (r && r.isCapital && PIDS.includes(r.owner)) { const x = state.regions.find((y) => y.id === r.id); if (x && (!x.owner || !PIDS.includes(x.owner) || x.owner === r.owner)) { x.owner = r.owner; x.isCapital = true; x.name = r.name; x.bonusLabel = r.bonusLabel } } })
  if (Array.isArray(regions) && !state.regions.length) state.regions = regions.filter((r) => r && r.id && Array.isArray(r.polygon)).map((r) => ({ ...r, owner: r.isCapital ? r.owner : null }))
  // Confirmações de mensagens recebidas (migrantes)
  if (okPid && Array.isArray(body.acks) && body.acks.length) { const ack = new Set(body.acks); state.inbox = state.inbox.filter((m) => !(m.to === pid && ack.has(m.id))) }
  // Trocas: o estado só muda pelo servidor; dos jogadores só se aceitam as marcas de quem enviou
  if (Array.isArray(trades)) {
    const inc = new Map(trades.filter((t) => t && t.id).map((t) => [t.id, t]))
    state.trades.forEach((t) => {
      const c = inc.get(t.id)
      if (c && okPid && t.fromId === pid) { if (c.senderApplied) t.senderApplied = true; if (c.senderRefunded) t.senderRefunded = true }
    })
  }
  expireTrades()
  // Histórico: junta por id
  if (Array.isArray(chronicle)) {
    const ids = new Set(state.chronicle.map((c) => c.id))
    const fresh = chronicle.filter((c) => c && c.id && !ids.has(c.id))
    state.chronicle = [...fresh, ...state.chronicle].slice(0, MAX_CHRONICLE)
  }
  save()
}

function send(res, code, data, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
}

function authorized(req) {
  if (!PASSWORD) return true
  const h = req.headers.authorization || ''
  if (!h.startsWith('Basic ')) return false
  const pass = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':')
  return pass === PASSWORD
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0]
  if (url === '/healthz') return send(res, 200, 'ok', 'text/plain')
  if (!authorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Aldeia JURIS", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('Palavra-passe necessária')
  }
  if (url.endsWith('/api/ping')) return send(res, 200, { ok: true })
  if (url.endsWith('/api/state') && req.method === 'GET') { expireTrades(); return send(res, 200, { ...state, serverNow: Date.now() }) }
  if (url.endsWith('/api/trade') && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 4e5) req.destroy() })
    req.on('end', () => {
      let out
      try { const b = JSON.parse(raw); out = b && (b.action === 'expand' || b.action === 'migrant' || b.action === 'battle' || String(b.action).startsWith('ally_') || String(b.action).startsWith('visit_')) ? worldAction(b) : tradeAction(b) } catch { out = { ok: false, error: 'pedido inválido' } }
      setTimeout(() => send(res, out.ok ? 200 : 409, { ...out, state: { ...state, serverNow: Date.now() } }), Number(process.env.LATENCY_MS) || 0)
    })
    return
  }
  if (url.endsWith('/api/sync') && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 5e6) req.destroy() })
    req.on('end', () => {
      try { merge(JSON.parse(raw)); const out = JSON.stringify({ ...state, serverNow: Date.now() }); setTimeout(() => send(res, 200, out), Number(process.env.LATENCY_MS) || 0) } catch (e) { send(res, 400, { error: 'pedido inválido' }) }
    })
    return
  }
  if (url === '/' || url === '/index.html') {
    return fs.readFile(path.join(DIR, 'index.html'), 'utf8', (err, html) => {
      if (err) return send(res, 404, 'index.html em falta', 'text/plain')
      // o jogo só pode falar com este servidor
      send(res, 200, html.replace("connect-src 'none'", "connect-src 'self'"), 'text/html; charset=utf-8')
    })
  }
  send(res, 404, 'Não encontrado', 'text/plain; charset=utf-8')
})

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)
  console.log('')
  console.log('  ⚔  Servidor do reino a correr')
  console.log(`     Neste computador:   http://localhost:${PORT}`)
  ips.forEach((ip) => console.log(`     Para os colegas:    http://${ip}:${PORT}`))
  console.log('')
  console.log('  Deixe esta janela aberta enquanto jogam. Para parar: Ctrl+C')
  console.log('')
})
