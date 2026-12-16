import { describe, expect, it } from 'vitest';
import {
  HttpSyncTransport,
  type FetchInit,
  type FileSender,
  type HttpResponse,
} from '../src/http-transport';
import { mutation, upload } from './support';

function response(status: number, body: unknown): HttpResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function transport(
  reply: (url: string, init: FetchInit) => HttpResponse,
  fileReply: HttpResponse = response(200, { storageKey: 'evidence/org/abc.jpg' }),
) {
  const calls: { url: string; init: FetchInit }[] = [];
  const fileCalls: Parameters<FileSender['send']>[0][] = [];

  const sender: FileSender = {
    async send(input) {
      fileCalls.push(input);
      return fileReply;
    },
  };

  return {
    calls,
    fileCalls,
    transport: new HttpSyncTransport({
      baseUrl: 'https://app.entirefm.co.uk',
      deviceId: 'callum-iphone',
      headers: async () => ({ authorization: 'Bearer token-abc' }),
      files: sender,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return reply(url, init);
      },
    }),
  };
}

describe('sending a mutation', () => {
  it('posts it where the server expects, with the device and the credentials', async () => {
    const { transport: t, calls } = transport(() =>
      response(200, { results: [{ id: 'm1', status: 'accepted' }] }),
    );

    const outcome = await t.sendMutation(mutation('m1', 'job-1', 'visit.arrive', { visitId: 'v1' }));

    expect(outcome).toEqual({ status: 'accepted' });
    expect(calls[0]?.url).toBe('https://app.entirefm.co.uk/api/sync');
    expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer token-abc' });
    expect(JSON.parse(calls[0]!.init.body!)).toEqual({
      deviceId: 'callum-iphone',
      mutations: [
        {
          id: 'm1',
          stream: 'job-1',
          name: 'visit.arrive',
          payload: { visitId: 'v1' },
          occurredAt: '2026-12-16T09:00:00.000Z',
        },
      ],
    });
  });

  it('reads the credentials fresh on every call, so a rotated token is picked up', async () => {
    let token = 'first';
    const calls: FetchInit[] = [];
    const t = new HttpSyncTransport({
      baseUrl: 'https://app.entirefm.co.uk',
      deviceId: 'd',
      headers: async () => ({ authorization: token }),
      files: { send: async () => response(200, {}) },
      fetch: async (_url, init) => {
        calls.push(init);
        return response(200, { results: [{ id: 'm1', status: 'accepted' }] });
      },
    });

    await t.sendMutation(mutation('m1', 'job-1', 'visit.arrive'));
    token = 'second';
    await t.sendMutation(mutation('m2', 'job-1', 'visit.arrive'));

    expect(calls[0]?.headers?.authorization).toBe('first');
    expect(calls[1]?.headers?.authorization).toBe('second');
  });

  it('passes a refusal through with its code, so the queue parks instead of retrying', async () => {
    const { transport: t } = transport(() =>
      response(200, {
        results: [
          { id: 'm1', status: 'rejected', code: 'competency_missing', message: 'No valid FGas certificate' },
        ],
      }),
    );

    expect(await t.sendMutation(mutation('m1', 'job-1', 'visit.complete'))).toEqual({
      status: 'rejected',
      code: 'competency_missing',
      message: 'No valid FGas certificate',
    });
  });

  it('treats a skipped entry as worth trying again, not as a refusal', async () => {
    // The server skipped it because something ahead of it in the stream failed. The
    // queue will send it again behind whatever is fixed; parking it would be wrong.
    const { transport: t } = transport(() =>
      response(200, { results: [{ id: 'm1', status: 'skipped', message: 'An earlier entry failed' }] }),
    );

    expect(await t.sendMutation(mutation('m1', 'job-1', 'task.complete'))).toMatchObject({
      status: 'unavailable',
    });
  });

  it('treats a server-side failure as worth trying again', async () => {
    const { transport: t } = transport(() =>
      response(200, { results: [{ id: 'm1', status: 'failed', message: 'Database unavailable' }] }),
    );

    expect(await t.sendMutation(mutation('m1', 'job-1', 'task.complete'))).toMatchObject({
      status: 'unavailable',
    });
  });
});

describe('what an HTTP status means for the queue', () => {
  const cases: { status: number; expected: 'rejected' | 'unavailable'; why: string }[] = [
    { status: 400, expected: 'rejected', why: 'a malformed payload will be malformed next time too' },
    { status: 401, expected: 'rejected', why: 'somebody has to sign in; retrying cannot fix it' },
    { status: 403, expected: 'rejected', why: 'the permission will not appear on its own' },
    { status: 404, expected: 'rejected', why: 'the endpoint is not there' },
    { status: 408, expected: 'unavailable', why: 'a timeout is the network, not the request' },
    { status: 429, expected: 'unavailable', why: 'being asked to slow down is not being refused' },
    { status: 500, expected: 'unavailable', why: 'the server broke, and may well recover' },
    { status: 502, expected: 'unavailable', why: 'a bad gateway is a network condition' },
    { status: 503, expected: 'unavailable', why: 'unavailable means unavailable' },
  ];

  for (const { status, expected, why } of cases) {
    it(`treats ${status} as ${expected}, because ${why}`, async () => {
      const { transport: t } = transport(() =>
        response(status, { error: { code: 'x', message: 'nope' } }),
      );
      expect((await t.sendMutation(mutation('m1', 'job-1', 'visit.arrive'))).status).toBe(expected);
    });
  }

  it('does not throw away work when the response is not JSON at all', async () => {
    // A captive portal answering 502 with an HTML login page is an ordinary morning in
    // a retail park. Unparseable is not the same as refused.
    const { transport: t } = transport(() => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('Unexpected token < in JSON');
      },
      text: async () => '<html>Sign in to WiFi</html>',
    }));

    expect((await t.sendMutation(mutation('m1', 'job-1', 'visit.arrive'))).status).toBe(
      'unavailable',
    );
  });

  it('does not accept a 200 with nothing useful in it', async () => {
    const { transport: t } = transport(() => response(200, { results: [] }));
    expect((await t.sendMutation(mutation('m1', 'job-1', 'visit.arrive'))).status).toBe(
      'unavailable',
    );
  });
});

describe('sending a file', () => {
  it('sends the local file by reference, with the blob id the server keys on', async () => {
    const { transport: t, fileCalls } = transport(() => response(200, {}));

    const outcome = await t.sendUpload(upload('photo-1', 'job-1'));

    expect(outcome).toEqual({ status: 'accepted', storageKey: 'evidence/org/abc.jpg' });
    expect(fileCalls[0]).toMatchObject({
      url: 'https://app.entirefm.co.uk/api/sync/uploads',
      headers: { authorization: 'Bearer token-abc' },
      fields: { blobId: 'photo-1', deviceId: 'callum-iphone' },
      file: {
        uri: 'file:///var/mobile/photo-1.jpg',
        name: 'photo-1.jpg',
        type: 'image/jpeg',
      },
    });
  });

  it('will not report success without a storage key', async () => {
    // Accepting here would leave the report that refers to this file carrying an
    // unresolved placeholder.
    const { transport: t } = transport(
      () => response(200, {}),
      response(200, { ok: true }),
    );

    expect((await t.sendUpload(upload('photo-1', 'job-1'))).status).toBe('unavailable');
  });

  it('parks on a refused upload rather than retrying it for ever', async () => {
    const { transport: t } = transport(
      () => response(200, {}),
      response(409, { error: { code: 'content_differs', message: 'A different file is stored here' } }),
    );

    expect(await t.sendUpload(upload('photo-1', 'job-1'))).toEqual({
      status: 'rejected',
      code: 'content_differs',
      message: 'A different file is stored here',
    });
  });

  it('retries an upload the server could not take right now', async () => {
    const { transport: t } = transport(() => response(200, {}), response(503, {}));
    expect((await t.sendUpload(upload('photo-1', 'job-1'))).status).toBe('unavailable');
  });
});
