// 视觉图元渲染模块：彩色马赛克日期、点阵招牌大字、像素步径图标、底栏图标与图片延迟加载

import { glyphs } from './font-coverage.mjs';
import { assetUrl, safeEntryUrl } from './config.mjs';

export function titleClass(text, face = 'b') {
  return [...String(text)].every(c => glyphs[face].includes(c)) ? face : 'title-fallback';
}

export const BOT_C = ['#a9ded5', '#f3c3b8', '#f4e6cf', '#8fc9bd', '#e98f77', '#fff'];
export const KEY_C = BOT_C.slice(0, 5);

// 资料各栏位按人类可见字形簇计算的上限（与后端 inputs.mjs 保持完全一致）
export const PROFILE_LIMITS = {
  nickname: 24, agents:1000,goal:1000,soul:300,wechat:64,
  doing: 1000,
  offer: 1000,
  want: 300,
  website: 500,
};

const graphemeSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
  : null;

// 按人看到的字形簇（grapheme cluster）计算长度，24 个表情或增补平面汉字计为 24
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

// 按可见字形簇安全截断文本，不把表情或生僻字劈成乱码代理对
export function sliceGraphemes(value, max) {
  const text = String(value ?? '');
  if (!text || max <= 0) return '';
  if (graphemeSegmenter) {
    let out = '';
    let count = 0;
    for (const part of graphemeSegmenter.segment(text)) {
      if (count >= max) break;
      out += part.segment;
      count++;
    }
    return out;
  }
  return [...text].slice(0, max).join('');
}

// 判断昵称是否较长，用于在窄屏列表切换紧凑排版防溢出
export const isLongName = name => graphemeLength(String(name ?? '').trim()) > 8;

export function nameSizeClass(name) {
  const len = graphemeLength(String(name ?? '').trim());
  if (len > 10) return ' is-long';
  if (len > 5) return ' is-med';
  return '';
}

// HTML 文本安全转义（所有来宾公开文字一律经此转义后作为纯文本渲染）
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// 透明 1×1 占位图，配合 IntersectionObserver 实现首屏外图片零预载
export const BLANK_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

// 延迟加载图片 HTML 生成器（首屏外图片使用 data-src，进入可视区前才拉取）
export function lazyImg(relPath, alt = '', cls = '', style = '') {
  const attrs = [
    cls ? `class="${cls}"` : '',
    style ? `style="${style}"` : '',
    `src="${BLANK_IMG}"`,
    `data-src="${esc(assetUrl(relPath))}"`,
    `alt="${esc(alt)}"`,
    'loading="lazy"',
    'decoding="async"',
  ].filter(Boolean).join(' ');
  return `<img ${attrs}>`;
}

// 13 行彩色马赛克日期字形
const D13 = {
  '1': ['..##..', '####..', '####..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '..##..', '######', '######'],
  '9': ['.######.', '########', '##....##', '##....##', '##....##', '########', '.#######', '......##', '......##', '.....###', '##..###.', '######..', '.####...'],
  '3': ['.######.', '########', '##....##', '......##', '......##', '...####.', '...####.', '......##', '......##', '......##', '##....##', '########', '.######.'],
  '4': ['....###.', '...####.', '..#####.', '.##..##.', '##...##.', '##...##.', '##...##.', '########', '########', '.....##.', '.....##.', '.....##.', '.....##.'],
  '0': ['.######.', '########', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '########', '.######.'],
  ':': ['..', '..', '..', '##', '##', '..', '..', '..', '##', '##', '..', '..', '..'],
  '月': ['..#######', '..#######', '..##...##', '..##...##', '..#######', '..##...##', '..##...##', '..#######', '..##...##', '.##....##', '.##....##', '##..#####', '##...###.'],
  '日': ['########', '########', '##....##', '##....##', '##....##', '########', '########', '##....##', '##....##', '##....##', '##....##', '########', '########'],
  '周': ['.##########', '.##..##..##', '.##.####.##', '.##..##..##', '.##########', '.##......##', '.##.####.##', '.##.#..#.##', '.##.#..#.##', '.##.####.##', '.##......##', '##....#####', '##.....###.'],
  '六': ['....###....', '....###....', '...........', '###########', '###########', '...........', '..##...##..', '..##...##..', '.##.....##.', '.##.....##.', '##.......##', '##.......##', '##.......##'],
};

// 生成彩色马赛克日期 SVG
export function mosaic(str, keySet) {
  let x = 0;
  let rects = '';
  for (const ch of str) {
    if (ch === ' ') { x += 4; continue; }
    const rows = D13[ch];
    const w = rows[0].length;
    const isKey = keySet.has(ch);
    rows.forEach((r, y) => {
      for (let i = 0; i < w; i++) {
        if (r[i] !== '#') continue;
        const fill = isKey ? KEY_C[(x * 5 + y * 3 + i * 7) % KEY_C.length] : '#dde6ed';
        rects += `<rect x="${x + i + 0.08}" y="${y + 0.08}" width=".84" height=".84" rx=".16" fill="${fill}"/>`;
      }
    });
    x += w + 2;
  }
  x -= 2;
  return `<svg class="ms" aria-hidden="true" viewBox="0 0 ${x} 13">${rects}</svg>`;
}

// 24 格点阵招牌大字位图（与定稿 1:1 一致）
const Z = {
  '签': [22, 0, 196992, 522751, 523263, 837392, 803352, 1590792, 3840, 14784, 24800, 114744, 1015791, 1867747, 0, 1032, 66584, 99864, 49688, 49968, 48, 96, 1048575, 1048575, 0],
  '看': [22, 0, 1020, 524284, 522240, 6144, 1048574, 1048574, 12288, 4194303, 4194303, 49152, 131068, 262140, 442380, 851964, 3735548, 3194892, 65532, 65532, 49164, 49164, 65532, 65532, 49164],
  '学': [22, 6156, 400412, 461848, 233008, 98416, 4194303, 4194303, 3145731, 3145731, 3407859, 262128, 224, 896, 3584, 3072, 4194303, 4194303, 3072, 3072, 3072, 3072, 64512, 30720, 0],
  '听': [22, 0, 28, 252, 2082800, 2084352, 1625088, 1625088, 1625088, 1625600, 1626111, 1626111, 1625112, 1625112, 1625112, 1625112, 2083864, 2083864, 1575960, 1579032, 6168, 14360, 12312, 12312, 0],
  '遇': [22, 16380, 1585548, 1847692, 471436, 212988, 12684, 12684, 16380, 4063616, 4063616, 425982, 425982, 418182, 418214, 421878, 421846, 417798, 417798, 1007644, 1949696, 3702783, 1056766, 0, 0],
  '到': [20, 0, 3, 1048323, 1048419, 98403, 202851, 199779, 396899, 1048163, 508771, 99, 24675, 24675, 1048163, 1048163, 24675, 24675, 24579, 25347, 65283, 1046531, 983071, 30, 0],
  '议': [22, 0, 768, 787204, 405894, 471436, 135372, 6156, 6156, 4069400, 4066328, 396312, 396336, 394800, 394864, 394080, 394176, 393664, 410048, 508896, 493424, 465980, 948255, 290823, 0],
  '程': [22, 0, 118782, 4165630, 4131846, 199686, 199686, 199686, 199686, 4190206, 4190206, 458752, 499710, 1040382, 1007808, 1794240, 1769664, 3346430, 3346430, 196800, 196800, 196800, 212991, 212991, 0],
  '游': [22, 0, 1585248, 1980512, 397408, 130815, 131071, 25024, 24960, 3694846, 1859710, 818702, 32284, 26136, 26136, 288511, 411391, 837144, 837144, 837144, 1672728, 1674264, 3882008, 80120, 112],
  '戏': [22, 0, 816, 792, 4186892, 4186884, 25344, 25502, 1069055, 1626048, 835968, 835972, 491916, 229772, 229784, 229784, 508144, 442592, 942304, 1860067, 1573859, 3671923, 1052222, 30, 4],
  '广': [21, 0, 1792, 768, 768, 524287, 524287, 458752, 458752, 458752, 458752, 458752, 458752, 393216, 393216, 393216, 393216, 393216, 393216, 393216, 917504, 786432, 1835008, 1572864, 0],
  '场': [22, 0, 393216, 409592, 409592, 393312, 393664, 394112, 4165120, 4177919, 401406, 394038, 394022, 394854, 394854, 396358, 432326, 520326, 1016198, 3932934, 3147270, 3596, 7292, 4216, 0],
  '打': [22, 0, 196608, 196608, 204799, 204799, 4186160, 4186160, 196656, 196656, 196656, 196656, 254000, 516144, 4161584, 4128816, 196656, 196656, 196656, 196656, 196656, 196656, 1968112, 1967072, 0],
  '卡': [22, 0, 6144, 6144, 6144, 8184, 8184, 6144, 6144, 6144, 6144, 4194303, 4194303, 7168, 7168, 7168, 8064, 7664, 7292, 7196, 7168, 7168, 7168, 7168, 0],
  '拍': [21, 0, 196704, 196704, 196704, 196800, 2093055, 2093055, 199683, 199683, 199683, 199683, 224259, 258047, 2068479, 2034691, 199683, 199683, 199683, 199683, 199683, 200703, 987135, 920579, 0],
  '照': [22, 0, 2088958, 2088958, 1622406, 1622406, 1622790, 1623814, 2084412, 2087992, 1622016, 1626108, 1626108, 1625092, 1625092, 2083844, 2084860, 1576956, 0, 402204, 811404, 811398, 1581446, 3678595, 0],
  '分': [22, 0, 49344, 49344, 49376, 98400, 229424, 196664, 458780, 917518, 1835023, 4194294, 262128, 12336, 12336, 12336, 24624, 24624, 57392, 114736, 229424, 491632, 1968096, 1836992, 0],
  '享': [22, 2048, 3072, 2097150, 2097150, 0, 0, 262136, 196664, 196664, 196664, 262136, 0, 524272, 524280, 480, 3968, 3072, 4194303, 4194303, 3072, 3072, 3072, 64512, 61440],
  '朋': [21, 0, 522751, 522751, 399747, 399747, 399747, 522751, 522751, 399747, 399747, 399747, 399747, 522751, 522751, 268675, 268675, 792963, 792835, 793347, 793347, 1637919, 1603102, 0, 0],
  '友': [21, 0, 12288, 12288, 12288, 12288, 1048575, 1048575, 24576, 24576, 24576, 32764, 65532, 61464, 63512, 120880, 101488, 233184, 198592, 459712, 919520, 1973880, 849983, 57351, 0],
  '圈': [20, 1048575, 1048575, 786435, 804387, 812131, 787523, 851955, 789507, 792579, 917499, 815331, 811107, 851891, 897179, 799107, 799491, 798755, 798755, 794563, 786435, 1048575, 1048575, 524289, 0],
  '三': [20, 0, 0, 524286, 524286, 0, 0, 0, 0, 0, 0, 131064, 131064, 0, 0, 0, 0, 0, 0, 0, 1048575, 1048575, 0, 0],
  '件': [22, 0, 98432, 104576, 202880, 202880, 399808, 409598, 933886, 1990784, 1990784, 4087936, 3539072, 393664, 425983, 425983, 393344, 393344, 393344, 393344, 393344, 393344, 393344, 393344, 0],
  '齐': [21, 0, 3072, 3584, 2097150, 2097150, 98528, 49344, 29568, 16128, 7936, 65504, 2089215, 2031646, 98400, 98400, 98400, 98400, 98400, 98400, 229472, 196704, 983136, 393312, 0],
  '了': [19, 0, 524286, 524287, 14, 28, 56, 240, 448, 896, 768, 768, 768, 768, 768, 768, 768, 768, 768, 768, 768, 32512, 15872, 0, 0],
};

// 生成点阵招牌大字 SVG + 读屏文本
export function dot(t, p) {
  return t.split('/').map(line => {
    let x = 0;
    let d = '', accent = '';
    for (const c of line) {
      const [w, ...rows] = Z[c];
      rows.forEach((r, y) => {
        for (let i = 0; i < w; i++) {
          if (!((r >> (w - 1 - i)) & 1)) continue;
          const point = `M${x + i + 0.5} ${y + 0.5}h.01`;
          if (c === '学' && y < 5) accent += point;
          else d += point;
        }
      });
      x += w + 2.5;
    }
    x -= 2.5;
    const h = Z[line[0]].length - 1;
    return `<svg class="dz" aria-hidden="true" width="${x * p}" height="${h * p}" viewBox="0 0 ${x} ${h}"><path d="${d}"/>${accent ? `<path class="learn-accent" d="${accent}"/>` : ''}</svg>`;
  }).join('') + `<span class="vh">${t.replace('/', '')}</span>`;
}

// 剪影小 Bot SVG
export const sil = i => `<svg class="sil" aria-hidden="true"><use href="#e${[0, 1, 2, 1, 0, 2, 2, 1, 0][i * 5 % 9]}"/></svg>`;

// 定稿 Bot 小图路径配置（支持资产前缀）
export function botImg(k, cls = '') {
  const map = {
    me: ['assets/img/bot/xiaoman-2x.webp', 'assets/img/bot/xiaoman-3x.webp'],
    sil: ['assets/img/bot/xiaoman-sil-2x.webp', 'assets/img/bot/xiaoman-sil-3x.webp'],
    pair: ['assets/img/bot/fenhua-2x.webp', 'assets/img/bot/fenhua-3x.webp'],
  };
  const [x2, x3] = map[k];
  return `<img${cls ? ` class="${cls}"` : ''} src="${assetUrl(x2)}" srcset="${assetUrl(x2)} 2x, ${assetUrl(x3)} 3x" alt="" decoding="async">`;
}

export const eggs = (n, c = '') => Array.from({ length: n }, (_, i) => `<span class="egg ${c}">${botImg(i % 2 ? 'pair' : 'me')}</span>`).join('');
export const CHK_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.8 4.8L19 7.5"/></svg>';
export const LD = '<span class="ld" aria-hidden="true"><i></i><i></i><i></i></span>';

// 集中 Bot 取图入口：服务端返回真实外观图地址时优先使用，否则回退到定稿静态图
const HAT_PORTRAITS = ['assets/img/bot-xiaoman.webp', 'assets/img/bot-ahe.webp'];
const FLOWER_PORTRAITS = ['assets/img/bot-fenhua.webp', 'assets/img/bot-qingtuan.webp', 'assets/img/bot-yunzhou.webp'];

// 判断服务端是否已为该 Bot 提供按真实外观生成的图片地址
export function hasServerBotImage(bot) {
  const raw = bot?.imageUrl || bot?.fullImageUrl || bot?.portraitUrl || bot?.appearance?.imageUrl || '';
  return Boolean(safeEntryUrl(raw));
}

// 统一解析任意 Bot 的展示图地址（所有页面与浮层共用；variant 支持 'avatar' 头像与 'full' 全身图）
export function resolveBotImage(bot, fallbackKey = '', variant = 'avatar') {
  const raw = variant === 'full'
    ? (bot?.fullImageUrl || bot?.imageUrl || bot?.portraitUrl || bot?.appearance?.imageUrl || '')
    : (bot?.imageUrl || bot?.fullImageUrl || bot?.portraitUrl || bot?.appearance?.imageUrl || '');
  const serverImg = safeEntryUrl(raw);
  if (serverImg) {
    return /^https?:\/\//i.test(serverImg) ? serverImg : assetUrl(serverImg);
  }
  const style = bot?.appearance?.headwear;
  const seedStr = String(bot?.botId || fallbackKey || '0');
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  if (style === 'flower') return assetUrl(FLOWER_PORTRAITS[hash % FLOWER_PORTRAITS.length]);
  if (style === 'hat') return assetUrl(HAT_PORTRAITS[hash % HAT_PORTRAITS.length]);
  const all = [...HAT_PORTRAITS, ...FLOWER_PORTRAITS];
  return assetUrl(all[hash % all.length]);
}

// 兼容旧导入名
export const botPortrait = resolveBotImage;

// 像素点阵画渲染器
function px(rows, pal, cls = '') {
  const h = rows.length;
  const w = rows[0].length;
  let out = '';
  for (let y = 0; y < h; y++) {
    const r = rows[y];
    for (let x = 0; x < w; x++) {
      const c = r[x];
      if (c === '.') continue;
      const fill = typeof pal === 'function' ? pal(c, x, y) : pal[c];
      if (fill) out += `<rect x="${x + 0.06}" y="${y + 0.06}" width=".88" height=".88" rx=".16" fill="${fill}"/>`;
    }
  }
  return `<svg${cls ? ` class="${cls}"` : ''} aria-hidden="true" viewBox="0 0 ${w} ${h}">${out}</svg>`;
}

const G_CHK = [
  '.........',
  '.......##',
  '......###',
  '.....###.',
  '.##.###..',
  '.#####...',
  '..###....',
  '...#.....',
  '.........',
];
export const pxChk = (col = '#fff') => px(G_CHK, { '#': col });

const G_NUM = {
  1: ['..##...', '.###...', '..##...', '..##...', '..##...', '..##...', '..##...', '.#####.', '.#####.'],
  2: ['.#####.', '#######', '##...##', '....##.', '..###..', '.###...', '##.....', '#######', '#######'],
  3: ['.#####.', '#######', '.....##', '..####.', '..####.', '.....##', '##...##', '#######', '.#####.'],
};
export const pxNum = (n, mode) => px(G_NUM[n], (_, x, y) => {
  if (mode === 'mosaic') return KEY_C[(n * 7 + x * 5 + y * 3) % KEY_C.length];
  if (mode === 'card') return (x + y) % 3 === 0 ? '#f4e6cf' : '#ffffff';
  return '#b6c7d4';
});

const G_HOME = [
  '....yyyy....',
  '..yyyyyyyy..',
  'yyyyyyyyyyyy',
  '.wwwwwwwwww.',
  '.ww..gg..ww.',
  '.ww.gggg.ww.',
  '.ww.g..g.ww.',
  '.ww.g..g.ww.',
  '.ww.g..g.ww.',
  'wwwwwwwwwwww',
  '.tt.tttt.tt.',
];

export const icHome = on => px(G_HOME, on
  ? { y: '#e9b440', w: '#f6f7f4', g: '#f4e6cf', t: '#93ccc3' }
  : { y: '#9eb0be', w: '#9eb0be', g: '#627789', t: '#627789' });
export const icFriends = on => `<span class="ic-pair${on ? ' is-on' : ''}">${botImg('me')}${botImg('pair')}</span>`;
// 底栏「我的」图标：已登录且已生成真图时用本人 Bot 头像，未登录用剪影
export function icMe(on, guestOrLogin) {
  const isLogin = Boolean(guestOrLogin);
  if (!isLogin) {
    return `<span class="ic-one is-sil${on ? ' is-on' : ''}">${botImg('sil')}</span>`;
  }
  const bot = typeof guestOrLogin === 'object' ? guestOrLogin?.bot : null;
  if (hasServerBotImage(bot)) {
    const src = resolveBotImage(bot, guestOrLogin?.id, 'avatar');
    return `<span class="ic-one is-real${on ? ' is-on' : ''}"><img src="${esc(src)}" alt="" decoding="async"></span>`;
  }
  return `<span class="ic-one${on ? ' is-on' : ''}">${botImg('me')}</span>`;
}

export const mtagHtml = (txt, hi = false) => `<span class="mtag${hi ? ' is-hi' : ''}"><span class="mpx" aria-hidden="true"><i style="background:#a9ded5"></i><i style="background:#e9b440"></i><i style="background:#f3c3b8"></i><i style="background:#f4e6cf"></i></span>${txt}</span>`;

// 首屏多图模式备用「苏州」点阵画布
const G = [`....#.....#.....
################
....#.....#.....
................
.....#..........
.############...
.....#......#...
.....#......#...
.#...#......#.#.
.#..#.......#..#
#...#.......#..#
...#........#...
..#.....#..#....
.#.......##.....`, `....#....#....#
....#....#....#
....#....#....#
....#....#....#
.#..#.#..#.#..#
.#..#.#..#.#..#
#...#..#.#..#.#
#...#..#.#..#.#
....#....#....#
...#.....#....#
...#.....#....#
..#......#....#
.#.......#....#
#........#....#`];

let flown = false;
export function paintSuzhouDots() {
  const cv = document.querySelector('#dots');
  if (!cv) return;
  const x = cv.getContext('2d');
  const pts = [];
  G.forEach((g, k) => g.split('\n').forEach((r, j) => [...r].forEach((c, i) => {
    if (c === '#') {
      const s = pts.length;
      pts.push({ x: (i + k * 18.4) * 8.9 + 8, y: j * 9.7 + 7, c: BOT_C[s * 7 % 6], a: s * 2.4, r: 70 + s * 37 % 130 });
    }
  })));
  const paint = t => {
    x.setTransform(3, 0, 0, 3, 0, 0);
    x.clearRect(0, 0, 300, 140);
    for (const p of pts) {
      const k = 1 - Math.pow(1 - t, 3);
      const d = (1 - k) * p.r;
      const X = p.x + Math.cos(p.a) * d;
      const Y = p.y + Math.sin(p.a) * d;
      x.globalAlpha = k;
      x.fillStyle = p.c;
      x.beginPath();
      x.ellipse(X, Y, 3.9, 4.6, 0, 0, 7);
      x.fill();
      x.fillStyle = '#15191c';
      x.fillRect(X - 1.6, Y - 1.6, 1, 2);
      x.fillRect(X + 0.8, Y - 1.6, 1, 2);
      x.fillStyle = '#0005';
      x.fillRect(X - 3.6, Y + 1.4, 7.2, 0.9);
    }
    x.globalAlpha = 1;
  };
  if (flown || matchMedia('(prefers-reduced-motion:reduce)').matches) return paint(1);
  flown = true;
  let t0;
  requestAnimationFrame(function frame(t) {
    t0 ??= t;
    const k = Math.min(1, (t - t0) / 900);
    if (!cv.isConnected) return;
    paint(k);
    if (k < 1) requestAnimationFrame(frame);
  });
}

export function longText(value) {
  const text=String(value||'未填写');
  if(graphemeLength(text)<=80) return esc(text);
  return `<details class="fold"><summary><span>${esc(sliceGraphemes(text,80))}…</span></summary><p>${esc(text)}</p></details>`;
}
