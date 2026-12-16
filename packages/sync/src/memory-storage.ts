import type { BlobKey, StoredEntry, SyncStorage } from './types.js';

/**
 * A queue held in a plain object.
 *
 * This is the reference implementation of {@link SyncStorage} and what the tests use to
 * stand for the device's disk: the test throws the engine away and builds a new one over
 * the same store, which is what a force-quit looks like from the queue's point of view.
 *
 * It is **not** durable, and the engine's first promise depends on durability, so the
 * engineer app must not ship with it. The real adapter is SQLite via `expo-sqlite`.
 *
 * Every read and write copies. Handing the engine a reference to the stored record would
 * let a bug in the engine mutate "disk" without a write, and the crash tests would then
 * pass while the real adapter lost data.
 */
export class MemorySyncStorage implements SyncStorage {
  #records = new Map<string, StoredEntry>();
  #blobKeys = new Map<string, BlobKey>();
  #sequence = 0;

  async nextSequence(): Promise<number> {
    this.#sequence += 1;
    return this.#sequence;
  }

  async append(record: StoredEntry): Promise<void> {
    this.#records.set(record.entry.id, clone(record));
  }

  async pending(): Promise<readonly StoredEntry[]> {
    return [...this.#records.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .map(clone);
  }

  async patch(
    id: string,
    changes: Partial<Omit<StoredEntry, 'entry' | 'sequence'>>,
  ): Promise<void> {
    const existing = this.#records.get(id);
    if (!existing) return;
    this.#records.set(id, clone({ ...existing, ...changes }));
  }

  async remove(id: string): Promise<void> {
    this.#records.delete(id);
  }

  async rememberBlobKey(key: BlobKey): Promise<void> {
    this.#blobKeys.set(key.blobId, { ...key });
  }

  async blobKeys(stream: string): Promise<readonly BlobKey[]> {
    return [...this.#blobKeys.values()]
      .filter((k) => k.stream === stream)
      .map((k) => ({ ...k }));
  }

  async forgetBlobKeys(stream: string): Promise<void> {
    for (const [id, key] of this.#blobKeys) {
      if (key.stream === stream) this.#blobKeys.delete(id);
    }
  }

  /** Test affordance: how many entries are on "disk" right now. */
  get size(): number {
    return this.#records.size;
  }
}

/**
 * A JSON round-trip rather than `structuredClone`, which is a host global this package
 * cannot assume: it compiles with no DOM and no Node types, because the Expo app has
 * neither. A stored entry is JSON by construction, so nothing is lost.
 */
function clone(record: StoredEntry): StoredEntry {
  return JSON.parse(JSON.stringify(record)) as StoredEntry;
}
