import type { FileSender, HttpResponse } from '@cafm/sync';

/**
 * Uploading a file from React Native.
 *
 * The file is passed to `FormData` as a `{ uri, name, type }` descriptor, not as bytes.
 * React Native streams it from disk itself, which is the whole point: reading a
 * 12-megapixel photo into JavaScript to post it would spike memory on exactly the cheap
 * handsets most likely to be in a contractor's fleet, and would do it four times a job.
 */
export const reactNativeFileSender: FileSender = {
  async send({ url, headers, fields, file }): Promise<HttpResponse> {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);

    // React Native's FormData accepts this descriptor; the web's type definitions do
    // not describe it, which is why the cast is here and not something to tidy away.
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);

    // No content-type header: it has to carry the multipart boundary, and fetch only
    // sets that correctly when we leave it alone.
    return fetch(url, { method: 'POST', headers, body: form });
  },
};
