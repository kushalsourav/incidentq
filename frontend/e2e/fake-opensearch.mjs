// FAKE OpenSearch for browser E2E only. It implements just the documented `POST /<index>/_search` shape used by the
// connector (range on @timestamp, sort on @timestamp + event.id, search_after). The documents are invented fixtures
// whose timestamps are relative to server start; this is NOT a real cluster and verifies the integration plumbing only.
import http from 'node:http'

const PORT = Number(process.env.FAKE_OS_PORT ?? 4020)
const base = Date.now() - 20 * 60 * 1000
const docs = [
  [0, 'checkout', 'INFO', 'Deploy checkout v9.1 completed'],
  [60, 'payment', 'ERROR', 'Connection pool exhausted: 50/50 in use'],
  [70, 'payment', 'ERROR', 'Connection pool exhausted: 50/50 in use'],
  [80, 'checkout', 'ERROR', 'Payment request timed out after 5000ms'],
  [90, 'checkout', 'ERROR', 'Payment request timed out after 5000ms'],
  [100, 'checkout', 'ERROR', 'POST /checkout returned 503'],
].map(([s, svc, level, message], i) => ({ ts: base + s * 1000, id: i + 1, svc, level, message }))

http.createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"fake":true}'); return }  // readiness probe
    const m = req.url.match(/^\/([^/]+)\/_search$/)
    if (req.method !== 'POST' || !m) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"only _search is implemented"}'); return }
    if (decodeURIComponent(m[1]) !== 'logs-e2e') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"index_not_found"}'); return }
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    const range = body.query.bool.filter[0].range['@timestamp']
    const after = body.search_after
    const hits = docs
      .filter(d => d.ts >= range.gte && d.ts <= range.lte)
      .filter(d => !after || d.ts > after[0] || (d.ts === after[0] && d.id > after[1]))
      .slice(0, body.size ?? 10)
      .map(d => ({ _index: 'logs-e2e', _id: `doc-${d.id}`, _source: { '@timestamp': new Date(d.ts).toISOString(), message: d.message, log: { level: d.level }, service: { name: d.svc }, event: { id: d.id } }, sort: [d.ts, d.id] }))
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ hits: { hits } }))
  })
}).listen(PORT, '127.0.0.1', () => console.log(`fake opensearch on ${PORT}`))
