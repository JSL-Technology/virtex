import { Injectable } from '@angular/core';

const DATABASE = 'virtex-pos';
const STORE = 'offline';
const FALLBACK_PREFIX = 'virtex.pos.offline.';

/**
 * Where the till keeps, on the device, what must survive a reload while it cannot reach the
 * server: the comprobantes reserved for it and the sales it rang offline.
 *
 * IndexedDB, because a queued sale is money already in the drawer: it must outlive the tab, and a
 * write must be finished before the ticket that depends on it is printed. Where the browser offers
 * no IndexedDB (a locked-down profile, the test runner), `localStorage` instead, which is
 * synchronous and smaller but just as durable.
 */
@Injectable({ providedIn: 'root' })
export class OfflineStore {
  private database: Promise<IDBDatabase | null> | null = null;

  async read<T>(key: string): Promise<T | null> {
    const db = await this.open();
    if (!db) {
      try {
        const raw = localStorage.getItem(FALLBACK_PREFIX + key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        return null;
      }
    }
    return new Promise<T | null>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Whether this browser can keep a key it will not show (`CryptoKey`): only IndexedDB can. The
   * fallback keeps text, and a signing device's key must never exist as text.
   */
  async keepsKeys(): Promise<boolean> {
    return (await this.open()) !== null;
  }

  /** Resolves once the value is committed: the caller may then act on it having been kept. */
  write<T>(key: string, value: T): Promise<void> {
    return this.writeAll({ [key]: value });
  }

  /** The same for several values that only make sense together: all of them are kept, or none. */
  async writeAll(values: Readonly<Record<string, unknown>>): Promise<void> {
    const db = await this.open();
    if (!db) {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(FALLBACK_PREFIX + key, JSON.stringify(value));
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const kept = transaction.objectStore(STORE);
      for (const [key, value] of Object.entries(values)) kept.put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async remove(key: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      localStorage.removeItem(FALLBACK_PREFIX + key);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  /**
   * Run `work` alone among this device's tabs (Web Locks), so two tabs of the same till never print
   * the same comprobante. Where the browser has no Web Locks, the tab runs it on its own.
   */
  exclusive<T>(name: string, work: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    return locks ? (locks.request(`virtex-pos:${name}`, work) as Promise<T>) : work();
  }

  private open(): Promise<IDBDatabase | null> {
    if (this.database) return this.database;
    this.database = new Promise<IDBDatabase | null>((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      try {
        const request = indexedDB.open(DATABASE, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
        };
        request.onsuccess = () => {
          resolve(request.result);
          // What is kept here is money in the drawer and comprobantes: ask the browser not to clear
          // it when the disk runs low. Best effort: one that refuses keeps it as it would anyway.
          void navigator.storage?.persist?.().catch(() => false);
        };
        // A profile that refuses IndexedDB still keeps the queue, in localStorage.
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.database;
  }
}
