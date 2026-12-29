export const managedUpload = key => /^uploads\/a-[a-f0-9-]+(?:-thumb)?\.(webp|mp4)$/.test(key);
export const fallbackLimit = 25_000_000;
export const immutable = 'public, max-age=31536000, immutable';

export function dynamicType(key) {
  if (/^portraits\/r\d+-[a-f0-9]{64}\/(avatar|full)\.webp$/.test(key)) return 'image/webp';
  if (/^uploads\/[a-f0-9-]+(?:-thumb)?\.webp$/.test(key)) return 'image/webp';
  if (/^uploads\/[a-f0-9-]+\.mp4$/.test(key)) return 'video/mp4';
  return null;
}
