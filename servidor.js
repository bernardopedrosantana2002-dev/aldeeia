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

let state = { players: {}, regions: [], trades: [], chronicle: [], startedAt: Date.now() }
try { state = { ...state, ...JSON.parse(fs.readFileSync(SAVE, 'utf8')) }; console.log('Reino carregado de ' + SAVE) } catch { console.log('Novo reino criado') }

let saveTimer = null
function save() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    fs.writeFile(SAVE + '.tmp', JSON.stringify(state), (err) => { if (!err) fs.rename(SAVE + '.tmp', SAVE, () => {}) })
  }, 800)
}

const RANK = { PENDING: 0, DECLINED: 1, ACCEPTED: 2 }
function merge(body) {
  const { pid, mine, regions, trades, chronicle } = body
  if (pid && mine) state.players[pid] = { ...mine, updatedAt: Date.now() }
  // Regiões: quem conquista primeiro fica com ela
  if (Array.isArray(regions)) {
    if (!state.regions.length) state.regions = regions
    else {
      const inc = Object.fromEntries(regions.map((r) => [r.id, r]))
      state.regions = state.regions.map((r) => (!r.owner && inc[r.id] && inc[r.id].owner ? { ...r, owner: inc[r.id].owner } : r))
    }
  }
  // Trocas: junta por id; aceite/recusada prevalece sobre pendente
  if (Array.isArray(trades)) {
    const byId = new Map(state.trades.map((t) => [t.id, t]))
    trades.forEach((t) => {
      const cur = byId.get(t.id)
      if (!cur) byId.set(t.id, t)
      else byId.set(t.id, { ...cur, status: RANK[t.status] > RANK[cur.status] ? t.status : cur.status, senderApplied: !!(cur.senderApplied || t.senderApplied) })
    })
    state.trades = [...byId.values()].sort((a, b) => String(b.id).localeCompare(String(a.id))).slice(0, MAX_TRADES)
  }
  // Histórico: junta por id
  if (Array.isArray(chronicle)) {
    const ids = new Set(state.chronicle.map((c) => c.id))
    const fresh = chronicle.filter((c) => !ids.has(c.id))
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
  if (url.endsWith('/api/state') && req.method === 'GET') return send(res, 200, state)
  if (url.endsWith('/api/sync') && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 5e6) req.destroy() })
    req.on('end', () => {
      try { merge(JSON.parse(raw)); send(res, 200, state) } catch (e) { send(res, 400, { error: 'pedido inválido' }) }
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
