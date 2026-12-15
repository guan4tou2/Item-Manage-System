const digits = '零一二三四五六七八九'
function number(raw: string) {
  const normalized = raw.replace(/兩/g, '二')
  if (/^\d+$/.test(normalized)) return Number(normalized)
  const [ten, one] = normalized.split('十')
  if (one === undefined) return digits.indexOf(normalized)
  return (ten ? digits.indexOf(ten) : 1) * 10 + (one ? digits.indexOf(one) : 0)
}

// Only recognize explicit verbs with a quantity. A unit word in speech cannot
// determine an item's configured pack size, so the user chooses the conversion.
export function parseCommand(raw: string) {
  const text = raw.normalize('NFKC').trim()
  const zh = text.match(
    /^(.+?)\s*(取用|用了|用掉|拿了|補了|補貨|買了)\s*(\d+|[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])\s*[盒件捲包瓶罐顆袋個支片條組張份]?\s*[。.!！]?$/u,
  )
  const en = text.match(/^(use|used|restock|bought)\s+(\d+)\s+(.+?)\.?$/i)
  const term = (zh?.[1] ?? en?.[3])?.trim()
  const amount = number(zh?.[3] ?? en?.[2] ?? '0')
  if (!term || amount < 1 || !Number.isSafeInteger(amount) || amount > 2147483647)
    return { term: text }
  const reason: 'restock' | 'use' = /^(補|買|restock|bought)/i.test(zh?.[2] ?? en?.[1] ?? '')
    ? 'restock'
    : 'use'
  return { term, initial: { amount, reason } }
}
