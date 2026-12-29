import { demoPhone } from './demo-phone.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { portraitJob } from '../bot-portraits/appearance.mjs';
import { limitedFor, limits } from './limits.mjs';
import { detectPhase, inferDirection } from './meta.mjs';
import { startPreview } from './preview.mjs';
import { resolvePortraitPath, resolveStaticPath } from './static.mjs';
import { assetUrl, CONFIG, sanitizeTencentKey } from './public/js/config.mjs';
import { getMaps } from './public/js/content.mjs';
import { graphemeLength, hasServerBotImage, nameSizeClass, resolveBotImage, sliceGraphemes } from './public/js/art.mjs';
import { friendlyError } from './public/js/state.mjs';
import { SiteError } from './public/site-client.mjs';

// 创建带独立 Cookie 罐的虚拟浏览器请求器
function makeBrowser(origin) {
  const cookies = new Map();
  const cookie = () => [...cookies].map(pair => pair.join('=')).join('; ');
  const request = async (path, { method = 'GET', body } = {}) => {
    if (path==='/login' && !body.code) {
      const sent=await request('/codes',{method:'POST',body});
      assert.equal(sent.status,200);
      body={...body,code:'246810'};
    }
    const headers = {Origin:origin};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookies.size) headers.Cookie = cookie();
    const res = await fetch(origin + '/api/site' + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const raw of res.headers.getSetCookie()) {
      const [name, value] = raw.split(';', 1)[0].split('=');
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    return { status: res.status, data: await res.json() };
  };
  request.socket = () => new WebSocket(origin.replace('http:', 'ws:') + '/api/site/socket', { headers: { Origin:origin,Cookie: cookie() } });
  return request;
}

test('活动阶段严格按服务端时间判定，方向归类与 429 提示按时段区分', () => {
  assert.equal(detectPhase(Date.parse('2027-01-09T13:59:59+08:00')), 'before');
  assert.equal(detectPhase(Date.parse('2027-01-09T14:00:00+08:00')), 'day');
  assert.equal(detectPhase(Date.parse('2027-01-09T17:30:00+08:00')), 'day');
  assert.equal(detectPhase(Date.parse('2027-01-09T17:30:01+08:00')), 'after');

  assert.equal(inferDirection('全栈开发 AI Agent', ''), '写代码');
  assert.equal(inferDirection('AI 硬件产品经理', ''), '做产品');
  assert.equal(inferDirection('视觉交互设计师', ''), '做设计');
  assert.equal(inferDirection('播客与短片创作', ''), '做内容');
  assert.equal(inferDirection('独立投资人', ''), '其他');
  assert.equal(inferDirection('全栈开发', '做产品'), '做产品');

  const pre = limitedFor(limits.firstBindingUntil - 1);
  const onSite = limitedFor(limits.firstBindingUntil);
  assert.equal(pre[1], '尝试次数太多，请过几分钟再试。');
  assert.ok(onSite[1].includes('现场签到台'));
  // 前端直接显示服务端 429 文案，不另写一套
  assert.equal(friendlyError(new SiteError({ status: 429 }, { code: pre[0], error: pre[1] })), pre[1]);
  assert.equal(friendlyError(new SiteError({ status: 429 }, { code: onSite[0], error: onSite[1] })), onSite[1]);
});

test('腾讯地图占位 Key 隐藏该项，素材前缀可切换 COS，静态路径拒绝穿越', () => {
  assert.equal(sanitizeTencentKey('grokbot_suzhou'), '');
  assert.equal(sanitizeTencentKey(''), '');
  assert.equal(sanitizeTencentKey('REAL-KEY-123'), 'REAL-KEY-123');

  assert.equal(getMaps({ tencentMapKey: '' }).some(m => m.name === '腾讯地图'), false);
  assert.equal(getMaps({ tencentMapKey: 'REAL-KEY-123' }).some(m => m.name === '腾讯地图'), true);

  const prev = CONFIG.assetPrefix;
  try {
    CONFIG.assetPrefix = '';
    assert.equal(assetUrl('assets/img/hero-main.jpg'), 'assets/img/hero-main.jpg');
    CONFIG.assetPrefix = 'https://cos.example.com/gusu/';
    assert.equal(assetUrl('/assets/img/hero-main.jpg'), 'https://cos.example.com/gusu/assets/img/hero-main.jpg');
  } finally {
    CONFIG.assetPrefix = prev;
  }

  assert.ok(resolveStaticPath('/')?.endsWith('/public/index.html'));
  assert.equal(resolveStaticPath('/../accounts.mjs'), null);
  assert.equal(resolveStaticPath('/%2e%2e/accounts.mjs'), null);
  assert.equal(resolveStaticPath('/.env'), null);
});

test('按人看到的字数计（24 个表情与生僻字不截断），集中 Bot 取图优先服务端地址', () => {
  const emoji24 = '😀'.repeat(24);
  const rare24 = '𠮷'.repeat(24);
  const zwj24 = '👨‍👩‍👧‍👦'.repeat(24);
  assert.equal(graphemeLength(emoji24), 24);
  assert.equal(graphemeLength(rare24), 24);
  assert.equal(graphemeLength(zwj24), 24);
  assert.equal(sliceGraphemes('😀'.repeat(30), 24), emoji24);
  assert.equal(sliceGraphemes('𠮷'.repeat(30), 24), rare24);

  assert.equal(hasServerBotImage({ botId: 'bot-1', appearance: { headwear: 'hat' } }), false);
  assert.ok(resolveBotImage({ botId: 'bot-1', appearance: { headwear: 'hat' } }).includes('assets/img/bot-'));
  const custom = {
    botId: 'bot-1',
    imageUrl: 'https://cos.example.com/portraits/r1-a/avatar.webp',
    fullImageUrl: 'https://cos.example.com/portraits/r1-a/full.webp',
    appearance: { headwear: 'hat' },
  };
  assert.equal(hasServerBotImage(custom), true);
  assert.equal(resolveBotImage(custom, '', 'avatar'), 'https://cos.example.com/portraits/r1-a/avatar.webp');
  assert.equal(resolveBotImage(custom, '', 'full'), 'https://cos.example.com/portraits/r1-a/full.webp');
  assert.equal(nameSizeClass('示例1'), '');
  assert.equal(nameSizeClass('八个字的昵称啊'), ' is-med');
  assert.equal(nameSizeClass('😀'.repeat(24)), ' is-long');
});

test('Bot 真实外观图队列：认领入队、就绪返回头像/全身图、静态服务安全校验、WebSocket 推送刷新与 IO 出错降级', async () => {
  const portraitCache = await mkdtemp(join(tmpdir(), 'gusu-portrait-test-'));
  const preview = await startPreview({
    host: '127.0.0.1',
    port: 0,
    env: { ...process.env, PORTRAIT_CACHE: portraitCache, GUSU_SITE_NOW: '2027-01-09T14:30:00+08:00' },
  });
  let ws;
  try {
    // 启动后 6 位已有 Bot 的虚拟来宾自动入队
    const initialPending = await readdir(join(portraitCache, 'pending'));
    assert.ok(initialPending.filter(f => f.endsWith('.json')).length >= 6);

    const a = makeBrowser(preview.baseUrl);
    const b = makeBrowser(preview.baseUrl);
    assert.equal((await a('/login', { method: 'POST', body: { phone: demoPhone(11) } })).status, 200);
    assert.equal((await b('/login', { method: 'POST', body: { phone: demoPhone(12) } })).status, 200);

    const receivedFrames = [];
    ws = b.socket();
    await new Promise((resolve, reject) => {
      ws.once('error', reject);
      ws.on('message', buf => {
        const text = buf.toString();
        receivedFrames.push(text);
        if (text === 'ready') resolve();
      });
    });

    // A 认领 Bot：尚未渲染时照常返回无 imageUrl 的 Bot，并写入 pending 任务
    const claimed = await a('/claim', { method: 'POST', body: { style: 'flower' } });
    assert.equal(claimed.status, 200);
    assert.ok(claimed.data.guest.bot);
    assert.equal(claimed.data.guest.bot.imageUrl, undefined);

    // 模拟独立渲染 worker 生成该 Bot 的 WebP 与 .ready 标记
    const { key } = portraitJob(claimed.data.guest.bot);
    const folder = join(portraitCache, 'portraits', key);
    await mkdir(folder, { recursive: true });
    const fakeWebp = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 \x04\x00\x00\x00test');
    await writeFile(join(folder, 'avatar.webp'), fakeWebp);
    await writeFile(join(folder, 'full.webp'), fakeWebp);
    await writeFile(join(folder, '.ready'), '');

    // /me 返回真实头像与全身图地址，且同源静态路由可正常提供 image/webp
    const meWithImg = (await a('/me')).data.guest;
    assert.equal(meWithImg.bot.imageUrl, `/portraits/${key}/avatar.webp`);
    assert.equal(meWithImg.bot.fullImageUrl, `/portraits/${key}/full.webp`);
    const imgRes = await fetch(preview.baseUrl + meWithImg.bot.fullImageUrl);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/webp');
    assert.equal(resolvePortraitPath('/portraits/../secret.webp', portraitCache), null);

    // 双方公开后 B 可在 /guests 拿到 A 的真实外观图
    const pubV = meWithImg.consents.public.version;
    assert.equal((await a('/profile', { method: 'PUT', body: { consents: { public: pubV } } })).status, 200);
    assert.equal((await b('/profile', { method: 'PUT', body: { consents: { public: pubV } } })).status, 200);
    const guestList = (await b('/guests')).data.people;
    const foundA = guestList.find(p => p.id === meWithImg.id);
    assert.equal(foundA?.bot?.imageUrl, `/portraits/${key}/avatar.webp`);
    assert.equal(foundA?.bot?.fullImageUrl, `/portraits/${key}/full.webp`);
    await new Promise(r => setTimeout(r, 80));
    const suffix = meWithImg.id.slice(-24);
    assert.ok(receivedFrames.includes('guests:' + suffix));
    assert.deepEqual((await b('/guests?changed=' + suffix)).data.people, [foundA]);

    // 换装只通知读取单个来宾，独立渲染进程发布完成后再推就绪标记。
    receivedFrames.length = 0;
    const dressed = await a('/appearance', { method: 'POST', body: { style: 'hat' } });
    const peer = (await b('/guests/' + meWithImg.id)).data.person;
    const pending = peer.bot.pendingPortrait;
    assert.equal(peer.bot.imageUrl, undefined);
    assert.deepEqual(pending, dressed.data.guest.bot.pendingPortrait);
    const nextKey = portraitJob(peer.bot).key;
    assert.equal(pending.imageUrl, `/portraits/${nextKey}/avatar.webp`);
    const nextFolder = join(portraitCache, 'portraits', nextKey);
    await mkdir(nextFolder);
    await writeFile(join(nextFolder, '.ready'), '');
    await rm(join(portraitCache, 'pending', nextKey + '.json'));
    for (let i = 0; i < 40 && !receivedFrames.includes(pending.event); i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(receivedFrames.includes('bot:' + meWithImg.id.slice(-24)));
    assert.ok(receivedFrames.includes(pending.event));
    assert.ok(!receivedFrames.includes('refresh'));

    // 缓存目录 IO 出错时兜底照原样返回，接口不报错
    const brokenPreview = await startPreview({
      host: '127.0.0.1',
      port: 0,
      env: { ...process.env, PORTRAIT_CACHE: '/dev/null/impossible-dir' },
    });
    try {
      const c = makeBrowser(brokenPreview.baseUrl);
      assert.equal((await c('/login', { method: 'POST', body: { phone: demoPhone(11) } })).status, 200);
      const resClaim = await c('/claim', { method: 'POST', body: { style: 'hat' } });
      assert.equal(resClaim.status, 200);
      assert.ok(resClaim.data.guest.bot);
      assert.equal(resClaim.data.guest.bot.imageUrl, undefined);
    } finally {
      await brokenPreview.stop();
    }
  } finally {
    ws?.close();
    await preview.stop();
    await rm(portraitCache, { recursive: true, force: true });
  }
});

test('名帖、相识照只通知对方设备，撤回公开立即发移除标记', { timeout: 5000 }, async t => {
  const preview = await startPreview({ host: '127.0.0.1', port: 0 });
  t.after(() => preview.stop());
  const [a, b, other] = await Promise.all([11, 12, 13].map(async number => {
    const request = makeBrowser(preview.baseUrl);
    await request('/login', { method: 'POST', body: { phone: '139000000' + number } });
    const { guest } = (await request('/claim', { method: 'POST', body: {} })).data;
    await request('/profile', { method: 'PUT', body: { consents: { public: guest.consents.public.version } } });
    return { request, id: guest.id, frames: [] };
  }));
  await Promise.all([a, b, other].map(async user => {
    const socket = user.request.socket();
    user.removed = new Promise(resolve => socket.on('message', msg => {
      user.frames.push(String(msg));
      if (String(msg).startsWith('remove:')) resolve();
    }));
    await new Promise(resolve => socket.once('message', resolve));
  }));
  for (const path of ['/cards', '/photos']) {
    const { id } = (await a.request(path, { method: 'POST', body: { to: b.id } })).data;
    assert.equal((await b.request(path + '/' + id, { method: 'POST', body: { action: 'accept' } })).status, 200);
  }
  await a.request('/profile', { method: 'PUT', body: { consents: { public: false } } });
  await Promise.all([a.removed, b.removed, other.removed]);
  const remove = 'remove:' + a.id.slice(-24);
  assert.deepEqual(other.frames, ['ready', remove]);
  for (const user of [a, b]) assert.deepEqual(user.frames, ['ready', 'cards', 'photos', remove]);
  assert.deepEqual((await b.request('/guests?changed=' + a.id.slice(-24))).data.people, []);
});

test('端到端：双人登录→24表情昵称与原子资料方向→公开→互递名帖→撤回公开→验证码换机→断库 202 签到恢复', async () => {
  const outageFile = join(tmpdir(), `gusu-outage-${randomUUID()}.flag`);
  const preview = await startPreview({
    host: '127.0.0.1',
    port: 0,
    outageFile,
    env: { ...process.env, GUSU_SITE_NOW: '2026-12-29T10:00:00+08:00' },
  });
  try {
    const a = makeBrowser(preview.baseUrl);
    const b = makeBrowser(preview.baseUrl);
    const a2 = makeBrowser(preview.baseUrl);

    // 网址参数不能伪造登录或阶段
    const meAnon = await a('/me?login=1&public=1&done=sign&phase=after');
    assert.deepEqual(meAnon.data, { guest: null });
    const summaryBefore = await a('/summary?phase=after');
    assert.equal(summaryBefore.status, 200);
    assert.equal(summaryBefore.data.phase, 'before');
    assert.equal(summaryBefore.data.publicCount, 6);
    assert.equal('people' in summaryBefore.data, false);

    // 双虚拟来宾登录
    assert.equal((await a('/login', { method: 'POST', body: { phone: demoPhone(11) } })).status, 200);
    assert.equal((await b('/login', { method: 'POST', body: { phone: demoPhone(12) } })).status, 200);
    const stateA = (await a('/me')).data.guest;
    const stateB = (await b('/me')).data.guest;
    assert.equal(stateA.consents.public.enabled, false);
    assert.ok(!('recoveryCode' in stateA));

    // 24 个表情与增补平面汉字都能完整存下；超过 24 字拒绝；资料+方向单次提交保持原子性
    const emoji24 = '😀'.repeat(24);
    const savedEmoji = await a('/profile', {
      method: 'PUT',
      body: {
        profile: { nickname: emoji24, doing: '𠮷'.repeat(240), offer: '经验分享', want: '认识朋友', website: '' },
        direction: '做设计',
      },
    });
    assert.equal(savedEmoji.status, 200);
    assert.equal(savedEmoji.data.guest.profile.nickname, emoji24);
    assert.equal(savedEmoji.data.guest.direction, '做设计');

    // 25 个表情被拒
    const tooLong = await a('/profile', {
      method: 'PUT',
      body: { profile: { nickname: '😀'.repeat(25), doing: '做产品', offer: '', want: '', website: '' } },
    });
    assert.equal(tooLong.status, 400);

    // 原子性验证：非法方向与合法资料同时提交，两者均不落库
    const badDirAtomic = await a('/profile', {
      method: 'PUT',
      body: {
        profile: { nickname: '不应落库', doing: '写代码', offer: '', want: '', website: '' },
        direction: '非法方向',
      },
    });
    assert.equal(badDirAtomic.status, 400);
    assert.equal((await a('/me')).data.guest.profile.nickname, emoji24);

    // 原子性验证：非法网址与新方向同时提交，两者均不落库
    const badSiteAtomic = await a('/profile', {
      method: 'PUT',
      body: {
        profile: { nickname: '不应落库二', doing: '写代码', offer: '', want: '', website: 'javascript:alert(1)' },
        direction: '写代码',
      },
    });
    assert.equal(badSiteAtomic.status, 400);
    assert.equal((await a('/me')).data.guest.direction, '做设计');

    // 合法资料 + 方向单次原子提交成功
    const savedA = await a('/profile', {
      method: 'PUT',
      body: {
        profile: { nickname: '示例7测试', doing: 'AI 产品策划', offer: '社区运营经验', want: '认识工程伙伴', website: 'https://example.com' },
        direction: '做产品',
      },
    });
    assert.equal(savedA.status, 200);
    assert.equal(savedA.data.guest.direction, '做产品');

    // 未公开时看不到他人列表
    assert.equal((await a('/guests')).status, 403);

    // 双方开启公开后人数变为 8，且可互看并互递名帖
    const pubV = stateA.consents.public.version;
    assert.equal((await a('/profile', { method: 'PUT', body: { consents: { public: pubV } } })).status, 200);
    assert.equal((await b('/profile', { method: 'PUT', body: { consents: { public: pubV } } })).status, 200);
    assert.equal((await a('/summary')).data.publicCount, 8);
    assert.ok((await a('/guests')).data.people.some(p => p.id === stateB.id && !p.profile.want));

    const sent = await a('/cards', { method: 'POST', body: { to: stateB.id } });
    assert.equal(sent.status, 201);
    const bCards = (await b('/cards')).data.items;
    assert.equal(bCards.length, 1);
    assert.equal(bCards[0].direction, 'received');
    assert.equal((await b(`/cards/${sent.data.id}`, { method: 'POST', body: { action: 'accept' } })).status, 200);
    assert.equal((await a('/cards')).data.items[0].status, 'accepted');

    // A 撤回公开后，B 立即看不到 A 和名帖，公开人数回落到 7
    assert.equal((await a('/profile', { method: 'PUT', body: { consents: { public: false } } })).status, 200);
    assert.equal((await b('/guests')).data.people.some(p => p.id === stateA.id), false);
    assert.equal((await b('/cards')).data.items.length, 0);
    assert.equal((await b('/summary')).data.publicCount, 7);

    await preview.db.write([["DELETE FROM site_sms"]]);
    assert.equal((await a2('/login', { method: 'POST', body: { phone:demoPhone(11) } })).status, 200);
    assert.deepEqual((await a('/me')).data, { guest: null });
    assert.equal((await a2('/me')).data.guest.id, stateA.id);

    // 模拟数据库暂不可用：签到返回 202「已收到，稍后确认」，恢复后自动变为 confirmed
    await writeFile(outageFile, '1');
    const receiptId = randomUUID();
    const queued = await a2('/check-ins', { method: 'POST', body: { id: receiptId } });
    assert.equal(queued.status, 202);
    assert.equal(queued.data.status, 'pending');
    await rm(outageFile, { force: true });

    let confirmed = null;
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 200));
      const check = await a2('/check-ins/' + receiptId);
      if (check.status === 200 && check.data.status === 'confirmed') {
        confirmed = check.data;
        break;
      }
    }
    assert.ok(confirmed?.checkedInAt, '队列恢复后应自动确认签到');

    // 服务端时间切换为活动结束后时，/summary 返回 after
    const afterPreview = await startPreview({
      host: '127.0.0.1',
      port: 0,
      env: { ...process.env, GUSU_SITE_NOW: '2027-01-09T18:00:00+08:00' },
    });
    try {
      const afterRes = await fetch(afterPreview.baseUrl + '/api/site/summary');
      assert.equal((await afterRes.json()).phase, 'after');
    } finally {
      await afterPreview.stop();
    }
  } finally {
    await rm(outageFile, { force: true });
    await preview.stop();
  }
});

test('他人详情隐藏空白栏与空微信号，本人资料保留未填写', async () => {
  const {renderSheet}=await import('./public/js/sheets.mjs');
  const {renderMe}=await import('./public/js/views-me.mjs');
  const person={id:'peer',profile:{nickname:'虚拟来宾',goal:'  ',doing:'画地图'}};
  const state={guest:null,guests:[person],cards:[{person,status:'accepted',wechat:' '}],photos:[],recommendations:[]};
  const detail=()=>renderSheet('person',state,{personId:person.id,person}).body;
  assert.match(detail(), /<dt>近况<\/dt><dd>画地图/);
  assert.doesNotMatch(detail(), /未填写|参会诉求|AI Agent|微信号|网站或作品/);
  assert.match(detail(), /收回名帖/);
  assert.match(renderMe({guest:person}), /未填写/);
  person.profile.doing='';
  assert.doesNotMatch(detail(), /bot-meta/);
  state.cards[0].wechat='虚拟联系';
  assert.match(detail(), /微信号 · 虚拟联系/);
});
