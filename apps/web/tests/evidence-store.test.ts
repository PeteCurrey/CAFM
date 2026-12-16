import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ACCEPTED_CONTENT_TYPES,
  FilesystemEvidenceStore,
  evidenceKey,
  sha256,
} from '../src/server/storage/evidence-store';

const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

let root: string;
let store: FilesystemEvidenceStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cafm-evidence-'));
  store = new FilesystemEvidenceStore(root);
});

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));

describe('the storage key', () => {
  it('is the same every time, so a retried upload lands in one place', () => {
    const input = { orgId: ORG, deviceId: 'phone-1', blobId: 'photo-1', contentType: 'image/jpeg' };
    expect(evidenceKey(input)).toBe(evidenceKey(input));
  });

  it('differs between tenants, so no device can name another organisation\'s file', () => {
    const a = evidenceKey({ orgId: ORG, deviceId: 'phone-1', blobId: 'photo-1', contentType: 'image/jpeg' });
    const b = evidenceKey({ orgId: OTHER, deviceId: 'phone-1', blobId: 'photo-1', contentType: 'image/jpeg' });

    expect(a).not.toBe(b);
    expect(a.startsWith(`evidence/${ORG}/`)).toBe(true);
    expect(b.startsWith(`evidence/${OTHER}/`)).toBe(true);
  });

  it('differs between devices that happen to choose the same blob id', () => {
    const a = evidenceKey({ orgId: ORG, deviceId: 'phone-1', blobId: 'photo-1', contentType: 'image/jpeg' });
    const b = evidenceKey({ orgId: ORG, deviceId: 'phone-2', blobId: 'photo-1', contentType: 'image/jpeg' });
    expect(a).not.toBe(b);
  });

  it('puts nothing the device sent into the path', () => {
    const key = evidenceKey({
      orgId: ORG,
      deviceId: '../../../etc',
      blobId: '../../passwd',
      contentType: 'image/jpeg',
    });

    expect(key).not.toContain('..');
    expect(key).toMatch(new RegExp(`^evidence/${ORG}/[0-9a-f]{40}\\.jpg$`));
  });

  it('names the file by what it is, and falls back rather than guessing', () => {
    const base = { orgId: ORG, deviceId: null, blobId: 'b' };
    expect(evidenceKey({ ...base, contentType: 'image/png' })).toMatch(/\.png$/);
    expect(evidenceKey({ ...base, contentType: 'application/pdf' })).toMatch(/\.pdf$/);
    expect(evidenceKey({ ...base, contentType: 'application/x-sh' })).toMatch(/\.bin$/);
  });

  it('accepts the kinds of file an engineer actually produces', () => {
    expect(ACCEPTED_CONTENT_TYPES).toContain('image/jpeg');
    expect(ACCEPTED_CONTENT_TYPES).toContain('image/heic');
    expect(ACCEPTED_CONTENT_TYPES).toContain('application/pdf');
    expect(ACCEPTED_CONTENT_TYPES).not.toContain('text/html');
    expect(ACCEPTED_CONTENT_TYPES).not.toContain('application/x-sh');
  });
});

describe('storing bytes', () => {
  it('writes the file and checksums it itself', async () => {
    const content = bytes('a photo of a burnt contactor');
    const result = await store.putIfAbsent('evidence/org/a.jpg', content, 'image/jpeg');

    expect(result.existed).toBe(false);
    expect(result.sizeBytes).toBe(content.byteLength);
    expect(result.checksum).toBe(sha256(content));

    const onDisk = await readFile(join(root, 'evidence/org/a.jpg'));
    expect(new Uint8Array(onDisk)).toEqual(content);
  });

  it('leaves an existing file alone when the same upload is retried', async () => {
    const content = bytes('the original photo');
    await store.putIfAbsent('evidence/org/a.jpg', content, 'image/jpeg');
    const second = await store.putIfAbsent('evidence/org/a.jpg', content, 'image/jpeg');

    expect(second.existed).toBe(true);
    expect(second.checksum).toBe(sha256(content));
  });

  it('will not let a second upload replace evidence that is already there', async () => {
    await store.putIfAbsent('evidence/org/a.jpg', bytes('the real photo'), 'image/jpeg');
    const attempt = await store.putIfAbsent(
      'evidence/org/a.jpg',
      bytes('a different photo entirely'),
      'image/jpeg',
    );

    // The caller is told what is actually stored — which is not what it just sent.
    expect(attempt.existed).toBe(true);
    expect(attempt.checksum).toBe(sha256(bytes('the real photo')));

    const onDisk = await readFile(join(root, 'evidence/org/a.jpg'));
    expect(onDisk.toString('utf8')).toBe('the real photo');
  });

  it('reads back what it stored, with the type it was given', async () => {
    await store.putIfAbsent('evidence/org/a.png', bytes('png bytes'), 'image/png');
    const read = await store.read('evidence/org/a.png');

    expect(read?.contentType).toBe('image/png');
    expect(Buffer.from(read!.bytes).toString('utf8')).toBe('png bytes');
  });

  it('returns nothing for a key that was never written', async () => {
    expect(await store.read('evidence/org/missing.jpg')).toBeNull();
  });

  it('refuses a key that would escape the root', async () => {
    await expect(
      store.putIfAbsent('../../../etc/cron.d/payload', bytes('x'), 'image/jpeg'),
    ).rejects.toThrow(/outside the root/);
  });

  it('leaves no partial file behind for a reader to mistake for a whole one', async () => {
    // The write goes to a temporary name and is renamed into place, so the only thing
    // that ever appears at the key is a complete file.
    const content = bytes('x'.repeat(5000));
    await store.putIfAbsent('evidence/org/big.jpg', content, 'image/jpeg');

    const read = await store.read('evidence/org/big.jpg');
    expect(read?.bytes.byteLength).toBe(5000);
  });
});
