/**
 * Judge code for a public instance in judge mode. Reading is open; every write needs the code in the X-Judge-Code header.
 * The code is asked for once, when the first write is refused, and kept only in sessionStorage (it is gone when the tab closes).
 * It goes only to this app's own origin; the Next.js proxy forwards the header to the backend.
 */
const KEY = 'incidentiq-judge-code'
export type JudgeReason = 'missing' | 'wrong'
export const getJudgeCode = (): string => { try { return sessionStorage.getItem(KEY) ?? '' } catch { return '' } }
export const saveJudgeCode = (code: string) => { try { sessionStorage.setItem(KEY, code) } catch { /* private mode: the code is asked for again next time */ } }
export const forgetJudgeCode = () => { try { sessionStorage.removeItem(KEY) } catch { /* nothing stored */ } }
type Asker = (reason: JudgeReason) => Promise<string | null>
let asker: Asker | null = null
let pending: Promise<string | null> | null = null
/** The dialog that asks for the code registers itself here. Returns a function that removes it. */
export function registerJudgeCodeAsker(fn: Asker): () => void {
  asker = fn
  return () => { if (asker === fn) { asker = null; pending = null } }
}
/** One question at a time: writes that are refused together share one dialog. Resolves to the new code, or null when nobody can answer or the person cancels. */
export function askForJudgeCode(reason: JudgeReason): Promise<string | null> {
  if (!asker) return Promise.resolve(null)
  pending ??= asker(reason).finally(() => { pending = null })
  return pending
}
const isWrite = (init?: RequestInit) => !['GET', 'HEAD', 'OPTIONS'].includes((init?.method ?? 'GET').toUpperCase())
const withCode = (init: RequestInit | undefined, code: string): RequestInit => {
  const headers = new Headers(init?.headers)
  if (code) headers.set('X-Judge-Code', code)
  return { ...init, headers }
}
async function refusal(res: Response): Promise<JudgeReason | null> {
  if (res.status !== 401) return null
  try { const j = (await res.clone().json()) as { judge?: string }; return j.judge === 'missing' || j.judge === 'wrong' ? j.judge : null } catch { return null }
}
/** fetch for this app's API. Reads go straight through. A write carries the saved code; when the server says the code is missing or wrong, the person is asked once and the write is sent again. */
export async function judgeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!isWrite(init)) return fetch(input, init)
  const first = await fetch(input, withCode(init, getJudgeCode()))
  const reason = await refusal(first)
  if (!reason) return first
  if (reason === 'wrong') forgetJudgeCode()
  const code = await askForJudgeCode(reason)
  return code ? fetch(input, withCode(init, code)) : first
}
/** For a button that starts something in judge mode: true when a saved code exists or the person has just entered one; false when they chose not to. */
export async function ensureJudgeCode(): Promise<boolean> {
  if (getJudgeCode()) return true
  return !!(await askForJudgeCode('missing'))
}
/** Tests a code against the server without changing anything. true: accepted. false: refused. null: the server could not be asked. */
export async function checkJudgeCode(code: string): Promise<boolean | null> {
  try {
    const res = await fetch('/api/judge/check', { method: 'POST', headers: { 'X-Judge-Code': code } })
    return res.ok ? true : res.status === 401 ? false : null
  } catch { return null }
}
