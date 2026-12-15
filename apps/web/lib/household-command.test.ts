import { expect, it } from 'vitest'
import { parseCommand } from './household-command'
it('understands explicit use and purchase quantities', () => {
  expect(parseCommand('衛生紙用了兩包。')).toEqual({
    term: '衛生紙',
    initial: { reason: 'use', amount: 2 },
  })
  expect(parseCommand('牛奶補貨十二瓶').initial).toEqual({ reason: 'restock', amount: 12 })
  expect(parseCommand('restock 2 paper towels').term).toBe('paper towels')
  expect(parseCommand('use 4 apples').initial?.amount).toBe(4)
})
it('keeps product numbers and incomplete instructions as plain searches', () => {
  for (const term of ['衛生紙 12 捲', '買了一盒', 'water', 'use 0 milk', '衛生紙用了半包'])
    expect(parseCommand(term)).toEqual({ term })
})
