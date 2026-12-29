// 官网前端集中运行配置（本机默认同源；正式部署由服务端配置或静态覆盖为腾讯云 COS 与外部入口）

const PLACEHOLDER_TENCENT_KEY = 'grokbot_suzhou';

const injected = typeof window !== 'undefined' && window.__GUSU_SITE_CONFIG__ ? window.__GUSU_SITE_CONFIG__ : {};

// 可变运行配置对象（初始化后可由 /api/site/summary 返回的服务端公开配置更新）
export const CONFIG = {
  // 静态图片与素材前缀：空字符串为同源，正式可填如 "https://assets.example.org/site/"
  assetPrefix: String(injected.assetPrefix ?? '').trim(),
  // 四个联动入口地址：留空时按定稿样子展示，点击后提示「即将开放」
  entries: {
    city: String(injected.entries?.city ?? '').trim(),
    game: String(injected.entries?.game ?? '').trim(),
    photo: String(injected.entries?.photo ?? '').trim(),
    sharePhoto: String(injected.entries?.sharePhoto ?? '').trim(),
  },
  // 腾讯地图正式浏览器端 Key（占位值不会生效，未配置时隐藏腾讯地图项）
  tencentMapKey: sanitizeTencentKey(injected.tencentMapKey),
};

// 过滤占位值，避免未申请正式 Key 时展示失效的腾讯地图链接
export function sanitizeTencentKey(raw) {
  const value = String(raw ?? '').trim();
  if (!value || value === PLACEHOLDER_TENCENT_KEY) return '';
  return value;
}

// 合并服务端 /api/site/summary 返回的公开配置
export function applyServerConfig(serverConfig) {
  if (!serverConfig || typeof serverConfig !== 'object') return;
  CONFIG.smsSign = serverConfig.smsSign || '';
  if (typeof serverConfig.assetPrefix === 'string' && serverConfig.assetPrefix.trim()) {
    CONFIG.assetPrefix = serverConfig.assetPrefix.trim();
  }
  if (!CONFIG.publishedEntries && serverConfig.entries && typeof serverConfig.entries === 'object') {
    for (const key of ['city', 'game', 'photo', 'sharePhoto']) {
      if (typeof serverConfig.entries[key] === 'string' && serverConfig.entries[key].trim()) {
        CONFIG.entries[key] = serverConfig.entries[key].trim();
      }
    }
  }
  if (typeof serverConfig.tencentMapKey === 'string') {
    CONFIG.tencentMapKey = sanitizeTencentKey(serverConfig.tencentMapKey);
  }
}

// 将相对素材路径拼接为同源或 COS 地址
export function assetUrl(relPath) {
  const clean = String(relPath ?? '').replace(/^\/+/, '');
  if (!CONFIG.assetPrefix) return clean;
  return CONFIG.assetPrefix.replace(/\/+$/, '') + '/' + clean;
}

// 校验入口地址是否可用（仅允许相对路径或 HTTP/HTTPS 网址）
export function safeEntryUrl(url) {
  const text = String(url ?? '').trim();
  if (!text) return '';
  if (text.startsWith('/') || text.startsWith('./')) return text;
  try {
    const parsed = new URL(text);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
  } catch {
    return '';
  }
  return '';
}
