import { invalid } from './inputs.mjs';

// 活动时间窗口（苏州时间 UTC+8，2027-01-09 14:00–17:30）
export const EVENT_START_ISO = '2027-01-09T14:00:00+08:00';
export const EVENT_END_ISO = '2027-01-09T17:30:00+08:00';
export const EVENT_START = Date.parse(EVENT_START_ISO);
export const EVENT_END = Date.parse(EVENT_END_ISO);

// 方向枚举（用于资料填写与名帖筛选）
export const DIRECTIONS = ['做产品', '写代码', '做设计', '做内容', '其他'];
// 未公开页人数汇总展示顺序（与定稿顺序一致）
export const SUMMARY_ORDER = ['写代码', '做产品', '做设计', '做内容', '其他'];

const PLACEHOLDER_TENCENT_KEY = 'grokbot_suzhou';

// 根据服务端配置获取当前时间戳（仅支持服务端环境变量覆盖，不接受网址参数）
export function serverNow(env = process.env) {
  const override = env?.GUSU_SITE_NOW;
  if (override) {
    const parsed = Date.parse(override);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

// 按服务端时间判定活动阶段：活动前 / 当天 / 结束后
export function detectPhase(nowMs) {
  if (nowMs < EVENT_START) return 'before';
  if (nowMs <= EVENT_END) return 'day';
  return 'after';
}

// 校验并规范化方向值（允许空字符串表示由「在做什么」自动归类）
export function normalizeDirection(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') invalid('请选择有效的方向。');
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!DIRECTIONS.includes(trimmed)) invalid('请选择有效的方向。');
  return trimmed;
}

// 根据显式方向或「在做什么」自由文本归入五个方向之一
export function inferDirection(doing = '', explicit = '') {
  if (DIRECTIONS.includes(explicit)) return explicit;
  const text = String(doing ?? '').trim();
  if (!text) return '其他';
  if (DIRECTIONS.includes(text)) return text;
  const lower = text.toLowerCase();
  if (/产品|pm\b|需求|增长|运营|策划产品/.test(lower)) return '做产品';
  if (/代码|开发|工程|程序|前端|后端|全栈|算法|架构|运维|技术|ai|agent|模型|软件|硬件|嵌入式/.test(lower)) return '写代码';
  if (/设计|ui\b|ux\b|视觉|交互|美术|插画|动效|建模|3d|工业设计|品牌/.test(lower)) return '做设计';
  if (/内容|短片|视频|写作|媒体|自媒体|播客|剪辑|策划|编辑|创作|文案|导演|摄影/.test(lower)) return '做内容';
  return '其他';
}

// 读取服务端公开前端配置（素材前缀、外部入口地址、腾讯地图正式 Key）
export function publicConfig(env = process.env) {
  const rawTencentKey = String(env?.GUSU_SITE_TENCENT_MAP_KEY ?? '').trim();
  const tencentMapKey = rawTencentKey && rawTencentKey !== PLACEHOLDER_TENCENT_KEY ? rawTencentKey : '';
  return {
    smsSign: env.SMS_SIGN_NAME || '',
    assetPrefix: String(env?.GUSU_SITE_ASSET_PREFIX ?? '').trim(),
    entries: {
      city: String(env?.GUSU_SITE_ENTRY_CITY ?? '').trim(),
      game: String(env?.GUSU_SITE_ENTRY_GAME ?? '').trim(),
      photo: String(env?.GUSU_SITE_ENTRY_PHOTO ?? '').trim(),
      sharePhoto: String(env?.GUSU_SITE_ENTRY_SHARE_PHOTO ?? '').trim(),
    },
    tencentMapKey,
  };
}

// 创建服务端元信息与非隐私公开汇总处理器
export function createMeta(db, env = process.env) {
  async function summary() {
    const nowMs = serverNow(env);
    const rows = await db.read(`SELECT g.profile->>'doing' AS doing, d.direction
      FROM site_guests g
      JOIN site_public p ON p.guest = g.id
      LEFT JOIN site_guest_directions d ON d.guest = g.id`);
    const counts = Object.fromEntries(SUMMARY_ORDER.map(name => [name, 0]));
    for (const row of rows) {
      const dir = inferDirection(row.doing, row.direction ?? '');
      counts[dir] = (counts[dir] ?? 0) + 1;
    }
    return {
      status: 200,
      body: {
        serverTime: new Date(nowMs).toISOString(),
        phase: detectPhase(nowMs),
        eventWindow: { start: EVENT_START_ISO, end: EVENT_END_ISO },
        publicCount: rows.length,
        directions: SUMMARY_ORDER.map(direction => ({ direction, count: counts[direction] })),
        config: publicConfig(env),
      },
    };
  }
  return { summary };
}
