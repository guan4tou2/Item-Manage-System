import { describe, expect, it } from 'vitest'

import { formatQuantity } from './quantity'

describe('formatQuantity', () => {
  it('groups thousands and attaches a CJK unit without a typed space', () => {
    expect(formatQuantity(1234567, '公克', 'zh-TW')).toBe('1,234,567公克')
    expect(formatQuantity(3, '卷', 'zh-TW')).toBe('3卷')
  })

  it('keeps a space before a Latin unit', () => {
    expect(formatQuantity(2, 'kg', 'zh-TW')).toBe('2 kg')
    expect(formatQuantity(12, 'pcs', 'en')).toBe('12 pcs')
  })

  it('shows only the number without a unit and a dash without a quantity', () => {
    expect(formatQuantity(5, '', 'zh-TW')).toBe('5')
    expect(formatQuantity(5, null, 'zh-TW')).toBe('5')
    expect(formatQuantity('1.5', ' 瓶 ', 'zh-TW')).toBe('1.5瓶')
    expect(formatQuantity(null, '個', 'zh-TW')).toBe('—')
  })
})
