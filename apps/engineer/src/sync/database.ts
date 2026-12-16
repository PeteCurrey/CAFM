import { ExpoSqlDriver } from './driver';

/**
 * The one database connection this app has.
 *
 * The outbox and the work mirror share it deliberately. They are separate tables but not
 * separate concerns: the mirror writes inside an explicit transaction, and a second
 * connection to the same file would put that transaction in a different scope, so a
 * rollback would not undo what the other connection had already committed.
 */
let driver: ExpoSqlDriver | undefined;
let opening: Promise<ExpoSqlDriver> | undefined;

export async function database(): Promise<ExpoSqlDriver> {
  if (driver) return driver;
  opening ??= (async () => {
    driver = await ExpoSqlDriver.open();
    return driver;
  })();
  return opening;
}
