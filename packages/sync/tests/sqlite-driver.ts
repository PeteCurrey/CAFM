import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver, SqlParam } from '../src/sqlite-storage';

/**
 * `node:sqlite` behind the driver seam.
 *
 * The handset uses `expo-sqlite`, which is the same dozen lines against the same real
 * SQLite. That is the point of the seam: the adapter holding an engineer's unsent work
 * is exercised in CI against a database that behaves like the one on the phone, not
 * against a mock that agrees with whatever the code does.
 */
export class NodeSqlDriver implements SqlDriver {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<void> {
    if (params.length === 0) {
      this.db.exec(sql);
      return;
    }
    this.db.prepare(sql).run(...params);
  }

  async select<T>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  close(): void {
    this.db.close();
  }
}
