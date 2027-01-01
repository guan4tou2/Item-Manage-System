import { afterEach, describe, expect, it } from 'vitest'

import { voiceAvailable } from './household-search'

type Patched = { webkitSpeechRecognition?: unknown }
type Policy = { featurePolicy?: { allowsFeature: (name: string) => boolean } }

describe('voiceAvailable', () => {
  afterEach(() => {
    delete (window as Patched).webkitSpeechRecognition
    delete (document as Policy).featurePolicy
  })

  it('is off when the browser has no speech recognition', () => {
    expect(voiceAvailable()).toBe(false)
  })

  it('is off when the site policy blocks the microphone', () => {
    ;(window as Patched).webkitSpeechRecognition = class {}
    ;(document as Policy).featurePolicy = { allowsFeature: () => false }
    expect(voiceAvailable()).toBe(false)
  })

  it('is on when recognition exists and the microphone is allowed', () => {
    ;(window as Patched).webkitSpeechRecognition = class {}
    ;(document as Policy).featurePolicy = { allowsFeature: (name) => name === 'microphone' }
    expect(voiceAvailable()).toBe(true)
  })
})
