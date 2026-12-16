import type { BlobKey, StoredEntry, SyncStorage } from './types';

/**
 * The little bit of SQL the queue needs, and nothing more.
 *
 * `expo-sqlite` on the handset and `node:sqlite` in CI both implement this in a dozen
 * lines, which is the point: the adapter that holds an engineer's unsent work is the
 * same code in the test as on the device. A storage adapter tested only through a mock
 * is a storage adapter nobody has tested.
 */
export type SqlParam = string | number | null;

export interface SqlDriver {
  execute(sql: string, params?: readonly SqlParam[]): Promise<void>;
  select<T>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
}

interface EntryRow {
  id: string;
  sequence: number;
  entry: string;
  state: string;
  attempts: number;
  not_before: number;
  last_error: string | null;
  rejection: string | null;
}

interface BlobRow {
  blob_id: string;
  stream: string;
  storage_key: string;
}

/**
 * The queue, on disk.
 *
 * This is the implementation the engineer app ships. `MemorySyncStorage` is a reference
 * and a test double; this is the one the promise rests on, because `enqueue` resolving
 * has to mean the work would survive the process being killed a millisecond later.
 *
 * Call {@link open} rather than the constructor: the tables have to exist first.
 */
export class SqliteSyncStorage implements SyncStorage {
  private constructor(private readonly sql: SqlDriver) {}

  /**
   * Create the tables if they are not there, and return a ready adapter.
   *
   * Write-ahead logging with `synchronous = NORMAL` is the right trade here. A
   * force-quit is the process dying, not the device losing power, and WAL survives
   * process death intact — the committed transaction is in the log whether or not the
   * app got to close the database. `FULL` would add an fsync per commit to protect
   * against something a phone very rarely does, on the hot path of every photo.
   */
  static async open(sql: SqlDriver): Promise<SqliteSyncStorage> {
    await sql.execute('PRAGMA journal_mode = WAL');
    await sql.execute('PRAGMA synchronous = NORMAL');
    await sql.execute(`
      CREATE TABLE IF NOT EXISTS queue_entry (
        id         TEXT    PRIMARY KEY,
        sequence   INTEGER NOT NULL,
        stream     TEXT    NOT NULL,
        entry      TEXT    NOT NULL,
        state      TEXT    NOT NULL,
        attempts   INTEGER NOT NULL DEFAULT 0,
        not_before INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        rejection  TEXT
      )
    `);
    await sql.execute(
      'CREATE INDEX IF NOT EXISTS queue_entry_sequence ON queue_entry (sequence)',
    );
    await sql.execute(`
      CREATE TABLE IF NOT EXISTS blob_key (
        blob_id     TEXT PRIMARY KEY,
        stream      TEXT NOT NULL,
        storage_key TEXT NOT NULL
      )
    `);
    await sql.execute(
      'CREATE INDEX IF NOT EXISTS blob_key_stream ON blob_key (stream)',
    );
    await sql.execute(`
      CREATE TABLE IF NOT EXISTS queue_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
    return new SqliteSyncStorage(sql);
  }

  /**
   * The next sequence number, from a counter rather than `max(sequence) + 1`.
   *
   * Entries are deleted as they are delivered, so the maximum can go down. Reusing a
   * number would put a new entry behind one already queued, and the engineer's work
   * would reach the server in an order they never performed it in.
   */
  async nextSequence(): Promise<number> {
    await this.sql.execute(
      `INSERT INTO queue_meta (key, value) VALUES ('sequence', '1')
       ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`,
    );
    const rows = await this.sql.select<{ value: string }>(
      `SELECT value FROM queue_meta WHERE key = 'sequence'`,
    );
    return Number(rows[0]?.value ?? 1);
  }

  async append(record: StoredEntry): Promise<void> {
    await this.sql.execute(
      `INSERT INTO queue_entry
         (id, sequence, stream, entry, state, attempts, not_before, last_error, rejection)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
      [
        record.entry.id,
        record.sequence,
        record.entry.stream,
        JSON.stringify(record.entry),
        record.state,
        record.attempts,
        record.notBefore,
        record.lastError,
        record.rejection === null ? null : JSON.stringify(record.rejection),
      ],
    );
  }

  async pending(): Promise<readonly StoredEntry[]> {
    const rows = await this.sql.select<EntryRow>(
      'SELECT * FROM queue_entry ORDER BY sequence ASC',
    );
    return rows.map(toStoredEntry);
  }

  async patch(
    id: string,
    changes: Partial<Omit<StoredEntry, 'entry' | 'sequence'>>,
  ): Promise<void> {
    const sets: string[] = [];
    const params: SqlParam[] = [];

    if (changes.state !== undefined) {
      sets.push('state = ?');
      params.push(changes.state);
    }
    if (changes.attempts !== undefined) {
      sets.push('attempts = ?');
      params.push(changes.attempts);
    }
    if (changes.notBefore !== undefined) {
      sets.push('not_before = ?');
      params.push(changes.notBefore);
    }
    if (changes.lastError !== undefined) {
      sets.push('last_error = ?');
      params.push(changes.lastError);
    }
    if (changes.rejection !== undefined) {
      sets.push('rejection = ?');
      params.push(changes.rejection === null ? null : JSON.stringify(changes.rejection));
    }
    if (sets.length === 0) return;

    params.push(id);
    await this.sql.execute(
      `UPDATE queue_entry SET ${sets.join(', ')} WHERE id = ?`,
      params,
    );
  }

  async remove(id: string): Promise<void> {
    await this.sql.execute('DELETE FROM queue_entry WHERE id = ?', [id]);
  }

  async rememberBlobKey(key: BlobKey): Promise<void> {
    await this.sql.execute(
      `INSERT INTO blob_key (blob_id, stream, storage_key) VALUES (?, ?, ?)
       ON CONFLICT (blob_id) DO UPDATE SET storage_key = excluded.storage_key`,
      [key.blobId, key.stream, key.storageKey],
    );
  }

  async blobKeys(stream: string): Promise<readonly BlobKey[]> {
    const rows = await this.sql.select<BlobRow>(
      'SELECT * FROM blob_key WHERE stream = ?',
      [stream],
    );
    return rows.map((row) => ({
      blobId: row.blob_id,
      stream: row.stream,
      storageKey: row.storage_key,
    }));
  }

  async forgetBlobKeys(stream: string): Promise<void> {
    await this.sql.execute('DELETE FROM blob_key WHERE stream = ?', [stream]);
  }
}

function toStoredEntry(row: EntryRow): StoredEntry {
  return {
    entry: JSON.parse(row.entry) as StoredEntry['entry'],
    state: row.state as StoredEntry['state'],
    attempts: row.attempts,
    notBefore: row.not_before,
    lastError: row.last_error,
    rejection: row.rejection === null ? null : (JSON.parse(row.rejection) as StoredEntry['rejection']),
    sequence: row.sequence,
  };
}
