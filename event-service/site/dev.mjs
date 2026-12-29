import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreview } from './preview.mjs';
import { startConsole } from './console-server.mjs';
import { demoPhone } from './demo-phone.mjs';
import { previewCode } from './sms.mjs';

const dir = await mkdtemp(join(tmpdir(), 'meetup-'));
const env = {
  GUSU_SITE_BIND: '127.0.0.1',
  GUSU_SITE_PORT: process.env.GUSU_SITE_PORT || 18861,
  SITE_ADMIN_PORT: process.env.SITE_ADMIN_PORT || 18862,
  GUSU_SITE_PREVIEW_DIR: dir,
  SITE_MEDIA_DIR: join(dir, 'media'),
  SITE_ADMIN_PASSWORD_FILE: join(dir, 'admin.password'),
};
for (const key of Object.keys(process.env)) {
  if (/^GUSU_SITE_(ASSET_PREFIX|TENCENT_MAP_KEY|ENTRY_\w+)$/.test(key)) env[key] = process.env[key];
}
await writeFile(env.SITE_ADMIN_PASSWORD_FILE, crypto.randomUUID(), { mode: 0o600 });
const site = await startPreview({ env });
env.SITE_PUBLIC_URL = site.baseUrl;
const admin = await startConsole(site.db, env);
console.log('官网', site.baseUrl, '虚拟账号', demoPhone(11), '预览验证码', previewCode);
console.log('管理后台', 'http://127.0.0.1:' + admin.address().port, '临时口令文件', env.SITE_ADMIN_PASSWORD_FILE);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await new Promise(resolve => admin.close(resolve));
    await site.stop();
    await rm(dir, { recursive: true });
  });
}
