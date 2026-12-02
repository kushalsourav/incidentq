import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askForJudgeCode, checkJudgeCode, forgetJudgeCode, getJudgeCode, judgeFetch, registerJudgeCodeAsker, saveJudgeCode } from './judgeCode'
const refusal = (judge: 'missing' | 'wrong') => new Response(JSON.stringify({ detail: 'needs the code', judge }), { status: 401, headers: { 'content-type': 'application/json' } })
const okRes = () => new Response('{"ok":true}', { status: 200 })
const sent = (f: ReturnType<typeof vi.fn>, i: number) => new Headers((f.mock.calls[i] as [unknown, RequestInit])[1].headers)
let unregister: () => void = () => {}
beforeEach(() => { sessionStorage.clear() })
afterEach(() => { unregister(); unregister = () => {}; vi.unstubAllGlobals() })
describe('storage', () => {
  it('keeps the code in sessionStorage only', () => {
    saveJudgeCode('abc')
    expect(sessionStorage.getItem('incidentiq-judge-code')).toBe('abc')
    expect(localStorage.getItem('incidentiq-judge-code')).toBeNull()
    expect(getJudgeCode()).toBe('abc')
    forgetJudgeCode()
    expect(getJudgeCode()).toBe('')
  })
})
describe('judgeFetch', () => {
  it('sends reads untouched, with no code', async () => {
    saveJudgeCode('abc')
    const f = vi.fn(async () => okRes()); vi.stubGlobal('fetch', f)
    await judgeFetch('/api/incidents')
    expect(f).toHaveBeenCalledWith('/api/incidents', undefined)
  })
  it('adds the saved code to every write and keeps the caller\u2019s own headers', async () => {
    saveJudgeCode('abc')
    const f = vi.fn(async () => okRes()); vi.stubGlobal('fetch', f)
    await judgeFetch('/api/benchmarks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(sent(f, 0).get('x-judge-code')).toBe('abc')
    expect(sent(f, 0).get('content-type')).toBe('application/json')
  })
  it('writes without a saved code just go out; nothing is asked unless the server refuses', async () => {
    const asker = vi.fn(async () => 'x'); unregister = registerJudgeCodeAsker(asker)
    const f = vi.fn(async () => okRes()); vi.stubGlobal('fetch', f)
    await judgeFetch('/api/x', { method: 'POST' })
    expect(asker).not.toHaveBeenCalled()
    expect(sent(f, 0).has('x-judge-code')).toBe(false)
  })
  it('asks once when the code is missing, keeps what the dialog returns, and sends the write again', async () => {
    const f = vi.fn().mockResolvedValueOnce(refusal('missing')).mockResolvedValueOnce(okRes()); vi.stubGlobal('fetch', f)
    unregister = registerJudgeCodeAsker(async reason => { expect(reason).toBe('missing'); return 'the-code' })
    const res = await judgeFetch('/api/live/replays', { method: 'POST', body: '{"a":1}' })
    expect(res.status).toBe(200)
    expect(f).toHaveBeenCalledTimes(2)
    expect(sent(f, 1).get('x-judge-code')).toBe('the-code')
    expect((f.mock.calls[1] as [unknown, RequestInit])[1].body).toBe('{"a":1}')
  })
  it('forgets a saved code the server says is wrong, and asks again', async () => {
    saveJudgeCode('stale')
    const f = vi.fn().mockResolvedValueOnce(refusal('wrong')).mockResolvedValueOnce(okRes()); vi.stubGlobal('fetch', f)
    const asker = vi.fn(async () => 'fresh'); unregister = registerJudgeCodeAsker(asker)
    await judgeFetch('/api/x', { method: 'POST' })
    expect(asker).toHaveBeenCalledWith('wrong')
    expect(sent(f, 0).get('x-judge-code')).toBe('stale')
    expect(sent(f, 1).get('x-judge-code')).toBe('fresh')
  })
  it('returns the refusal when the person cancels, and does not retry', async () => {
    const f = vi.fn(async () => refusal('missing')); vi.stubGlobal('fetch', f)
    unregister = registerJudgeCodeAsker(async () => null)
    const res = await judgeFetch('/api/x', { method: 'POST' })
    expect(res.status).toBe(401)
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('returns the refusal when nothing can ask (no dialog is mounted)', async () => {
    const f = vi.fn(async () => refusal('missing')); vi.stubGlobal('fetch', f)
    expect((await judgeFetch('/api/x', { method: 'POST' })).status).toBe(401)
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('does not treat a 401 that is not from judge mode as a missing code', async () => {
    const f = vi.fn(async () => new Response('{"detail":"nope"}', { status: 401 })); vi.stubGlobal('fetch', f)
    const asker = vi.fn(async () => 'x'); unregister = registerJudgeCodeAsker(asker)
    expect((await judgeFetch('/api/x', { method: 'POST' })).status).toBe(401)
    expect(asker).not.toHaveBeenCalled()
  })
  it('shows one question when several writes are refused together', async () => {
    let release: (code: string) => void = () => {}
    const asker = vi.fn(() => new Promise<string | null>(r => { release = r })); unregister = registerJudgeCodeAsker(asker)
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => new Headers(init?.headers).get('x-judge-code') === 'c' ? okRes() : refusal('missing')); vi.stubGlobal('fetch', f)
    const both = Promise.all([judgeFetch('/api/a', { method: 'POST' }), judgeFetch('/api/b', { method: 'POST' })])
    await vi.waitFor(() => expect(asker).toHaveBeenCalledTimes(1))
    release('c')
    const [a, b] = await both
    expect([a.status, b.status]).toEqual([200, 200])
    expect(asker).toHaveBeenCalledTimes(1)
  })
  it('askForJudgeCode with no dialog answers null', async () => { expect(await askForJudgeCode('missing')).toBeNull() })
})
describe('checkJudgeCode', () => {
  it('reports accepted, refused and unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okRes())); expect(await checkJudgeCode('c')).toBe(true)
    vi.stubGlobal('fetch', vi.fn(async () => refusal('wrong'))); expect(await checkJudgeCode('c')).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 }))); expect(await checkJudgeCode('c')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('x') })); expect(await checkJudgeCode('c')).toBeNull()
  })
  it('sends the code only in the header, to this origin', async () => {
    const f = vi.fn(async () => okRes()); vi.stubGlobal('fetch', f)
    await checkJudgeCode('secret')
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/judge/check')
    expect(init.method).toBe('POST'); expect(String(url)).not.toContain('secret'); expect(init.body).toBeUndefined()
  })
})
