import { describe, expect, it, vi } from 'vitest'

import {
  canRegisterServiceWorker,
  applyUpdate,
  shouldReloadOnControllerChange,
  wireUpdateDetector,
} from './sw-update-detector'

type Listener = (ev?: unknown) => void

function makeFakeWorker(initialState = 'installing') {
  const listeners = new Map<string, Set<Listener>>()
  const worker = {
    state: initialState,
    postMessage: vi.fn(),
    addEventListener: vi.fn((type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn)
    }),
    dispatch(type: string) {
      listeners.get(type)?.forEach((fn) => fn())
    },
    setState(state: string) {
      worker.state = state
    },
  }
  return worker
}

function makeFakeRegistration(opts: {
  waiting?: ReturnType<typeof makeFakeWorker> | null
  installing?: ReturnType<typeof makeFakeWorker> | null
}) {
  const listeners = new Map<string, Set<Listener>>()
  return {
    waiting: opts.waiting ?? null,
    installing: opts.installing ?? null,
    addEventListener: vi.fn((type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn)
    }),
    dispatch(type: string) {
      listeners.get(type)?.forEach((fn) => fn())
    },
  }
}

function makeFakeContainer(hasController: boolean) {
  const listeners = new Map<string, Set<Listener>>()
  return {
    controller: hasController ? ({} as ServiceWorker) : null,
    addEventListener: vi.fn((type: string, fn: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: Listener) => {
      listeners.get(type)?.delete(fn)
    }),
    dispatch(type: string) {
      listeners.get(type)?.forEach((fn) => fn())
    },
  }
}

describe('wireUpdateDetector', () => {
  it('observes an installation already in progress and stops listening on unmount', () => {
    for (const dispose of [false, true]) {
      const installing = makeFakeWorker()
      const reg = makeFakeRegistration({ installing })
      const onUpdateReady = vi.fn()
      const cleanup = wireUpdateDetector(
        reg as unknown as ServiceWorkerRegistration,
        makeFakeContainer(true) as unknown as ServiceWorkerContainer,
        { onUpdateReady, onControllerChange: vi.fn() },
      )
      if (dispose) cleanup()
      installing.setState('installed')
      installing.dispatch('statechange')
      expect(onUpdateReady).toHaveBeenCalledTimes(dispose ? 0 : 1)
    }
  })
  it('fires onUpdateReady immediately when a waiting SW is already present', () => {
    const waiting = makeFakeWorker('installed')
    const reg = makeFakeRegistration({ waiting })
    const container = makeFakeContainer(true)
    const onUpdateReady = vi.fn()
    const onControllerChange = vi.fn()

    wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady, onControllerChange },
    )

    expect(onUpdateReady).toHaveBeenCalledTimes(1)
    expect(onUpdateReady).toHaveBeenCalledWith(waiting)
  })

  it('does not fire onUpdateReady on first install (no controller yet)', () => {
    const waiting = makeFakeWorker('installed')
    const reg = makeFakeRegistration({ waiting })
    const container = makeFakeContainer(false)
    const onUpdateReady = vi.fn()
    const onControllerChange = vi.fn()

    wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady, onControllerChange },
    )

    expect(onUpdateReady).not.toHaveBeenCalled()
  })

  it('fires onUpdateReady after updatefound + statechange → installed', () => {
    const installing = makeFakeWorker('installing')
    const reg = makeFakeRegistration({ installing })
    const container = makeFakeContainer(true)
    const onUpdateReady = vi.fn()

    wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady, onControllerChange: vi.fn() },
    )

    // Simulate updatefound → SW reaches "installed"
    reg.dispatch('updatefound')
    installing.setState('installed')
    installing.dispatch('statechange')

    expect(onUpdateReady).toHaveBeenCalledTimes(1)
    expect(onUpdateReady).toHaveBeenCalledWith(installing)
  })

  it('does not re-fire onUpdateReady on every statechange', () => {
    const installing = makeFakeWorker('installing')
    const reg = makeFakeRegistration({ installing })
    const container = makeFakeContainer(true)
    const onUpdateReady = vi.fn()

    wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady, onControllerChange: vi.fn() },
    )

    reg.dispatch('updatefound')
    installing.setState('installed')
    installing.dispatch('statechange')
    // Later events (e.g. "activated") should not re-fire
    installing.setState('activated')
    installing.dispatch('statechange')
    installing.setState('redundant')
    installing.dispatch('statechange')

    expect(onUpdateReady).toHaveBeenCalledTimes(1)
  })

  it('fires onControllerChange when container emits controllerchange', () => {
    const reg = makeFakeRegistration({})
    const container = makeFakeContainer(true)
    const onControllerChange = vi.fn()

    wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady: vi.fn(), onControllerChange },
    )
    container.dispatch('controllerchange')

    expect(onControllerChange).toHaveBeenCalledTimes(1)
  })

  it('cleanup function detaches both listeners', () => {
    const reg = makeFakeRegistration({})
    const container = makeFakeContainer(true)

    const cleanup = wireUpdateDetector(
      reg as unknown as ServiceWorkerRegistration,
      container as unknown as ServiceWorkerContainer,
      { onUpdateReady: vi.fn(), onControllerChange: vi.fn() },
    )
    cleanup()

    expect(reg.removeEventListener).toHaveBeenCalledWith('updatefound', expect.any(Function))
    expect(container.removeEventListener).toHaveBeenCalledWith(
      'controllerchange',
      expect.any(Function),
    )
  })
})

describe('applyUpdate', () => {
  it('posts a SKIP_WAITING message to the waiting SW', () => {
    const waiting = makeFakeWorker('installed')
    applyUpdate(waiting as unknown as ServiceWorker)
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })
})

describe('shouldReloadOnControllerChange', () => {
  it('首裝接管（頁面原本不受控制）不重載', () => {
    expect(
      shouldReloadOnControllerChange({
        reloaded: false,
        initiallyControlled: false,
        updateAccepted: false,
      }),
    ).toBe(false)
  })

  it('更新接管（頁面原本已受控制）重載', () => {
    expect(
      shouldReloadOnControllerChange({
        reloaded: false,
        initiallyControlled: true,
        updateAccepted: false,
      }),
    ).toBe(true)
  })

  it('使用者已接受更新時重載（即使頁面原本不受控制）', () => {
    expect(
      shouldReloadOnControllerChange({
        reloaded: false,
        initiallyControlled: false,
        updateAccepted: true,
      }),
    ).toBe(true)
  })

  it('已重載過就不再重載（避免迴圈）', () => {
    expect(
      shouldReloadOnControllerChange({
        reloaded: true,
        initiallyControlled: true,
        updateAccepted: true,
      }),
    ).toBe(false)
  })
})

describe('canRegisterServiceWorker', () => {
  const ok = { production: true, supported: true, secure: true, failedBefore: false }

  it('registers only in a production build on a secure origin with browser support', () => {
    expect(canRegisterServiceWorker(ok)).toBe(true)
    expect(canRegisterServiceWorker({ ...ok, production: false })).toBe(false)
    expect(canRegisterServiceWorker({ ...ok, supported: false })).toBe(false)
    expect(canRegisterServiceWorker({ ...ok, secure: false })).toBe(false)
  })

  it('does not retry automatically after a failed registration in this session', () => {
    expect(canRegisterServiceWorker({ ...ok, failedBefore: true })).toBe(false)
  })
})
