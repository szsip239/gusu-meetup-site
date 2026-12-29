import { dynamicType, fallbackLimit, immutable } from './media-keys.mjs';

const encoder = new TextEncoder();
const status = (code, headers = {}) => new Response(null, { status: code, headers: { 'Cache-Control': 'no-store', ...headers } });

function authorized(header, secret) {
  if (!secret || secret.length < 32) return false;
  const expected = encoder.encode('Bearer ' + secret);
  const supplied = encoder.encode(header ?? '');
  return expected.length === supplied.length && crypto.subtle.timingSafeEqual(expected, supplied);
}

function bounds(range, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || !(match[1] || match[2])) return null;
  if (!match[1]) return Number(match[2]) > 0 ? [Math.max(0, size - Number(match[2])), size - 1] : null;
  const start = Number(match[1]);
  const end = Math.min(match[2] ? Number(match[2]) : size - 1, size - 1);
  return start <= end ? [start, end] : null;
}

function sliceStream(source, start, end) {
  const reader = source.getReader();
  let offset = 0;
  return new ReadableStream({
    async pull(output) {
      while (offset <= end) {
        const { value, done } = await reader.read();
        if (done) return output.close();
        const previous = offset;
        offset += value.byteLength;
        if (offset <= start) continue;
        output.enqueue(value.subarray(Math.max(0, start - previous), end + 1 - previous));
        if (offset > end) {
          output.close();
          await reader.cancel();
        }
        return;
      }
    },
    cancel: reason => reader.cancel(reason),
  });
}

export async function serveMedia(request, env, key) {
  const type = dynamicType(key);
  const storage = env.SITE_MEDIA_COPY;
  const packaged = env.VIDEO_SIZES?.[key];
  if (!type || (!storage && !packaged)) return status(404);
  if (storage && request.method === 'PUT') {
    if (!authorized(request.headers.get('Authorization'), env.GUSU_SITE_MEDIA_WRITE_SECRET)) return status(401);
    const size = Number(request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size <= 0 || size >= fallbackLimit || !request.body) return status(413);
    if (request.headers.get('Content-Type') !== type) return status(415);
    await storage.put(key, request.body, { metadata: { size } });
    return status(201);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return status(405, { Allow: storage ? 'GET, HEAD, PUT' : 'GET, HEAD' });

  let size = packaged, value;
  if (packaged) {
    if (request.method === 'GET') {
      const asset = await env.ASSETS.fetch(new Request(request.url));
      if (!asset.ok) return asset;
      value = asset.body;
    }
  } else {
    const record = await storage.getWithMetadata(key, { type: 'stream', cacheTtl: 30 });
    if (!record.value) return status(404);
    value = record.value;
    size = record.metadata.size;
  }
  const headers = {
    'Content-Type': type, 'Content-Length': String(size), 'Cache-Control': immutable,
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Accept-Ranges': 'bytes',
  };
  if (request.method === 'HEAD') {
    await value?.cancel();
    return new Response(null, { headers });
  }
  const range = request.headers.get('Range');
  const part = range ? bounds(range, size) : [0, size - 1];
  if (!part) {
    await value.cancel();
    return status(416, { 'Content-Range': 'bytes */' + size });
  }
  const [start, end] = part;
  const length = end - start + 1;
  headers['Content-Length'] = String(length);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = range ? sliceStream(value, start, end) : value;
  const { writable, readable } = new FixedLengthStream(length);
  body.pipeTo(writable).catch(() => {}); // Pipe failures propagate to the response stream.
  return new Response(readable, { headers, status: range ? 206 : 200 });
}
