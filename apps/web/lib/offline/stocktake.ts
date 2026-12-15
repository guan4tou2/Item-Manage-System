import { ApiError } from '@/lib/api/client'
import { listItems } from '@/lib/api/items'
import { getStocktake, scanStocktakeItem, type StocktakeRead } from '@/lib/api/stocktakes'

export interface OfflineCount {
  item_id: string
  item_name: string
  expected_quantity: number
  actual_quantity: number
  counted_at?: string
  note: string | null
  status: 'pending' | 'conflict'
  current_quantity?: number
  current_count?: number
}

export interface OfflineStocktake {
  key: string
  owner_id: string
  session: StocktakeRead
  catalog: { id: string; name: string; quantity: number; barcode: string | null; updated_at?: string; scanned_at?: string }[]
  revision?: number
  counts: OfflineCount[]
  prepared_at: string
}

function key(owner: string, session: string) { return `${owner}:${session}` }

async function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('ims-stocktakes-offline', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('sessions', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('database blocked'))
  })
}

async function operate<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db()
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction('sessions', mode)
      const request = fn(tx.objectStore('sessions'))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = () => reject(tx.error ?? request.error)
      tx.onabort = () => reject(tx.error ?? request.error)
    })
  } finally { database.close() }
}

export async function listOfflineStocktakes(owner: string): Promise<OfflineStocktake[]> {
  return (await operate<OfflineStocktake[]>('readonly', (store) => store.getAll()))
    .filter((row) => row.owner_id === owner)
}

// Compare and write in one transaction so a stale tab cannot erase another count.
async function persist(row: OfflineStocktake, remove = false): Promise<OfflineStocktake> {
  const database = await db()
  const next = { ...row, revision: (row.revision ?? 0) + 1 }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('sessions', 'readwrite')
      const store = tx.objectStore('sessions')
      const request = store.get(row.key)
      request.onsuccess = () => {
        const current = request.result as OfflineStocktake | undefined
        if (current?.revision !== row.revision || (current && current.prepared_at !== row.prepared_at && current.counts.length)) {
          tx.abort()
          return
        }
        if (remove) store.delete(row.key)
        else store.put(next)
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('offline snapshot changed'))
    })
    return next
  } finally { database.close() }
}

export async function removeOfflineStocktake(row: OfflineStocktake) {
  if (row.counts.length) throw new Error('pending counts')
  await persist(row, true)
}

export async function prepareOfflineStocktake(owner: string, session: StocktakeRead, token: string) {
  if (session.status !== 'open') throw new Error('stocktake is closed')
  const existing = (await listOfflineStocktakes(owner)).find((row) => row.session.id === session.id)
  if (existing?.counts.length) throw new Error('pending counts must be resolved first')
  const detail = await getStocktake(session.id, token)
  if (detail.status !== 'open') throw new Error('stocktake is closed')
  const scans = new Map(detail.items.map((entry) => [entry.item_id, entry.scanned_at]))
  const catalog: OfflineStocktake['catalog'] = []
  let page = 1
  while (true) {
    const response = await listItems({ ownerScope: 'mine', page, perPage: 100 }, token)
    catalog.push(...response.items.filter((item) => item.owner_id === owner).map((item) => ({
      id: item.id, name: item.name, quantity: item.quantity, updated_at: item.updated_at, scanned_at: scans.get(item.id), barcode: item.barcode ?? null,
    })))
    if (page * 100 >= response.total) break
    page++
  }
  const row: OfflineStocktake = {
    key: key(owner, session.id), owner_id: owner, session, catalog,
    revision: existing?.revision, counts: [], prepared_at: new Date().toISOString(),
  }
  return persist(row)
}

export async function recordOfflineCount(row: OfflineStocktake, count: OfflineCount) {
  const captured = count.status === 'pending' && !count.counted_at
    ? { ...count, counted_at: new Date().toISOString() }
    : count
  const next = { ...row, counts: [...row.counts.filter((old) => old.item_id !== count.item_id), captured] }
  return persist(next)
}

export async function discardOfflineCount(row: OfflineStocktake, itemId: string) {
  const next = { ...row, counts: row.counts.filter((count) => count.item_id !== itemId) }
  return persist(next)
}

export async function syncOfflineStocktake(row: OfflineStocktake, token: string) {
  let next = row
  for (const count of row.counts) {
    if (count.status !== 'pending') continue
    try {
      const base = row.catalog.find((item) => item.id === count.item_id)
      const scan = {
        item_id: count.item_id, actual_quantity: count.actual_quantity,
        note: count.note, expected_quantity: count.expected_quantity, counted_at: count.counted_at,
        base_updated_at: base?.updated_at, base_scanned_at: base?.scanned_at,
      }
      const accepted = await scanStocktakeItem(row.session.id, scan, token)
      next = await discardOfflineCount({
        ...next,
        catalog: next.catalog.map((entry) => entry.id === count.item_id ? { ...entry, scanned_at: accepted.scanned_at } : entry),
      }, count.item_id)
    } catch (error) {
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        const detail = (error.body as { detail?: { current_quantity?: number; current_count?: number } } | null)?.detail
        next = await recordOfflineCount(next, {
          ...count, status: 'conflict', current_quantity: detail?.current_quantity, current_count: detail?.current_count,
        })
        continue
      }
      break // Network/server failure: retain counts for another explicit retry.
    }
  }
  return next
}
