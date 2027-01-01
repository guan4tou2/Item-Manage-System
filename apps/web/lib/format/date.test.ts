import { describe, expect, it } from 'vitest'

import { formatDate, formatDateRange, formatDateTime, formatRelativeDay } from './date'

describe('formatDate', () => {
  it('formats in the locale convention without a time', () => {
    expect(formatDate('2027-01-31', 'zh-TW')).toBe('2027/1/31')
    expect(formatDate('2027-01-31', 'en')).toBe('Jan 31, 2027')
  })

  it('treats a date-only string as a local date', () => {
    // 不經 UTC：在任何時區都是 1 月 1 日
    expect(formatDate('2027-01-01', 'zh-TW')).toBe('2027/1/1')
  })

  it('honours an explicit time zone for timestamps', () => {
    expect(formatDate('2027-01-01T18:30:00Z', 'zh-TW', 'Asia/Taipei')).toBe('2027/1/2')
  })

  it('returns a dash for missing or invalid input', () => {
    expect(formatDate(null, 'zh-TW')).toBe('—')
    expect(formatDate('', 'en')).toBe('—')
    expect(formatDate('not a date', 'en')).toBe('—')
  })
})

describe('formatDateTime', () => {
  it('shows hours and minutes but never seconds', () => {
    const zh = formatDateTime('2027-01-01T15:11:49Z', 'zh-TW', 'Asia/Taipei')
    expect(zh).toContain('2027/1/1')
    expect(zh).toContain('11:11')
    expect(zh).not.toContain(':49')
    const en = formatDateTime('2027-01-01T15:11:49Z', 'en', 'Asia/Taipei')
    expect(en).toContain('11:11')
    expect(en).not.toContain(':49')
  })
})

describe('formatDateRange', () => {
  it('joins two dates with an en dash and collapses equal or missing ends', () => {
    expect(formatDateRange('2027-01-31', '2027-02-03', 'zh-TW')).toBe('2027/1/31–2027/2/3')
    expect(formatDateRange('2027-01-31', '2027-01-31', 'zh-TW')).toBe('2027/1/31')
    expect(formatDateRange('2027-01-31', null, 'zh-TW')).toBe('2027/1/31')
    expect(formatDateRange(null, '2027-02-03', 'zh-TW')).toBe('2027/2/3')
  })
})

describe('formatRelativeDay', () => {
  const now = new Date(2027, 0, 10, 9, 0)

  it('uses relative words within a week', () => {
    expect(formatRelativeDay(new Date(2027, 0, 10, 23, 0), 'zh-TW', now)).toBe('今天')
    expect(formatRelativeDay(new Date(2027, 0, 9, 1, 0), 'zh-TW', now)).toBe('昨天')
    expect(formatRelativeDay('2027-01-07', 'zh-TW', now)).toBe('3 天前')
    expect(formatRelativeDay('2027-01-12', 'en', now)).toBe('in 2 days')
  })

  it('falls back to the date beyond a week', () => {
    expect(formatRelativeDay('2026-12-25', 'zh-TW', now)).toBe('2026/12/25')
  })
})
