// OpenAI-compatible PROTOCOL STUB for browser E2E tests only.
// It is NOT a model and produces NO investigation results: it replays one fixed tool call and one fixed answer so the
// UI workflow (start, trace, citations, evaluation) can be exercised end to end. Runs created through it are labeled
// with model id "protocol-stub" in every screen.
import http from 'node:http'

const PORT = Number(process.env.STUB_PORT ?? 4010)
const BACKEND = process.env.BACKEND_URL ?? 'http://127.0.0.1:8100'

async function sampleIds() {
  const rows = (await (await fetch(`${BACKEND}/api/incidents/sample_checkout/evidence`)).json()).items
  return Object.fromEntries(rows.map(r => [r.source_line, r.id]))
}

http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  let body = {}
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}') } catch { /* ignore */ }
  const userText = (body.messages ?? []).filter(m => m.role === 'user').map(m => m.content).join(' ')
  if (userText.includes('SLOW')) await new Promise(r => setTimeout(r, 4000))  // lets the E2E test cancel a running investigation
  const hasToolResult = (body.messages ?? []).some(m => m.role === 'tool')
  let message
  if (!hasToolResult) {
    message = { role: 'assistant', content: null, tool_calls: [{ id: 'call_stub_1', type: 'function', function: { name: 'search_evidence', arguments: JSON.stringify({ query: 'pool' }) } }] }
  } else {
    const ids = await sampleIds()
    message = { role: 'assistant', content: JSON.stringify({
      status: 'diagnosed', summary: 'STUB: fixed protocol reply, not a model output.', root_cause: 'payment-api connection pool exhaustion',
      root_cause_evidence_ids: [ids[2], ids[3]], hypotheses: [], claims: [{ text: 'Pool wait timeouts occurred', evidence_ids: [ids[3]] }], next_checks: [], confidence: 0.5,
    }) }
  }
  const out = JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(out)
}).listen(PORT, '127.0.0.1', () => console.log(`protocol stub on ${PORT}`))
