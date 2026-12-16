import type { Mutation, SendOutcome, SyncTransport, Upload } from './types';

/**
 * The transport that talks to the CAFM server.
 *
 * `fetch` is injected rather than reached for, like `now()` in the engine and for the
 * same two reasons: this package compiles with no DOM and no Node types, and a transport
 * that takes its network as an argument is a transport a test can drive without a server.
 */

export interface HttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface FetchInit {
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

export type FetchLike = (url: string, init: FetchInit) => Promise<HttpResponse>;

/**
 * Sending a file is genuinely platform-specific — React Native posts a `FormData` with a
 * `{ uri, name, type }` part and never reads the bytes into JavaScript, which is what
 * keeps a 12-megapixel photo out of the heap. So it is an interface, not a branch.
 */
export interface FileSender {
  send(input: {
    url: string;
    headers: Record<string, string>;
    fields: Record<string, string>;
    file: { uri: string; name: string; type: string };
  }): Promise<HttpResponse>;
}

export interface HttpSyncTransportDeps {
  /** The server's origin, e.g. `https://app.entirefm.co.uk`. No trailing slash. */
  baseUrl: string;
  fetch: FetchLike;
  files: FileSender;
  /** Identifies this handset. Part of the storage key the server derives. */
  deviceId: string;
  /** Headers to authenticate with, read fresh each call so a rotated token is picked up. */
  headers: () => Promise<Record<string, string>>;
}

interface MutationResponse {
  results?: {
    id: string;
    status: 'accepted' | 'rejected' | 'failed' | 'skipped';
    code?: string;
    message?: string;
  }[];
}

interface UploadResponse {
  storageKey?: string;
}

interface ErrorResponse {
  error?: { code?: string; message?: string };
}

export class HttpSyncTransport implements SyncTransport {
  constructor(private readonly deps: HttpSyncTransportDeps) {}

  async sendMutation(mutation: Mutation): Promise<SendOutcome> {
    const response = await this.deps.fetch(`${this.deps.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await this.deps.headers()) },
      body: JSON.stringify({
        deviceId: this.deps.deviceId,
        mutations: [
          {
            id: mutation.id,
            stream: mutation.stream,
            name: mutation.name,
            payload: mutation.payload,
            occurredAt: mutation.occurredAt,
          },
        ],
      }),
    });

    const transport = await transportLevelOutcome(response);
    if (transport) return transport;

    const body = (await safeJson(response)) as MutationResponse | null;
    const result = body?.results?.[0];
    if (!result) {
      return { status: 'unavailable', message: 'The server returned no result' };
    }

    switch (result.status) {
      case 'accepted':
        return { status: 'accepted' };
      case 'rejected':
        return {
          status: 'rejected',
          code: result.code ?? 'rejected',
          message: result.message ?? 'The server refused this',
        };
      default:
        // `failed` and `skipped` both mean "not applied, try again" — the first because
        // the server broke, the second because something ahead of it in the stream did.
        return { status: 'unavailable', message: result.message ?? result.status };
    }
  }

  async sendUpload(upload: Upload): Promise<SendOutcome> {
    const response = await this.deps.files.send({
      url: `${this.deps.baseUrl}/api/sync/uploads`,
      headers: await this.deps.headers(),
      fields: { blobId: upload.id, deviceId: this.deps.deviceId },
      file: {
        uri: upload.localUri,
        name: `${upload.id}${extensionFor(upload.contentType)}`,
        type: upload.contentType,
      },
    });

    const transport = await transportLevelOutcome(response);
    if (transport) return transport;

    const body = (await safeJson(response)) as UploadResponse | null;
    if (!body?.storageKey) {
      return { status: 'unavailable', message: 'The server returned no storage key' };
    }
    return { status: 'accepted', storageKey: body.storageKey };
  }
}

/**
 * Turn an HTTP status into an outcome, or `null` to carry on reading the body.
 *
 * The distinction this draws is the one the whole queue depends on. 4xx is the server
 * saying no on the merits and will say it again; 5xx and anything else is worth another
 * go. Getting this backwards either discards an engineer's work or retries a refusal
 * for ever.
 */
async function transportLevelOutcome(response: HttpResponse): Promise<SendOutcome | null> {
  if (response.ok) return null;

  if (response.status === 401 || response.status === 403) {
    // Not retryable by the queue: somebody has to sign in again. Parked, so the app can
    // say so rather than silently stop syncing.
    const error = await readError(response);
    return { status: 'rejected', code: error.code ?? 'unauthorised', message: error.message };
  }

  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    return { status: 'unavailable', message: `The server answered ${response.status}` };
  }

  if (response.status >= 400) {
    const error = await readError(response);
    return { status: 'rejected', code: error.code ?? `http_${response.status}`, message: error.message };
  }

  return null;
}

async function readError(response: HttpResponse): Promise<{ code?: string; message: string }> {
  const body = (await safeJson(response)) as ErrorResponse | null;
  const result: { code?: string; message: string } = {
    message: body?.error?.message ?? `The server answered ${response.status}`,
  };
  if (body?.error?.code !== undefined) result.code = body.error.code;
  return result;
}

async function safeJson(response: HttpResponse): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'audio/mp4': '.m4a',
};

function extensionFor(contentType: string): string {
  return EXTENSIONS[contentType] ?? '.bin';
}
