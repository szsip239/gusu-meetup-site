export class InputError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const reject = (status, code, message) => { throw new InputError(status, code, message); };
export const invalid = message => reject(400, 'INVALID_INPUT', message);
export const profileKeys = ['nickname', 'doing', 'offer', 'want', 'website','agents','goal','soul','wechat'];
export const profileLimits = [24, 1000, 1000, 300, 500, 1000, 1000, 300, 64];
export const versions = { public: 'public-2027-01-09-v1' };
export const defaults = ['傻逼', '操你妈', '草泥马', '滚你妈', '死全家', '性爱视频'];

// 按人类可见字形簇（grapheme cluster）计数，确保 24 个表情或增补平面生僻字不被 UTF-16 拆半截断
const graphemeSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
  : null;

export function graphemeLength(value) {
  const text = String(value ?? '');
  if (!text) return 0;
  if (graphemeSegmenter) {
    let count = 0;
    for (const _ of graphemeSegmenter.segment(text)) count++;
    return count;
  }
  return [...text].length;
}
const mainland = /^1[3-9]\d{9}$/;

export function compactPhone(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').replace(/[\s()\p{Dash_Punctuation}]/gu, '').replace(/^00/, '+');
}

export function normalizePhone(value) {
  const phone = compactPhone(value);
  if (mainland.test(phone)) return phone;
  const digits = phone.replace(/^\+/, '');
  if (!/^[1-9]\d{10,12}$/.test(digits)) return null;
  if (digits.startsWith('86')) return mainland.test(digits.slice(2)) ? digits.slice(2) : null;
  return '+' + digits;
}

// 北美号码漏写 + 后可能与大陆号码同形，明确指定国码时不做第二种匹配。
export async function registeredPhone(db, value) {
  const compact = compactPhone(value);
  if (!mainland.test(compact)) return normalizePhone(value);
  const [row] = await db.read(
    'SELECT phone FROM site_guests WHERE phone IN (?, ?) ORDER BY phone = ? DESC LIMIT 1',
    compact, '+' + compact, compact,
  );
  return row?.phone ?? compact;
}

export function phoneNumber(value) {
  const phone = normalizePhone(value);
  if (!phone) invalid('请输入有效的报名手机号。');
  return phone;
}

export function pickProfile(profile,own=false){
  return Object.fromEntries(profileKeys.filter(k=>(own||k!=='wechat') && typeof profile[k]==='string').map(k=>[k,profile[k]]));
}
export function profileValues(input, terms, importing=false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('请填写资料。');
  const profile = {};
  for (const [index, key] of profileKeys.entries()) {
    const value = input[key] ?? '';
    if (typeof value !== 'string') invalid('请用文字填写资料。');
    const text = value.trim();
    if ((!importing || ['nickname','wechat','website'].includes(key)) && graphemeLength(text)>profileLimits[index]) invalid(`已填 ${graphemeLength(text)} 字，请删减至 ${profileLimits[index]} 字以内。`);
    if (key === 'website' && text) {
      let url;
      try { url = new URL(text); }
      catch { invalid('个人网站须为完整的 HTTP 或 HTTPS 网址。'); }
      if (!['http:', 'https:'].includes(url.protocol) || !/^https?:\/\//i.test(text) || url.username || url.password) {
        invalid('个人网站须为完整的 HTTP 或 HTTPS 网址。');
      }
    }
    const normalized = text.normalize('NFKC').toLowerCase();
    if (terms.some(word => normalized.includes(word))) invalid('资料包含不当用语，请修改后再保存。');
    profile[key] = text;
  }
  return profile;
}

export function blockedWords(extra = '') {
  return [...defaults, ...extra.split(/\r?\n/)].map(term => term.normalize('NFKC').trim().toLowerCase()).filter(Boolean);
}
