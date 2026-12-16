import type { SqlDriver } from './sqlite-storage';

/**
 * A local mirror of records the server owns.
 *
 * The outbox in this package carries work *up*. This carries it *down*, and the two are
 * not symmetrical: the device is the author of what it sends and merely a reader of what
 * it receives, so a mirror never merges and never conflicts. It replaces.
 *
 * Deliberately knows nothing about jobs, visits or assets. It stores an id, a sort key and
 * an opaque payload, which is all the reconciliation below needs — and keeps this package
 * free of the domain, so the engineer app and its tests exercise exactly the same code.
 */

export interface MirrorUpdate<T> {
  /** Records whose detail arrived this pull. Upserted. */
  readonly records: readonly T[];
  /**
   * The complete set of ids the server says are in scope.
   *
   * Anything absent is deleted. `null` means the server did not say — the mirror then
   * only upserts, because deleting on an unknown manifest would empty the device.
   */
  readonly ids: readonly string[] | null;
  /** Stored verbatim and handed back as the next pull's `since`. */
  readonly syncedAt: string;
}

export interface MirrorOptions<T> {
  /** Table name, so one database can hold more than one mirror. */
  readonly table: string;
  readonly id: (record: T) => string;
  /**
   * What the mirror sorts on, lowest first. `null` sorts last.
   *
   * A visit sorts on when it is planned, so unscheduled work falls to the bottom rather
   * than the top, which is where an engineer expects it.
   */
  readonly orderKey: (record: T) => string | null;
}

export class SyncMirror<T> {
  private constructor(
    private readonly sql: SqlDriver,
    private readonly options: MirrorOptions<T>,
  ) {}

  static async open<T>(sql: SqlDriver, options: MirrorOptions<T>): Promise<SyncMirror<T>> {
    const mirror = new SyncMirror(sql, options);
    await mirror.migrate();
    return mirror;
  }

  private get table(): string {
    // Interpolated into DDL, so it may not come from anywhere but this app's own code.
    if (!/^[a-z_][a-z0-9_]*$/.test(this.options.table)) {
      throw new Error(`Unsafe mirror table name: ${this.options.table}`);
    }
    return this.options.table;
  }

  private async migrate(): Promise<void> {
    await this.sql.execute(`
      CREATE TABLE IF NOT EXISTS ${this.table} (
        id TEXT PRIMARY KEY,
        order_key TEXT,
        payload TEXT NOT NULL
      )
    `);
    await this.sql.execute(`
      CREATE TABLE IF NOT EXISTS ${this.table}_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
  }

  /**
   * Apply one pull.
   *
   * Upsert first, then delete what the manifest omits, then move the watermark — in that
   * order and in one transaction. Out of order it would be possible to advance the
   * watermark past records that were never stored, and the device would never ask for
   * them again: the work would be gone until someone reinstalled the app.
   */
  async apply(update: MirrorUpdate<T>): Promise<void> {
    await this.sql.execute('BEGIN');
    try {
      for (const record of update.records) {
        await this.sql.execute(
          `INSERT INTO ${this.table} (id, order_key, payload) VALUES (?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET order_key = excluded.order_key,
                                          payload = excluded.payload`,
          [this.options.id(record), this.options.orderKey(record), JSON.stringify(record)],
        );
      }

      if (update.ids !== null) {
        const keep = new Set(update.ids);
        const existing = await this.sql.select<{ id: string }>(
          `SELECT id FROM ${this.table}`,
        );
        for (const row of existing) {
          if (!keep.has(row.id)) {
            await this.sql.execute(`DELETE FROM ${this.table} WHERE id = ?`, [row.id]);
          }
        }
      }

      await this.sql.execute(
        `INSERT INTO ${this.table}_meta (key, value) VALUES ('syncedAt', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [update.syncedAt],
      );
      await this.sql.execute('COMMIT');
    } catch (error) {
      await this.sql.execute('ROLLBACK');
      throw error;
    }
  }

  /** The `since` for the next pull, or `null` if this device has never synced. */
  async watermark(): Promise<string | null> {
    const rows = await this.sql.select<{ value: string }>(
      `SELECT value FROM ${this.table}_meta WHERE key = 'syncedAt'`,
    );
    return rows[0]?.value ?? null;
  }

  /** Everything held, in order. Nulls last. */
  async all(): Promise<T[]> {
    const rows = await this.sql.select<{ payload: string }>(
      `SELECT payload FROM ${this.table}
       ORDER BY order_key IS NULL, order_key ASC`,
    );
    return rows.map((row) => JSON.parse(row.payload) as T);
  }

  async get(id: string): Promise<T | null> {
    const rows = await this.sql.select<{ payload: string }>(
      `SELECT payload FROM ${this.table} WHERE id = ?`,
      [id],
    );
    const payload = rows[0]?.payload;
    return payload === undefined ? null : (JSON.parse(payload) as T);
  }

  async count(): Promise<number> {
    const rows = await this.sql.select<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${this.table}`,
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Forget everything, for a sign-out. The queue of unsent work is not ours to clear. */
  async clear(): Promise<void> {
    await this.sql.execute(`DELETE FROM ${this.table}`);
    await this.sql.execute(`DELETE FROM ${this.table}_meta`);
  }
}
