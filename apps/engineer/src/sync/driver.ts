import * as SQLite from 'expo-sqlite';
import type { SqlDriver, SqlParam } from '@cafm/sync';

/**
 * `expo-sqlite` behind the queue's SQL seam.
 *
 * Deliberately thin. Everything that decides whether an engineer's work survives being
 * force-quit lives in `SqliteSyncStorage`, which is exercised in CI against `node:sqlite`
 * through this same interface. If the logic lived here it would only ever be tested on a
 * device, which means in practice it would not be tested.
 */
export class ExpoSqlDriver implements SqlDriver {
  private constructor(private readonly db: SQLite.SQLiteDatabase) {}

  static async open(databaseName = 'cafm-queue.db'): Promise<ExpoSqlDriver> {
    return new ExpoSqlDriver(await SQLite.openDatabaseAsync(databaseName));
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<void> {
    if (params.length === 0) {
      await this.db.execAsync(sql);
      return;
    }
    await this.db.runAsync(sql, params as SQLite.SQLiteBindValue[]);
  }

  async select<T>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
    return this.db.getAllAsync<T>(sql, params as SQLite.SQLiteBindValue[]);
  }
}
