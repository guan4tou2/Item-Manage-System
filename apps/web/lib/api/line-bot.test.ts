import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createLineBindingCode,
  createLineGroupBindingCode,
  getLineBindingStatus,
  getLineGroupStatus,
  unbindLineGroup,
  updateLineGroupSettings,
} from './line-bot'

const originalFetch = global.fetch

function mockJson(body: unknown, status = 200) {
  global.fetch = vi.fn().mockResolvedValue(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  )
}

function lastCall() {
  const [url, init] = vi.mocked(global.fetch).mock.calls[0] as [string, RequestInit]
  return { url, init, headers: new Headers(init.headers) }
}

describe('line bot api client', () => {
  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('loads the personal binding status', async () => {
    mockJson({ configured: true, webhook_configured: true, linked: false, verified: false })
    const status = await getLineBindingStatus('jwt')
    expect(status.webhook_configured).toBe(true)
    const { url, headers } = lastCall()
    expect(url).toBe('/api/channels/line/binding')
    expect(headers.get('authorization')).toBe('Bearer jwt')
  })

  it('creates a personal binding code', async () => {
    mockJson({ code: 'ABCD-EFGH', expires_at: '2027-01-01T00:10:00Z' })
    expect((await createLineBindingCode('jwt')).code).toBe('ABCD-EFGH')
    const { url, init } = lastCall()
    expect(url).toBe('/api/channels/line/binding-code')
    expect(init.method).toBe('POST')
  })

  it('reads, configures and unbinds a household LINE group', async () => {
    mockJson({ configured: true, webhook_configured: true, can_manage: true, bound: false })
    expect((await getLineGroupStatus('g1', 'jwt')).bound).toBe(false)
    expect(lastCall().url).toBe('/api/groups/g1/line')

    mockJson({ code: 'WXYZ-2345', expires_at: '2027-01-01T00:10:00Z' })
    expect((await createLineGroupBindingCode('g1', 'jwt')).code).toBe('WXYZ-2345')
    expect(lastCall().url).toBe('/api/groups/g1/line/binding-code')

    mockJson({ configured: true, webhook_configured: true, can_manage: true, bound: true })
    await updateLineGroupSettings('g1', { push_mode: 'weekly', digest_time: '20:30' }, 'jwt')
    const patch = lastCall()
    expect(patch.init.method).toBe('PATCH')
    expect(JSON.parse(String(patch.init.body))).toEqual({
      push_mode: 'weekly',
      digest_time: '20:30',
    })

    mockJson(null, 204)
    await unbindLineGroup('g1', 'jwt')
    expect(lastCall().init.method).toBe('DELETE')
  })
})
