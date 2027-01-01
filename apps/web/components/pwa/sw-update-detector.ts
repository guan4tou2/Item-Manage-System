/**
 * Wire a ServiceWorkerRegistration so that consumers get notified when a new
 * service worker is ready to take over.
 *
 * The SW never calls `skipWaiting()` on its own (see `public/sw.js`), so the
 * update flow is:
 *
 *   1. Browser fetches `/sw.js`, sees new byte content, installs it.
 *   2. New SW enters "waiting" state.
 *   3. This detector fires `onUpdateReady(waitingWorker)`.
 *   4. Caller shows a prompt; on accept, calls `applyUpdate(waitingWorker)`.
 *   5. Detector sees `controllerchange` and calls `onControllerChange()`.
 *   6. Caller reloads the page — but only when the page was already
 *      controlled or the user accepted the prompt (see
 *      `shouldReloadOnControllerChange`). The first-install claim of an
 *      uncontrolled page must NOT reload: it would wipe whatever the user
 *      has typed since load (and makes e2e suites flaky).
 *
 * Extracted as a pure function so we can unit-test the branching without
 * spinning up a real ServiceWorker.
 */

export interface UpdateDetectorOptions {
  onUpdateReady: (waiting: ServiceWorker) => void
  onControllerChange: () => void
}

/**
 * Wire update-ready + controllerchange handlers onto a registration.
 * Returns a cleanup function that detaches listeners.
 */
export function wireUpdateDetector(
  registration: ServiceWorkerRegistration,
  container: ServiceWorkerContainer,
  opts: UpdateDetectorOptions,
): () => void {
  // Case A: a worker is already waiting when we register (tab was opened
  // after the SW updated in a prior session).
  if (registration.waiting && container.controller) {
    opts.onUpdateReady(registration.waiting)
  }

  let unwatch: (() => void) | undefined
  const onUpdateFound = () => {
    unwatch?.()
    const installing = registration.installing
    if (!installing) return

    // Case B: a new worker starts installing while we're open. Watch for
    // its statechange to "installed" and ensure there's already a
    // controller (otherwise this is first install, not an update).
    const onStateChange = () => {
      if (installing.state === 'redundant') unwatch?.()
      if (installing.state === 'installed' && container.controller) {
        opts.onUpdateReady(installing)
        installing.removeEventListener('statechange', onStateChange)
      }
    }
    unwatch = () => installing.removeEventListener('statechange', onStateChange)
    installing.addEventListener('statechange', onStateChange)
    onStateChange()
  }

  registration.addEventListener('updatefound', onUpdateFound)
  if (registration.installing) onUpdateFound()

  const onControllerChange = () => {
    opts.onControllerChange()
  }
  container.addEventListener('controllerchange', onControllerChange)

  return () => {
    unwatch?.()
    registration.removeEventListener('updatefound', onUpdateFound)
    container.removeEventListener('controllerchange', onControllerChange)
  }
}

/**
 * Trigger activation of a waiting worker. The SW will reply by taking over,
 * which will fire `controllerchange` on the container.
 */
export function applyUpdate(waiting: ServiceWorker): void {
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

/**
 * Decide whether a `controllerchange` should reload the page.
 *
 * `sw.js` calls `clients.claim()` on activate, so the browser fires
 * `controllerchange` both for the first-ever install (page was uncontrolled,
 * null → worker) and for update takeovers (worker → new worker). Only the
 * latter needs a reload; reloading on first install loses in-flight input on
 * every first visit.
 */
export function shouldReloadOnControllerChange(state: {
  reloaded: boolean
  initiallyControlled: boolean
  updateAccepted: boolean
}): boolean {
  if (state.reloaded) return false
  return state.initiallyControlled || state.updateAccepted
}

/** 這個工作階段已經試過註冊 service worker 而失敗；避免每次載入頁面都重試並在主控台留下錯誤。 */
export const SW_FAILED_KEY = 'ims.swRegistrationFailed'

/**
 * 是否值得自動註冊 service worker。
 * 只有正式建置、安全來源（https 或 localhost）、瀏覽器支援，而且這個工作階段還沒失敗過才註冊。
 */
export function canRegisterServiceWorker(env: {
  production: boolean
  supported: boolean
  secure: boolean
  failedBefore: boolean
}): boolean {
  return env.production && env.supported && env.secure && !env.failedBefore
}
