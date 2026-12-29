// 活动内容集中数据文件：议程、嘉宾、到场须知、主办协办、图库、回看与地图导航
// 后台首次编辑前与内容接口不可用时使用下列定稿。

import { assetUrl, CONFIG } from './config.mjs';

export const EVENT_INFO = {
  title: 'Grok Bot Meetup 苏州站',
  dateLine: '1月9日 周六',
  timeLine: '13:30',
  dateFull: '2027 年 1 月 9 日 周六 13:30 签到开始，14:00 开场，17:30 结束',
  venueName: '苏州狮山智能终端创新中心',
  venueSub: '1 号楼 A 幢',
  venueDetail: '1 号楼 A 幢 1 楼 · 横山路 98 号',
  venueFull: '苏州狮山智能终端创新中心 1 号楼 A 幢 1 楼，横山路 98 号',
  venueQuery: '苏州狮山智能终端创新中心 1 号楼 A 幢 1 楼 横山路 98 号',
  city: '苏州',
  summaryLine: '8 场主题分享 · 2 场闪电分享',
  aboutLines: [
    '2027 年 1 月 9 日 周六 13:30 签到开始，14:00 开场，17:30 结束',
    '8 场主题分享（每位约 15 分钟）',
    '2 场闪电分享（每位约 4 分钟）',
  ],
};

// 首屏轮播素材（单图时不显示页码点，后续增加条目自动启用轮播）
export const HERO_SLIDES = [
  { path: 'assets/img/hero-main.jpg', alt: 'Grok Bot Meetup 苏州站 城市夜景', hasTitle: true },
];

// 议程数据（第 3 项为 1 表示重点分享段）
export const AGENDA = [
  ['13:30', '签到入场'],
  ['14:00', '开场'],
  ['14:07', '主办方致辞'],
  ['14:14', '协办方及场地方致辞'],
  ['14:20', '上半场主题分享（4 位）', 1],
  ['15:20', '全场合影'],
  ['15:30', '茶歇'],
  ['15:55', '下半场主题分享（4 位）', 1],
  ['16:55', '闪电分享（2 位）', 1],
  ['17:05', '总结'],
  ['17:15', '自由交流'],
];

// 嘉宾占位槽位（公布后可在此填入姓名与介绍；未填项显示「待公布」）
export const GUEST_SLOTS = Array.from({ length: 10 }, (_, i) => ({
  role: i < 8 ? '主题' : '闪电',
  name: '',
  shape: [1, 2, 0, 1, 2, 2, 1, 0, 2, 1][i],
}));

// 到场须知数据表（未公布项留空，渲染时自动显示「待公布」）
export const ARRIVAL_GUIDE = [
  { label: '交通', value: '地铁 5 号线落星桥站' },
  { label: '签到台', value: '13:30 起签到入场' },
  { label: '会场平面图', value: '' },
  { label: '洗手间', value: '' },
  { label: 'Wi-Fi', value: '' },
  { label: '停车', value: '' },
  { label: '现场联系人', value: '' },
];

// 影片数据（空数组时不显示影片入口，填入条目后自动恢复双栏）
export const VIDEOS = [];

// 图库数据（thumb 用于卡片/胶片条与缩略图网格，src 用于点开大图）
export const GALLERY = [
  { title: '姑苏水景微缩', path: 'assets/gallery/g01-water.webp', thumb: 'assets/gallery/g01-water-thumb.webp' },
  { title: '水巷相遇建筑', path: 'assets/gallery/g02-alley.webp', thumb: 'assets/gallery/g02-alley-thumb.webp' },
  { title: '夜色拱景', path: 'assets/gallery/g03-arch.webp', thumb: 'assets/gallery/g03-arch-thumb.webp' },
  { title: '园林俯瞰', path: 'assets/media/garden-overview.webp', thumb: 'assets/media/garden-overview-thumb.webp' },
  { title: '花墙园门', path: 'assets/media/garden-gate.webp', thumb: 'assets/media/garden-gate-thumb.webp' },
  { title: '街上十二只', path: 'assets/media/city-06-twelve.webp', thumb: 'assets/media/city-06-twelve-thumb.webp' },
  { title: '抬红塔过街', path: 'assets/media/city-03-pagoda.webp', thumb: 'assets/media/city-03-pagoda-thumb.webp' },
  { title: '姑苏拜堂', path: 'assets/media/city-02-wedding.webp', thumb: 'assets/media/city-02-wedding-thumb.webp' },
  { title: '桥上让路', path: 'assets/media/city-04-bridge.webp', thumb: 'assets/media/city-04-bridge-thumb.webp' },
  { title: '扇料讲价', path: 'assets/media/city-05-bargain.webp', thumb: 'assets/media/city-05-bargain-thumb.webp' },
  { title: '原画山塘桥', path: 'assets/media/scroll-shantang.webp', thumb: 'assets/media/scroll-shantang-thumb.webp' },
];

// 会后回看数据（讲稿与录像须讲者同意后填入）
export const RECAP = {
  slides: [],
  videos: [],
};

// 主办与协办墙（logo 留空时按四角折线框文字占位展示）
export const PARTNERS = [
  { role: '主办', items: [{ name: 'SpaceXSI 社区', logo: '' }] },
  {
    role: '协办',
    items: [
      { name: 'WaytoAGI 苏州 OPC 社区', logo: '' },
      { name: '翌幕智元超级 OPC 社区', logo: '' },
      { name: '星衍社 OPC 社区', logo: '' },
    ],
  },
];

// 按配置生成地图导航列表（无正式腾讯地图 Key 时不显示腾讯地图项）
export function getMaps(config = CONFIG) {
  const vq = encodeURIComponent(EVENT_INFO.venueQuery);
  const vcity = encodeURIComponent(EVENT_INFO.city);
  const list = [
    { name: '高德地图', url: `https://uri.amap.com/search?keyword=${vq}&city=${vcity}&view=map&callnative=0&src=grokbot_suzhou` },
    { name: '百度地图', url: `https://api.map.baidu.com/place/search?query=${vq}&region=${vcity}&output=html&src=webapp.grokbot.suzhou` },
  ];
  if (config.tencentMapKey) {
    const key = encodeURIComponent(config.tencentMapKey);
    list.push({ name: '腾讯地图', url: `https://apis.map.qq.com/uri/v1/search?keyword=${vq}&region=${vcity}&referer=${key}` });
  }
  list.push({ name: 'Google Maps', url: `https://www.google.com/maps/search/?api=1&query=${vq}` });
  return list;
}

// 方向筛选与未公开分类色板
export const FILTER_DIRS = ['全部', '做产品', '写代码', '做设计', '做内容', '其他'];
export const EDIT_DIRS = ['做产品', '写代码', '做设计', '做内容', '其他'];
export const DIR_BG = {
  '写代码': '--tian',
  '做产品': '--teng',
  '做设计': '--tao',
  '做内容': '--fen',
  '其他': '--hui',
};

// R53 之六：五种 Bot 质感中文名称（glaze 在 lotus/ochre 暖色路按官方表显示「粉釉」，确保图文色泽一致）
export const BOT_FINISH_NAMES = {
  clay: '虎丘泥人',
  glaze: '灰豆青釉',
  wood: '木雕',
  silk: '苏绣布偶',
  zisha: '紫砂',
};

export function botFinishLabel(appearance) {
  const finish = appearance?.finish;
  if (!finish) return '';
  if (finish === 'glaze' && (appearance.accent === 'lotus' || appearance.accent === 'ochre')) {
    return '粉釉';
  }
  return BOT_FINISH_NAMES[finish] || finish;
}

export const BOT_HEADWEAR_NAMES = {
  hat: '男款 · 斗笠',
  flower: '女款 · 发花',
};

export const BOT_BODY_NAMES = {
  wave: '水波纹',
  vine: '缠枝纹',
  leaf: '竹叶纹',
  grid: '冰裂格纹',
};

export const BOT_ACC_NAMES = {
  none: '无手持',
  fan: '折扇',
  jade: '玉环',
  sprig: '花枝',
  tea: '茶盏',
  window: '花窗挂件',
};

export const BOT_BUCKLE_NAMES = {
  gold: '金扣',
  stone: '玉扣',
  quatrefoil: '海棠扣',
  blossom: '梅花扣',
};

export const BOT_PENDANT_NAMES = {
  none: '无垂饰',
  ribbon: '丝带',
  pearl: '珠饰',
  tassel: '流苏',
};

// 读取单张素材完整地址
export const gallerySrc = item => assetUrl(item.path);
export const galleryThumb = item => assetUrl(item.thumb);

export function applyPublication(data) {
  const replace = (list, items) => list.splice(0, list.length, ...items);
  replace(HERO_SLIDES, data.hero.map(item => ({ ...item, alt: item.title, hasTitle: true })));
  replace(GALLERY, data.gallery);
  replace(VIDEOS, data.videos);
  replace(AGENDA, data.agenda);
  replace(GUEST_SLOTS, data.speakers);
  ARRIVAL_GUIDE.forEach((row, i) => { row.value = data.guide[i]; });
  PARTNERS.forEach((group, i) => { group.items = data.partners[i]; });
  Object.assign(RECAP, data.recap);
  CONFIG.entries = data.entries;
  CONFIG.publishedEntries = true;
}
