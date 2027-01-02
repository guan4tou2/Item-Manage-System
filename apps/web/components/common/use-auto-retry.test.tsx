import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/client'

import { useAutoRetry } from './use-auto-retry'

function Block({ read }: { read: () => Promise<string> }) {
  useAutoRetry()
  const query = useQuery({ queryKey: ['block'], queryFn: read, retry: false })
  return <p>{query.data ?? (query.isError ? 'failed' : 'loading')}</p>
}

async function show(read: () => Promise<string>) {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <Block read={read} />
    </QueryClientProvider>,
  )
  await act(() => vi.advanceTimersByTimeAsync(10))
}

describe('useAutoRetry', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('recovers a failed block by itself once the server answers again', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue('ready')
    await show(read)
    expect(screen.getByText('failed')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(5100))
    expect(screen.getByText('ready')).toBeInTheDocument()
    expect(read).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(60000))
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('leaves errors alone when retrying cannot help', async () => {
    const read = vi.fn().mockRejectedValue(new ApiError(403, null))
    await show(read)
    await act(() => vi.advanceTimersByTimeAsync(60000))
    expect(read).toHaveBeenCalledTimes(1)
  })
})
