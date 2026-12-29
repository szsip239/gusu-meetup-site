import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createReadStream } from 'node:fs';

const publicRoot = resolve(fileURLToPath(new URL('./public', import.meta.url)));

// 静态文件 MIME 映射表
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

// 将请求路径解析为安全的本地静态文件路径（防止目录穿越与隐藏文件访问）
export function resolveStaticPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const normalized = decoded === '/' ? '/index.html' : decoded.endsWith('/') ? decoded + 'index.html' : decoded;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some(part => part === '.' || part === '..' || part.startsWith('.'))) return null;
  const fullPath = resolve(publicRoot, ...segments);
  if (fullPath !== publicRoot && !fullPath.startsWith(publicRoot + sep)) return null;
  return fullPath;
}

// Bot 外观图路径校验（仅允许缓存键目录下的 avatar.webp 与 full.webp）
const PORTRAIT_PATH = /^\/portraits\/(r\d+-[a-f0-9]{64})\/(avatar|full)\.webp$/;

// 将 /portraits/<key>/(avatar|full).webp 安全解析到缓存目录内
export function resolvePortraitPath(pathname, portraitCacheDir) {
  if (!portraitCacheDir) return null;
  const match = PORTRAIT_PATH.exec(pathname);
  if (!match) return null;
  const root = resolve(portraitCacheDir, 'portraits');
  const fullPath = resolve(root, match[1], `${match[2]}.webp`);
  if (!fullPath.startsWith(root + sep)) return null;
  return fullPath;
}

// 为 Mac 网关和本机预览提供同源静态资源与已就绪 Bot 外观图服务
export async function serveStatic(pathname, method, outgoing, { portraitCacheDir, mediaDir, range, privateMedia = false } = {}) {
  if (method !== 'GET' && method !== 'HEAD') {
    outgoing.writeHead(405, { 'X-Content-Type-Options': 'nosniff' }).end();
    return;
  }
  const portraitPath = resolvePortraitPath(pathname, portraitCacheDir);
  const media = mediaDir && /^\/uploads\/[a-f0-9-]+(-thumb)?\.(webp|mp4)$/.test(pathname) ? resolve(mediaDir, '.' + pathname) : null;
  const filePath = media ?? portraitPath ?? resolveStaticPath(pathname);
  if (!filePath) {
    outgoing.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }).end();
    return;
  }
  let info;
  try {
    info = await stat(filePath);
    if (!info.isFile()) {
      outgoing.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }).end();
      return;
    }
  } catch {
    outgoing.writeHead(404, { 'X-Content-Type-Options': 'nosniff' }).end();
    return;
  }
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME[ext] ?? 'application/octet-stream';
  const isAsset = pathname.startsWith('/assets/') || pathname.startsWith('/fonts/');
  const cacheControl = privateMedia || pathname.startsWith('/uploads/a-') ? 'private, no-store' : media || portraitPath
    ? 'public, max-age=31536000, immutable'
    : (isAsset ? 'public, max-age=3600' : 'no-cache');
  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(info.size),
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext === '.mp4') headers['Accept-Ranges'] = 'bytes';
  if (method === 'HEAD') {
    outgoing.writeHead(200, headers).end();
    return;
  }
  if (ext === '.mp4') {
    const part = range?.match(/^bytes=(\d+)-(\d*)$/);
    if (part) {
      const start = Number(part[1]);
      const end = Math.min(Number(part[2] || info.size - 1), info.size - 1);
      if (start > end) return outgoing.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end();
      outgoing.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${info.size}` });
      stream({ start, end });
      return;
    }
  }
  outgoing.writeHead(200, headers);
  stream();
  function stream(options) {
    const file = createReadStream(filePath, options);
    outgoing.once('close', () => file.destroy());
    file.on('error', () => outgoing.destroy()).pipe(outgoing);
  }
}
