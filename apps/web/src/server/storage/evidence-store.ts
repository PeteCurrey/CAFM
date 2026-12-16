import 'server-only';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Where a photo, a signature or a certificate actually lives.
 *
 * The interface exists so that the production store is a configuration decision rather
 * than a rewrite: the filesystem implementation below is for development and CI, and S3
 * or R2 is the same three methods over a bucket. Nothing above this layer knows which.
 */
export interface StoredObject {
  readonly storageKey: string;
  /** SHA-256, computed here and never taken from the device. */
  readonly checksum: string;
  readonly sizeBytes: number;
  /** True when the object was already present and these bytes were not written. */
  readonly existed: boolean;
}

export interface EvidenceStore {
  /**
   * Write bytes at `key` unless something is already there.
   *
   * Not an overwrite, deliberately. The key is derived from the device's blob id, so a
   * second upload of the same id is a retry — but if the bytes differ it is a bug or an
   * attack, and silently replacing a photo that a certificate already cites is the one
   * outcome this component must never produce. The caller is told what is actually
   * stored and can compare checksums.
   */
  putIfAbsent(key: string, bytes: Uint8Array, contentType: string): Promise<StoredObject>;
  read(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The storage key for one device's file.
 *
 * Derived on the server from the tenant, the device and the device's blob id — never
 * taken from the request. Three properties follow, and all three matter:
 *
 *  - **Stable.** The same upload retried after a crash lands on the same key, which is
 *    what lets the sync engine resolve `{ $blob: id }` to the same place every time.
 *  - **Tenant-scoped.** The orgId is in the path and the hash, so no device can name a
 *    key belonging to another organisation.
 *  - **Opaque.** It is a hash, so nothing a device sends reaches the filesystem as a
 *    path segment and there is no traversal to defend against.
 */
export function evidenceKey(input: {
  orgId: string;
  deviceId: string | null;
  blobId: string;
  contentType: string;
}): string {
  const digest = createHash('sha256')
    .update(`${input.orgId}\u0000${input.deviceId ?? ''}\u0000${input.blobId}`)
    .digest('hex')
    .slice(0, 40);
  return `evidence/${input.orgId}/${digest}${extensionFor(input.contentType)}`;
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
};

/** What a handset may upload. Anything not listed is refused rather than stored. */
export const ACCEPTED_CONTENT_TYPES: readonly string[] = Object.keys(EXTENSIONS);

function extensionFor(contentType: string): string {
  return EXTENSIONS[contentType] ?? '.bin';
}

/**
 * Files on disk. Development and CI only.
 *
 * Production needs object storage: this has no redundancy, no lifecycle policy and no
 * way to serve a file to a client's auditor without going through the application. It is
 * here so that the upload path is exercised end to end by tests rather than mocked.
 */
export class FilesystemEvidenceStore implements EvidenceStore {
  constructor(private readonly root: string) {}

  #pathFor(key: string): string {
    const full = resolve(this.root, key);
    const within = resolve(this.root) + sep;
    // The key is server-generated, so this cannot currently fail. It is here because the
    // day someone passes a key through from a request, it should fail loudly.
    if (!full.startsWith(within)) throw new Error('Refusing a storage key outside the root');
    return full;
  }

  async putIfAbsent(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<StoredObject> {
    const path = this.#pathFor(key);

    const existing = await readIfPresent(path);
    if (existing) {
      return {
        storageKey: key,
        checksum: sha256(existing),
        sizeBytes: existing.byteLength,
        existed: true,
      };
    }

    await mkdir(dirname(path), { recursive: true });
    // Write beside the target and rename, so a crash mid-write cannot leave a truncated
    // photo that looks like a complete one.
    const temporary = `${path}.${process.pid}.partial`;
    await writeFile(temporary, bytes);
    await writeFile(`${path}.type`, contentType, 'utf8');
    await rename(temporary, path);

    return {
      storageKey: key,
      checksum: sha256(bytes),
      sizeBytes: bytes.byteLength,
      existed: false,
    };
  }

  async read(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const path = this.#pathFor(key);
    const bytes = await readIfPresent(path);
    if (!bytes) return null;
    const contentType = (await readIfPresent(`${path}.type`)) ?? null;
    return {
      bytes,
      contentType: contentType ? Buffer.from(contentType).toString('utf8') : 'application/octet-stream',
    };
  }
}

async function readIfPresent(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = (error as { code: unknown }).code;
      if (code === 'ENOENT') return null;
    }
    throw error;
  }
}

let store: EvidenceStore | undefined;

/**
 * The store this process uses.
 *
 * `EVIDENCE_STORE_PATH` is a development convenience; production will set an object
 * store here instead, and the only line that changes is this one.
 */
export function evidenceStore(): EvidenceStore {
  store ??= new FilesystemEvidenceStore(
    process.env.EVIDENCE_STORE_PATH ?? join(process.cwd(), '.evidence'),
  );
  return store;
}

/** For tests, which need a store they can point at a temporary directory. */
export function setEvidenceStore(replacement: EvidenceStore | undefined): void {
  store = replacement;
}
