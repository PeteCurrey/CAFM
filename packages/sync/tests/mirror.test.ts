import { beforeEach, describe, expect, it } from 'vitest';
import { SyncMirror } from '../src/mirror';
import { NodeSqlDriver } from './sqlite-driver';

interface Visit {
  id: string;
  plannedStartAt: string | null;
  title: string;
}

const visit = (id: string, plannedStartAt: string | null, title = 'Work'): Visit => ({
  id,
  plannedStartAt,
  title,
});

let mirror: SyncMirror<Visit>;

beforeEach(async () => {
  mirror = await SyncMirror.open(new NodeSqlDriver(':memory:'), {
    table: 'cached_visit',
    id: (record) => record.id,
    orderKey: (record) => record.plannedStartAt,
  });
});

describe('holding what the server sent', () => {
  it('stores records and hands back the watermark', async () => {
    await mirror.apply({
      records: [visit('a', '2027-01-14T10:00:00Z')],
      ids: ['a'],
      syncedAt: '2027-01-14T09:00:00Z',
    });

    expect(await mirror.count()).toBe(1);
    expect(await mirror.watermark()).toBe('2027-01-14T09:00:00Z');
    expect((await mirror.get('a'))?.title).toBe('Work');
  });

  it('starts with no watermark, so a new device asks for everything', async () => {
    expect(await mirror.watermark()).toBeNull();
  });

  it('replaces a record rather than merging it, because the server owns it', async () => {
    await mirror.apply({ records: [visit('a', null, 'Old')], ids: ['a'], syncedAt: '1' });
    await mirror.apply({ records: [visit('a', null, 'New')], ids: ['a'], syncedAt: '2' });

    expect(await mirror.count()).toBe(1);
    expect((await mirror.get('a'))?.title).toBe('New');
  });

  it('sorts by the order key, with undated work last', async () => {
    await mirror.apply({
      records: [
        visit('later', '2027-01-14T15:00:00Z'),
        visit('undated', null),
        visit('earlier', '2027-01-14T08:00:00Z'),
      ],
      ids: ['later', 'undated', 'earlier'],
      syncedAt: '1',
    });

    expect((await mirror.all()).map((row) => row.id)).toEqual([
      'earlier',
      'later',
      'undated',
    ]);
  });
});

describe('forgetting what fell out of scope', () => {
  it('deletes a record the manifest omits, even when the pull detailed nothing', async () => {
    await mirror.apply({
      records: [visit('a', '2027-01-14T10:00:00Z'), visit('b', '2027-01-14T11:00:00Z')],
      ids: ['a', 'b'],
      syncedAt: '1',
    });

    // The reassignment case: nothing changed for this device, so the server details
    // nothing — the manifest is the only thing saying 'a' is no longer yours.
    await mirror.apply({ records: [], ids: ['b'], syncedAt: '2' });

    expect((await mirror.all()).map((row) => row.id)).toEqual(['b']);
    expect(await mirror.get('a')).toBeNull();
  });

  it('keeps everything when the manifest is unknown, rather than emptying the device', async () => {
    await mirror.apply({ records: [visit('a', null)], ids: ['a'], syncedAt: '1' });
    await mirror.apply({ records: [], ids: null, syncedAt: '2' });

    expect(await mirror.count()).toBe(1);
    expect(await mirror.watermark()).toBe('2');
  });

  it('clears on sign-out', async () => {
    await mirror.apply({ records: [visit('a', null)], ids: ['a'], syncedAt: '1' });
    await mirror.clear();

    expect(await mirror.count()).toBe(0);
    // A cleared device must ask for everything again, not resume from a stale watermark.
    expect(await mirror.watermark()).toBeNull();
  });
});

describe('surviving a bad apply', () => {
  it('moves neither the records nor the watermark when one record is unstorable', async () => {
    await mirror.apply({ records: [visit('a', null, 'Kept')], ids: ['a'], syncedAt: '1' });

    const circular: Record<string, unknown> = { id: 'b', plannedStartAt: null };
    circular['self'] = circular;

    await expect(
      mirror.apply({
        records: [visit('c', null), circular as unknown as Visit],
        ids: ['a', 'c', 'b'],
        syncedAt: '2',
      }),
    ).rejects.toThrow();

    // All or nothing: a half-applied pull with an advanced watermark would lose 'c'
    // permanently, because the next pull would not mention it again.
    expect((await mirror.all()).map((row) => row.id)).toEqual(['a']);
    expect(await mirror.watermark()).toBe('1');
  });
});

describe('guarding the table name', () => {
  it('refuses a name it would have to interpolate unsafely', async () => {
    await expect(
      SyncMirror.open(new NodeSqlDriver(':memory:'), {
        table: 'visit; DROP TABLE queue_entry',
        id: (record: Visit) => record.id,
        orderKey: () => null,
      }),
    ).rejects.toThrow(/Unsafe mirror table name/);
  });
});
