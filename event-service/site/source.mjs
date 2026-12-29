export function normalizeAddress(value) {
  if (typeof value !== 'string') return null;
  if (/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) {
    return value.split('.').every(part => Number(part) <= 255) ? value : null;
  }
  if (!value.includes(':') || !/^[a-f0-9:.]+$/i.test(value)) return null;
  let canonical;
  try { canonical = new URL('http://[' + value + ']').hostname.slice(1, -1); }
  catch { return null; }
  if (canonical.startsWith('::ffff:')) {
    return canonical.slice(7).split(':').flatMap(part => {
      const word = parseInt(part, 16);
      return [word >> 8, word & 255];
    }).join('.');
  }
  return canonical;
}

export function networkAddress(address) {
  const ip = normalizeAddress(address);
  if (!ip?.includes(':')) return ip;
  const [start, end] = ip.split('::');
  const left = start ? start.split(':') : [];
  const right = end ? end.split(':') : [];
  const groups = end === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 4).join(':') + '::/64';
}

export const nginxSourceHeader = 'x-gusu-client-ip';
export function backupAddress(peer, trustedProxy, header) {
  const address = normalizeAddress(peer);
  return trustedProxy ? (address === trustedProxy ? normalizeAddress(header) : null) : address;
}

export function sourceKey(secret) {
  if (!secret || secret.length < 32) throw new Error('GUSU_SITE_RATE_SECRET 须至少 32 字符。');
  const encode = new TextEncoder();
  const key = crypto.subtle.importKey('raw', encode.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async address => {
    const network = networkAddress(address);
    if (!network) return null;
    const signature = await crypto.subtle.sign('HMAC', await key, encode.encode(network));
    return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
  };
}
