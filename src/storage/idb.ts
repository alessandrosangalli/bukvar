/** IndexedDB mínimo: PDFs, cache de traduções e os dados do app (que podem passar de 5 MB). */
const DB_NAME = 'leitor-russo'
const STORES = ['kv', 'pdf', 'mt'] as const
export type Store = (typeof STORES)[number]

let dbp: Promise<IDBDatabase> | null = null
const open = () =>
  (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      dbp = null
      reject(req.error)
    }
  }))

const run = async <T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = fn(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = tx.onabort = () => reject(tx.error ?? req.error)
  })
}

export const idbGet = <T>(store: Store, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key))
export const idbSet = (store: Store, key: string, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key))
export const idbDel = (store: Store, key: string) => run(store, 'readwrite', (s) => s.delete(key))
export const idbKeys = (store: Store) => run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()).then((k) => k.map(String))
