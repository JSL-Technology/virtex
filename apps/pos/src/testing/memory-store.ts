import { OfflineStore } from '../app/core/offline-store.service';

/**
 * What the device keeps, in memory: stands in for IndexedDB, which jsdom lacks, and keeps what the
 * till's fallback cannot (a `CryptoKey`). Text goes through JSON, as nothing kept is shared with
 * who wrote it.
 */
export class MemoryStore implements Pick<OfflineStore, 'read' | 'write' | 'writeAll' | 'remove' | 'exclusive' | 'keepsKeys'> {
  readonly kept = new Map<string, unknown>();
  keys = true;
  private readonly turns = new Map<string, Promise<unknown>>();

  async read<T>(key: string): Promise<T | null> {
    return ((this.kept.get(key) as T | undefined) ?? null) as T | null;
  }
  write<T>(key: string, value: T): Promise<void> {
    return this.writeAll({ [key]: value });
  }
  async writeAll(values: Readonly<Record<string, unknown>>): Promise<void> {
    for (const [key, value] of Object.entries(values)) this.kept.set(key, key.startsWith('signing.') ? value : JSON.parse(JSON.stringify(value)));
  }
  async remove(key: string): Promise<void> {
    this.kept.delete(key);
  }
  async keepsKeys(): Promise<boolean> {
    return this.keys;
  }
  /** One at a time, as the browser's locks do between tabs. */
  exclusive<T>(name: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(name) ?? Promise.resolve()).then(work, work);
    this.turns.set(name, turn.catch(() => undefined));
    return turn;
  }
}
