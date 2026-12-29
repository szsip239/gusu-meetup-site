import { limits } from './limits.mjs';
import { InputError, invalid, reject } from './inputs.mjs';

export function webHeaders(env = {}) {
  const origin = env.GUSU_SITE_ASSET_PREFIX ? new URL(env.GUSU_SITE_ASSET_PREFIX).origin : '';
  return {
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${origin}; media-src 'self' ${origin}; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY',
  };
}
export const apiRoot = '/api/site';
export const socketPath = apiRoot + '/socket';
export const bridgePath = apiRoot + '/bridge';
export const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export async function ticketDigest(raw){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

function changeEvent(method, path, body, result) {
  if (result.status < 200 || result.status >= 300 || method === 'GET') return;
  const guest = result.body.guest;
  if (path === '/claim' || path === '/appearance') {
    if (guest.consents.public.enabled) return 'bot:' + guest.id.slice(-24);
  } else if (path === '/profile') {
    if (body.consents?.public === false) return 'remove:' + guest.id.slice(-24);
    if (guest.consents.public.enabled) return 'guests:' + guest.id.slice(-24);
  } else if (path === '/registration' && result.publicId) {
    return 'remove:' + result.publicId.slice(-24);
  } else if (path === '/direction' && result.publicId) {
    return 'guests:' + result.publicId.slice(-24);
  } else if (result.peerDevice) {
    return path.split('/')[1];
  }
}

export function broadcast(phones, event, device) {
  for (const phone of phones) {
    if (device && phone.device !== device) continue;
    if (phone.readyState === WebSocket.OPEN) {
      try { phone.send(event); } catch { /* Worker 中已断开的连接不影响其他来宾 */ }
    }
  }
}

const cookieNames = { device: 'gusu27_device', session: 'gusu27_session', ticket: 'gusu27_ticket' };
const validToken = /^[a-zA-Z0-9_-]{32}$/;

function deviceToken() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))
    .replaceAll('+', '-').replaceAll('/', '_');
}

function cookies(header) {
  const result = {};
  const pairs = (header ?? '').split(';');
  for (const [purpose, name] of Object.entries(cookieNames)) {
    const pair = pairs.find(text => text.trim().startsWith(name + '='));
    const value = pair?.trim().slice(name.length + 1);
    if (validToken.test(value ?? '')) result[purpose] = value;
  }
  return result;
}

export const socketDevice = header => {const device=cookies(header).device;return device && ticketDigest(device);};

async function readJSON(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') {
    reject(415, 'UNSUPPORTED_MEDIA', '请发送 JSON。');
  }
  if (!request.body) invalid('缺少请求资料。');
  const decoder = new TextDecoder();
  const reader = request.body.getReader();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 64 * 1024) {
      await reader.cancel();
      reject(413, 'INPUT_TOO_LARGE', '提交内容过大。');
    }
    text += decoder.decode(value, { stream: true });
  }
  let value;
  try { value = JSON.parse(text + decoder.decode()); }
  catch { invalid('无法读取 JSON。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('请发送 JSON 对象。');
  return value;
}

export async function handleHttp(request, { handle, queue, getSource, onChange }, origin) {
  const url = new URL(request.url);
  const cookie = cookies(request.headers.get('Cookie'));
  const rawDevice=cookie.device ?? deviceToken();
  const device=await ticketDigest(rawDevice);
  const method = request.method;
  const path = url.pathname.slice(apiRoot.length);
  let result;
  try {
    if (!['GET', 'POST', 'PUT'].includes(method)) reject(405, 'METHOD_NOT_ALLOWED', '此操作不支持这个请求方法。');
    const site = origin ?? url.origin;
    const source = request.headers.get('Origin');
    if ((method!=='GET' || source) && source !== site) reject(403, 'ORIGIN_DENIED', '请从活动官网操作。');
    const body = method === 'GET' ? undefined : await readJSON(request);
    const receipt = path.match(/^\/check-ins\/([0-9a-f-]{36})$/)?.[1];
    const needsSource = method === 'POST' && (
      path === '/login' || path === '/codes' || (path === '/check-ins' && !cookie.ticket));
    const sourceKey = needsSource ? await getSource() : null;
    if (needsSource && !sourceKey) reject(503, 'SOURCE_UNAVAILABLE', '暂时无法验证连接，请联系签到台。');
    if (path === '/check-ins' && method === 'POST') {
      if (!validId.test(body.id ?? '')) invalid('请重新打开签到页。');
      if (!cookie.ticket) reject(401,'SIGN_IN_REQUIRED','请先登录。');
      result = await queue.submit({ id: body.id, device, phone:null, ticket: await ticketDigest(cookie.ticket), source: sourceKey, received: Date.now() });
    } else if (method === 'GET' && receipt && validId.test(receipt)) {
      result = await queue.status(receipt, device);
    } else {
      result = await handle({ method, path, body, device, session: cookie.session, source: sourceKey,
        tag: Number(request.headers.get('If-None-Match')?.match(/^"site-(\d+)"$/)?.[1] ?? -1),
        offset: Math.max(0,Number.parseInt(url.searchParams.get('offset'),10)||0),
        changed: path === '/guests' ? url.searchParams.get('changed') : null });
      const event = changeEvent(method, path, body, result);
      if (event) onChange(event, result.peerDevice);
    }
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    result = { status: error.status, body: { code: error.code, error: error.message } };
  }
  const headers = new Headers({ ...webHeaders(), 'Cache-Control': 'private, no-store' });
  if (path === '/content' && result.revision !== undefined) {
    headers.set('Cache-Control', 'public, no-cache');
    headers.set('ETag', '"site-' + result.revision + '"');
    return result.status === 304 ? new Response(null, { status: 304, headers }) : Response.json(result.body, { headers });
  }
  if (result.status === 429) headers.set('Retry-After', String(limits.minuteMs / 1000));
  const changes = { ...(!cookie.device && { device:rawDevice }), ...result.cookies };
  for (const [purpose, value] of Object.entries(changes)) {
    const secure = (origin ?? url.origin).startsWith('https:') ? '; Secure' : '';
    const age = value ? 180 * 24 * 3600 : 0;
    headers.append('Set-Cookie', `${cookieNames[purpose]}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure}`);
  }
  return Response.json(result.body, { status: result.status, headers });
}
