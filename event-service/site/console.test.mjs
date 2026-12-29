import { demoPhone } from './demo-phone.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreview } from './preview.mjs';
import { startConsole } from './console-server.mjs';
import { renderHome } from './public/js/views-home.mjs';

const northAmerica = index => '1415555' + String(100 + index).padStart(4, '0');
const testPassword = crypto.randomUUID();

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'admin-preview-'));
  const env = {
    GUSU_SITE_BIND: '127.0.0.1',
    GUSU_SITE_NOW: '2027-01-01T09:30:00+08:00',
    SITE_ADMIN_PORT: 0,
    SITE_MEDIA_DIR: dir,
    SITE_ADMIN_PASSWORD_FILE: join(dir, 'password'),
    GUSU_SITE_OUTAGE_FILE: join(dir, 'outage'),
  };
  await writeFile(env.SITE_ADMIN_PASSWORD_FILE, testPassword, { mode: 0o600 });
  const { db, stop, baseUrl } = await startPreview({ port: 0, env, dataDir: dir });
  const server = await startConsole(db, env);
  t.after(async () => {
    server.close();
    await stop();
    await rm(dir, { recursive: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  let token;
  const post = (path, body = {}, source = origin) =>
    fetch(origin + '/' + path, {
      method: 'POST',
      headers: { Origin: source, Authorization: 'Bearer ' + token },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
  const call = async (...args) => {
    const res = await post(...args);
    const json = await res.json();
    assert.equal(res.status, 200, JSON.stringify(json));
    return json;
  };
  const login = async () => {
    token = (await call('login', { actor: '测试', password: testPassword })).token;
  };
  return { db, dir, env, post, call, login, origin, baseUrl, content: baseUrl + '/api/site/content' };
}

test('私网鉴权、跨站写、登录限次与官网隔离', async (t) => {
  const { post, login, baseUrl } = await fixture(t);
  assert.equal((await post('state')).status, 401);
  await login();
  assert.equal((await post('edit', {}, baseUrl)).status, 403);
  for (const path of [
    '/console/',
    '/ui.mjs',
    '/console-server.mjs',
    '/admin',
    '/api/site/admin',
    '/api/site/guests-admin',
  ]) {
    assert.ok([401, 404].includes((await fetch(baseUrl + path)).status));
  }
  for (let i = 0; i < 5; i++) assert.equal((await post('login', { password: '' })).status, 401);
  assert.equal((await post('login')).status, 429);
});
test('报名表按行校验、预览后确认、代签到与撤回公开', async (t) => {
  const { db, post, call, login } = await fixture(t);
  await login();
  const columns = { phone: '手机', nickname: '昵称' };
  const csv = '手机,昵称\n' + demoPhone(999) + ',虚拟甲';
  const result = await call('preview', { columns, csv: csv + '\nabc,乙\n' + demoPhone(999) + ',丙\n' + demoPhone(1) + ',丁\n123' });
  assert.equal(result.errors.length, 3);
  assert.equal(result.skipped, 1);
  assert.equal(result.count, 1);
  assert.equal((await call('guests')).length, 9);
  await call('confirm');
  const people = await call('guests');
  assert.equal(people.length, 10);
  assert.equal(people.find((p) => p.tail === '0001').name, '示例1');
  assert.equal((await call('preview', { columns, csv })).skipped, 1);
  assert.equal((await post('confirm')).status, 400);
  assert.ok(people.every((p) => p.tail.length === 4 && !p.phone));
  const { id } = people.find((p) => p.visible);
  await call('checkin', { id });
  await call('withdraw', { id });
  const person = (await call('guests')).find((p) => p.id === id);
  assert.ok(person.checked && !person.visible);
  assert.deepEqual(await db.read('SELECT kind FROM site_consents WHERE guest=? AND revoked_at IS NULL', id), []);
  await call('add', { columns, csv: '手机,昵称\n' + demoPhone(998) + ',虚拟乙' });
  const added = (await call('guests')).find((p) => p.tail === '0998');
  await db.write([["UPDATE site_guests SET device='demo',session='session' WHERE id=?", added.id]]);
  const credentials = () => db.read('SELECT device,session,ticket,recovery FROM site_guests WHERE id=?', added.id);
  const [old] = await credentials();
  await call('unbind', { id: added.id });
  const [fresh] = await credentials();
  assert.equal(fresh.device, null);
  assert.equal(fresh.session, null);
  assert.notEqual(old.ticket, fresh.ticket);
  assert.notEqual(old.recovery, fresh.recovery);
  const history = await call('history');
  assert.equal(history.length, 5);
  assert.doesNotMatch(JSON.stringify(history), /139000|虚拟甲/);
});
test('拒绝伪装文件，视频自动封面、上架排序、条件请求和断库', async (t) => {
  const { dir, call, post, login, origin, content, baseUrl, env } = await fixture(t);
  await login();
  for (const fake of ['<svg/>', '\x89PNG\r\n\x1a\ninvalid', '\x00\x00\x00\x18ftypisominvalid']) {
    assert.equal((await post('upload', Buffer.from(fake, 'latin1'))).status, 400);
  }
  const file = join(dir, 'demo.mov');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=3840x2160:d=0.2', file]);
  const { revision, data } = await call('upload', await readFile(file));
  const video = data.assets.at(-1);
  assert.ok(video.cover && video.src);
  assert.deepEqual(await call('upload', await readFile(file)), {duplicate:true,id:video.id});
  assert.equal((await call('state')).revision, revision);
  const size = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      join(dir, video.src),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(size.trim(), '1920,1080');
  const cookie = (await post('state')).headers.get('set-cookie').split(';')[0];
  for (const a of data.assets) {
    for (const key of new Set([a.thumb,a.path,a.src,a.cover].filter(Boolean))) {
      const url = origin + '/media/' + key;
      assert.equal((await fetch(url)).status,401);
      const response = await fetch(url,{headers:{cookie,Range:'bytes=0-10'}});
      assert.equal(response.status,key===video.src?206:200);
      assert.match(response.headers.get('cache-control'),/no-store/);
      if (key===video.src) assert.equal((await response.arrayBuffer()).byteLength,11);
      else await response.body.cancel();
    }
  }
  assert.equal((await fetch(baseUrl + '/' + video.cover)).status,404);
  const prior = await fetch(content);
  assert.ok(!(await prior.text()).includes(video.id));
  const value = {
    note: { id: video.id, text: '仅后台可见' },
    hero: [video.id, ...data.hero],
    library: [video.id, ...data.library.reverse()],
    titles: Object.fromEntries(data.assets.map((a) => [a.id, a.title])),
  };
  await call('edit', { section: 'media', revision, value });
  const response = await fetch(content, { headers: { 'If-None-Match': prior.headers.get('etag') } });
  const result = await response.json();
  assert.equal(result.videos[0].id, video.id);
  assert.equal((await fetch(baseUrl + '/' + video.src,{headers:{Range:'bytes=0-10'}})).status,206);
  await call('logout');
  assert.equal((await fetch(origin+'/media/'+video.src,{headers:{cookie}})).status,401);
  await login();
  assert.doesNotMatch(JSON.stringify(result), /仅后台可见|"note"/);
  assert.equal((await call('state')).data.assets.at(-1).note, '仅后台可见');
  assert.deepEqual(
    result.hero.map((a) => a.id),
    value.hero,
  );
  assert.deepEqual(
    result.gallery.map((a) => a.id),
    data.library,
  );
  assert.equal((await fetch(content, { headers: { 'If-None-Match': response.headers.get('etag') } })).status, 304);
  await writeFile(env.GUSU_SITE_OUTAGE_FILE, '');
  assert.equal((await fetch(content)).status, 503);
  assert.match(renderHome({ online: true, summary: { phase: 'before' }, cards: [] }), /hero-main.jpg/);
});
test('活动内容、入口留空、同一张图双处上架和删除', async (t) => {
  const { call, login, post, content } = await fixture(t);
  await login();
  let { revision, data } = await call(
    'upload',
    await readFile(new URL('./public/assets/img/hero-main.jpg', import.meta.url)),
  );
  const photo = data.assets.at(-1);
  const apply = async (section, value) => {
    ({ revision, data } = await call('edit', { revision, section, value }));
    return (await fetch(content)).json();
  };
  const titles = Object.fromEntries(data.assets.map((a) => [a.id, a.title]));
  const published = await apply('media', { titles, hero: [photo.id], library: [photo.id] });
  assert.equal(published.hero[0].id, published.gallery[0].id);
  assert.equal(
    (await apply('speakers', [{ name: '示例', role: '闪电', intro: '示例介绍', avatar: photo.thumb }])).speakers[0]
      .avatar,
    photo.thumb,
  );
  const entries = { ...data.entries, city: 'https://example.com/' };
  assert.equal((await apply('entries', entries)).entries.city, entries.city);
  assert.equal((await apply('entries', { ...entries, city: '' })).entries.city, '');
  assert.equal(
    (await post('edit', { revision, section: 'entries', value: { city: 'javascript:void(0)' } })).status,
    400,
  );
  const empty = await apply('media', { titles, hero: [], library: [], remove: photo.id });
  assert.deepEqual(empty.gallery, []);
  assert.deepEqual(empty.hero, []);
  assert.equal(
    data.assets.some((a) => a.id === photo.id),
    false,
  );
});
test('英文列、GB18030、可选昵称和增量导入', async (t) => {
  const { post, call, login } = await fixture(t);
  const csv = 'Nickname,Phone Number,在做什么,能分享什么,想认识谁,Website\n,+86 ' + demoPhone(990).replace(/(...)(....)(....)/, '$1-$2-$3') + ',设计,图,同行,';
  assert.equal((await post('columns', Buffer.from(csv))).status, 401);
  await login();
  const { guesses } = await call('columns', Buffer.from(csv));
  assert.deepEqual(guesses, {
    phone: 1,
    nickname: 0,
    doing: 2,
    offer: 3,
    want: 4,
    website: 5,
    agents: -1,
    goal: -1,
    soul: -1,
    wechat: -1,
  });
  const preview = await call('preview', { columns: guesses });
  assert.deepEqual(preview.warnings, ['第 2 行没有昵称，来宾登录后可自己填']);
  assert.equal((await call('confirm')).count, 1);
  const bytes = execFileSync('iconv', ['-f', 'UTF-8', '-t', 'GB18030'], {
    input: '电话,昵称\n' + demoPhone(990) + ',新名字\n' + demoPhone(991) + ',示例乙',
  });
  const { heading } = await call('columns', bytes);
  assert.deepEqual(heading, ['电话', '昵称']);
  const mixed = await call('preview', { columns: { phone: 0 } });
  assert.equal(mixed.skipped, 1);
  assert.equal(mixed.count, 1);
  assert.equal((await call('confirm')).count, 1);
  assert.equal((await call('guests')).find((p) => p.tail === '0990').name, '');
  assert.equal((await (await post('columns', Buffer.from([255, 255]))).json()).error, '请另存为 CSV UTF-8');
});

test('大陆和海外报名、登录、首次签到、解绑与统一限频', async (t) => {
  const { call, login, baseUrl, db } = await fixture(t);
  await login();
  const columns = { phone: '手机', nickname: '昵称' };
  const csv =
    '手机,昵称\n+1 (415) 555-0100,甲\n0044 7700 900123,乙\n0086 ' + demoPhone(11) + ',丙\n+44 7700 900124,丁';
  const preview = await call('preview', { columns, csv });
  assert.equal(preview.skipped, 1);
  assert.equal(preview.count, 3);
  await call('confirm');
  await call('add', { columns, csv: '手机,昵称\n+1 (415) 555-0101,戊' });
  const guests = await call('guests');
  const guest = guests.find((g) => g.name === '甲');
  assert.equal(guest.tail, '0100');
  assert.ok(!JSON.stringify(guests).includes('415555'));
  const post = async (phone, code, path = 'login') => {
    const res = await fetch(baseUrl + '/api/site/' + path, {
      method: 'POST',
      headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, code, id: crypto.randomUUID() }),
    });
    return { status: res.status, ...(await res.json()) };
  };
  const enter = async (phone) => {
    assert.equal((await post(phone, null, 'codes')).status, 200);
    return post(phone, '246810');
  };
  assert.equal((await post(northAmerica(0), null, 'check-ins')).status, 401);
  assert.equal((await enter(northAmerica(0))).profile.nickname, '');
  const used = await post('+' + northAmerica(0), '246810');
  assert.equal(used.status, 401);
  assert.deepEqual(await post('+' + northAmerica(99), '246810'), used);
  await call('unbind', { id: guest.id });
  const { code } = await call('code', { id: guest.id });
  assert.equal((await post('001 415 555 0100', code)).profile.nickname, '');
  assert.ok(!JSON.stringify(await call('history')).includes(code));
  assert.equal((await enter(northAmerica(1))).profile.nickname, '');
  assert.equal((await enter('44 7700 900123')).profile.nickname, '');
  assert.equal((await enter('0044 (7700) 900-124')).profile.nickname, '');
  assert.equal((await enter('＋８６' + demoPhone(11).replace(/./g, digit => String.fromCharCode(digit.charCodeAt(0) + 0xfee0)))).profile.nickname, '示例7');
  assert.equal((await db.read('SELECT phone FROM site_guests WHERE id=?', guest.id))[0].phone, '+' + northAmerica(0));
  for (const phone of ['+' + northAmerica(0), northAmerica(0), '00' + northAmerica(0)])
    assert.equal((await post(phone)).status, 401);
  assert.equal((await post(northAmerica(0))).status, 429);
  await call('add', { columns, csv: '手机,昵称\n+86 ' + northAmerica(1) + ',己' });
  assert.equal((await enter(northAmerica(1))).profile.nickname, '');
  assert.equal((await post('+' + northAmerica(1))).status, 401);
});

test('后台撤回和解绑经共享写入标记通知三个网关', { timeout: 5000 }, async (t) => {
  const { call, login, dir, baseUrl, env } = await fixture(t);
  const gateways = [baseUrl];
  for (let i = 0; i < 2; i++) {
    const gateway = await startPreview({ env, dataDir: dir, port: 0 });
    t.after(gateway.stop);
    gateways.push(gateway.baseUrl);
  }
  await login();
  const { id } = (await call('guests')).find((g) => g.visible);
  const sockets = await Promise.all(
    gateways.map(async (url) => {
      const s = new (await import('ws')).WebSocket(url.replace('http:', 'ws:') + '/api/site/socket', {
        origin: url,
      });
      await new Promise((resolve) => (s.onmessage = resolve));
      return s;
    }),
  );
  await fetch(baseUrl + '/api/site/codes', {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: demoPhone(1) }),
  });
  await fetch(baseUrl + '/api/site/login', {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: demoPhone(1), code: '246810' }),
  });
  const bound = (await call('guests')).find((g) => g.bound);
  for (const [action, guest, event] of [
    ['withdraw', id, 'remove'],
    ['unbind', bound.id, 'unbind'],
  ]) {
    const messages = sockets.map((s) => new Promise((resolve) => (s.onmessage = (e) => resolve(e.data))));
    await call(action, { id: guest });
    assert.deepEqual(await Promise.all(messages), Array(3).fill(event + ':' + guest.slice(-24)));
  }
});

test('正式登录拒绝预览码，过期、重复、换机和未验证签到均不放行', async (t) => {
  const { db, call, login, post } = await fixture(t);
  const { app } = await import('./app.mjs');
  const { issueCode } = await import('./sms.mjs');
  await login();
  const service = app(db, '', {});
  const guest = (await call('guests')).find((g) => g.tail === '0012');
  const phone = demoPhone(12);
  const attempt = (code, device = 'test') =>
    service.handle({ method: 'POST', path: '/login', source: 'test', device, body: { phone, code } });
  await db.write([issueCode(guest.id, '246810', Date.now())]);
  assert.equal((await attempt('246810')).status, 401);
  await db.write([issueCode(guest.id, '654321', Date.now() - 301000)]);
  assert.equal((await attempt('654321')).status, 401);
  const { code } = await call('code', { id: guest.id });
  const first = await attempt(code);
  assert.equal(first.status, 200);
  assert.equal((await attempt(code)).status, 401);
  const second = await attempt((await call('code', { id: guest.id })).code, 'other');
  assert.equal(second.status, 200);
  const old = await service.handle({ path: '/me', method: 'GET', device: 'test', session: first.cookies.session });
  assert.equal(old.body.guest, null);
  assert.equal(
    (
      await service.checkIn({
        id: crypto.randomUUID(),
        device: 'test',
        ticket: first.cookies.ticket,
        received: Date.now(),
      })
    ).status,
    401,
  );
});

test('报名预填隔离、后台匹配和微信号仅在双方同意后可读', { timeout: 5000 }, async (t) => {
  const { login, call, baseUrl, env, dir } = await fixture(t);
  await login();
  const csv =
    '手机号,姓名,Email,用过的 AI Agent,分享主题,公司／学校、角色、近况,参会诉求,微信号\n' + demoPhone(901) + ',保密,示例邮箱,Codex,开发,虚拟公司设计师,找伙伴,模拟甲\n' + demoPhone(902) + ',保密,示例邮箱,Claude,创作,虚拟学校师生,找同行,模拟乙';
  const { guesses } = await call('columns', Buffer.from(csv));
  assert.equal(guesses.nickname, -1);
  assert.equal((await call('preview', { columns: guesses })).count, 2);
  await call('confirm');
  const makeUser = async (phone, nickname) => {
    const cookies = new Map();
    const api = async (path, body, expected = 200) => {
      const res = await fetch(baseUrl + '/api/site/' + path, {
        method: body ? (path === 'profile' ? 'PUT' : 'POST') : 'GET',
        headers: {
          Origin: baseUrl,
          Cookie: [...cookies].map((e) => e.join('=')).join('; '),
          'Content-Type': 'application/json',
        },
        body: body && JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) cookies.set(...c.split(';')[0].split('='));
      assert.equal(res.ok || res.status === expected, true, path);
      if (!['content'].includes(path)) assert.match(res.headers.get('Cache-Control'), /no-store/);
      return res.json();
    };
    await api('codes', { phone });
    await api('login', { phone, code: '246810' });
    const { guest } = await api('me');
    assert.doesNotMatch(JSON.stringify(guest), /模拟[甲乙]|示例邮箱|虚拟公司|保密|虚拟学校/);
    assert.deepEqual(await api('registration'), { registration: {} });
    await api('registration', { yes: false });
    assert.deepEqual(await api('registration'), { registration: {} });
    const { registration } = await api('registration', { yes: true });
    await api('profile', { consents: { public: false } });
    assert.deepEqual(await api('registration'), { registration: {} });
    await api('registration', { yes: true });
    assert.ok(
      registration.agents && registration.goal && registration.doing && registration.offer && registration.wechat,
    );
    assert.doesNotMatch(JSON.stringify(registration), /保密|示例邮箱/);
    await api('profile', {
      profile: { ...registration, nickname },
      consents: { public: guest.consents.public.version },
    });
    return { api, id: guest.id };
  };
  const a = await makeUser(demoPhone(901), '甲'),
    b = await makeUser(demoPhone(902), '乙');
  await call('matches', { viewer: a.id, people: [{ id: b.id, reason: '设计与开发', score: 89, version: 'v9' }] });
  const [match]=(await a.api('recommendations')).people;
  assert.equal(match.reason,'设计与开发');
  assert.doesNotMatch(JSON.stringify(match), /"(score|version)":/);
  async function visibility(label, visible = false, hidden = false, unbound = false) {
    const results = {};
    for (const path of [
      'me',
      'summary',
      'content',
      'registration',
      'guests',
      'guests/' + a.id,
      'recommendations',
      'photos',
      'cards',
    ]) {
      const result = await b.api(path, null, hidden && path.startsWith('guests/') ? 404 : 200);
      const has = JSON.stringify(result).includes('模拟甲');
      assert.equal(has, visible && path === 'cards', label + path);
      results[path.split('/')[1] ? 'detail' : path] = has;
    }
    if (unbound) {
      assert.equal((await a.api('me')).guest, null);
      for (const path of ['registration', 'guests', 'cards', 'photos', 'recommendations'])
        assert.equal((await a.api(path, null, 401)).code, 'SIGN_IN_REQUIRED');
    }
    console.log('visibility', label, JSON.stringify(results));
  }
  await visibility('公开');
  const { id } = await a.api('cards', { to: b.id });
  for (const user of [a, b])
    for (const path of ['cards', 'guests', 'recommendations'])
      assert.doesNotMatch(JSON.stringify(await user.api(path)), /wechat|模拟[甲乙]/);
  await visibility('待处理');
  await b.api('cards/' + id, { action: 'accept' });
  await visibility('接受', true);
  assert.equal((await a.api('cards')).items[0].wechat, '模拟乙');
  assert.equal((await b.api('cards')).items[0].wechat, '模拟甲');
  const other = await startPreview({ env, dataDir: dir, port: 0 });
  t.after(other.stop);
  const socket = new (await import('ws')).WebSocket(other.baseUrl.replace('http:', 'ws:') + '/api/site/socket', {
    origin: other.baseUrl,
  });
  await new Promise((resolve) => (socket.onmessage = resolve));
  const stopped = new Promise((resolve) => (socket.onmessage = (e) => resolve(e.data)));
  await a.api('cards/' + id, { action: 'stop' });
  assert.equal(await stopped, 'stop:' + id.slice(-24));
  assert.deepEqual((await b.api('cards')).items, []);
  await visibility('单方收回');
  const next = await b.api('cards', { to: a.id });
  await a.api('cards/' + next.id, { action: 'accept' });
  await call('withdraw', { id: a.id });
  await visibility('后台收起', false, true);
  const version = (await a.api('me')).guest.consents.public.version;
  await a.api('profile', { consents: { public: version } });
  await visibility('重新公开');
  const again = await a.api('cards', { to: b.id });
  await b.api('cards/' + again.id, { action: 'accept' });
  assert.equal((await b.api('cards')).items[0].wechat, '模拟甲');
  await call('unbind', { id: a.id });
  await visibility('解绑', false, false, true);
  assert.deepEqual((await b.api('cards')).items, []);
});

test('假短信通道只发给报名者，号码、来源和全站共用配额', async (t) => {
  const { db, login, call } = await fixture(t);
  const { requestCode, quota } = await import('./sms.mjs');
  const env = {
    ALIBABA_CLOUD_ACCESS_KEY_ID: 'fake',
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'fake',
    SMS_SIGN_NAME: '恒创联众',
    SMS_TEMPLATE_CODE: '100001',
  };
  let sent = 0;
  const request = (phone) =>
    requestCode(db, { source: '出口', body: { phone } }, env, false, async () => {
      sent++;
    });
  const phone = demoPhone(1);
  await db.write([['INSERT INTO site_owner SELECT id FROM site_guests WHERE phone=?', phone]]);
  await login();
  const imported = demoPhone(999);
  await call('preview', { columns: { phone: 0 }, csv: '手机\n' + imported });
  await call('confirm');
  const normal = await request(phone);
  assert.deepEqual(await request(demoPhone(123)), normal);
  assert.deepEqual(await request(demoPhone(2)), normal);
  assert.deepEqual(await request(imported), normal);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent, 2);
  assert.equal((await call('limits')).sent, 2);
  const limited = () => assert.rejects(request(phone), { status: 429 });
  await limited();
  const now = Date.now();
  const start = quota(env).start;
  const seed = async (n, at) => {
    await db.write([
      ['DELETE FROM site_sms'],
      [
        `INSERT INTO site_sms SELECT key,?, '出口', ?, 1 FROM json_each(?)`,
        (await import('./sms.mjs')).digest('sms:' + phone),
        at,
        JSON.stringify(Array(n).fill(0)),
      ],
    ]);
  };
  await seed(5, now - 120000);
  await limited();
  await seed(10, start);
  await limited();
  await seed(1199, now);
  await request(demoPhone(2));
  await assert.rejects(request(demoPhone(3)), { status: 429 });
  await seed(3000, start);
  await assert.rejects(request(demoPhone(5)), { status: 429 });
  assert.equal((await call('limits')).sent, 3000);
  assert.equal(quota({ SMS_DAILY_LIMIT: '50' }).cap, 50);
});

test('五次错误使验证码失效，令牌不以明文落库，名册分页、详情限量与敏感操作审计', async (t) => {
  const { db, login, call, post } = await fixture(t);
  const { app } = await import('./app.mjs');
  const service = app(db, '', {});
  await login();
  const guest = (await call('guests')).find((g) => g.tail === '0002');
  const { code } = await call('code', { id: guest.id });
  const enter = (code) =>
    service.handle({
      method: 'POST',
      path: '/login',
      device: 'fixture',
      source: 'local',
      body: { phone: demoPhone(2), code },
    });
  for (let i = 0; i < 5; i++) assert.equal((await enter('000000')).status, 401);
  assert.equal((await enter(code)).status, 401);
  assert.equal((await db.read('SELECT failures FROM site_otp'))[0].failures, 5);
  const other = (await call('guests')).find((g) => g.tail === '0003');
  const { cookies } = await service.handle({
    method: 'POST',
    path: '/login',
    device: 'fixture',
    source: 'local',
    body: { phone: demoPhone(3), code: (await call('code', { id: other.id })).code },
  });
  const [saved] = await db.read('SELECT ticket,session FROM site_guests WHERE id=?', other.id);
  assert.notEqual(saved.session, cookies.session);
  assert.notEqual(saved.ticket, cookies.ticket);
  const read = (path, offset = 0) =>
    service.handle({ method: 'GET', device: 'fixture', session: cookies.session, path, offset });
  const csv =
    '手机,昵称\n' +
    Array.from({ length: 35 }, (_, i) => '13900001' + String(i).padStart(3, '0') + ',虚拟' + i).join('\n');
  await call('preview', { csv, columns: { phone: '手机', nickname: '昵称' } });
  await call('confirm');
  await db.write([
    [
      "INSERT INTO site_consents(guest,kind,version,agreed_at) SELECT id,'public','test','now' FROM site_guests WHERE phone LIKE '13900001%'",
    ],
  ]);
  const page = (await read('/guests')).body;
  assert.equal(page.people.length, 20);
  assert.equal(page.more, true);
  assert.equal(
    (await read('/guests', 20)).body.people.some((p) => p.id === page.people[0].id),
    false,
  );
  assert.deepEqual(Object.keys(page.people[0].profile), ['nickname', 'doing']);
  await db.write([['INSERT INTO site_detail_limits VALUES(?,?,60)', other.id, Date.now() + 600000]]);
  assert.equal((await read('/guests/' + guest.id)).status, 429);
  assert.equal((await call('limits')).paused.length, 1);
  assert.equal((await post('export', { password: '' })).status, 400);
  await call('export', { password: testPassword });
  assert.equal((await call('phone', { id: guest.id })).phone.slice(-4), '0002');
  await db.write([['INSERT INTO site_owner VALUES(?)', guest.id]]);
  assert.equal((await call('phone', { id: guest.id })).phone, '仅显示尾号');
  assert.deepEqual(
    (await call('history')).slice(0, 3).map((x) => x.action),
    ['查看来宾手机号', '查看来宾手机号', '导出签到名单'],
  );
});

test('升级只迁出 registration，不改昵称、长文或其他已有字段', async (t) => {
  const { db } = await fixture(t);
  const { additions } = await import('./schema.mjs');
  const [row] = await db.read('SELECT id FROM site_guests LIMIT 1');
  const keep = { nickname: '  甲「乙」 ', doing: '吴门\n'.repeat(280), extra: { v: 0 } };
  const registration = { agents: '虚拟', goal: '一起画画' };
  await db.write([
    ['UPDATE site_guests SET profile=? WHERE id=?', JSON.stringify({ ...keep, registration }), row.id],
  ]);
  for (let i = 0; i < 2; i++) await db.write(additions.map((sql) => [sql]));
  const [result] = await db.read(
    'SELECT profile,fields FROM site_guests JOIN site_registration ON guest=id WHERE id=?',
    row.id,
  );
  assert.deepEqual(JSON.parse(result.profile), keep);
  assert.deepEqual(JSON.parse(result.fields), registration);
});

test('活动前同出口 300 名新来宾三分钟内各自取码登录', { timeout: 180000 }, async (t) => {
  const { call, login, db, baseUrl } = await fixture(t);
  await login();
  const phones = Array.from({ length: 301 }, (_, i) => '13900004' + String(i).padStart(3, '0'));
  await call('preview', { columns: { phone: 0 }, csv: ['手机', ...phones].join('\n') });
  await call('confirm');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-09T11:00:00+08:00') });
  const start = performance.now();
  async function enter(phone) {
    const post = (path, body, cookie = '') =>
      fetch(baseUrl + '/api/site/' + path, {
        method: 'POST',
        headers: { Origin: baseUrl, Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const sent = await post('codes', { phone });
    assert.equal(sent.status, 200);
    await sent.json();
    const res = await post('login', { phone, code: '246810' }, sent.headers.get('set-cookie').split(';')[0]);
    await res.json();
    return res.status;
  }
  for (let i = 0; i < 300; i += 20) {
    assert.ok((await Promise.all(phones.slice(i, i + 20).map(enter))).every((s) => s === 200));
    t.mock.timers.tick(11000);
  }
  const [count] = await db.read(
    "SELECT COUNT(*) AS n,COUNT(DISTINCT source) AS sources FROM site_source_limits WHERE kind='bind'",
  );
  assert.equal(count.n, 300);
  assert.equal(count.sources, 1);
  assert.equal(await enter(phones[300]), 429);
  t.diagnostic('300/300，模拟时钟 165 秒，实际耗时 ' + Math.round(performance.now() - start) + ' ms');
});

test('官网和后台分进程写预览库，收起名帖等待短暂写锁释放', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { login, call, dir } = await fixture(t);
  await login();
  const { id } = (await call('guests')).find(p => p.visible);
  const writer = spawn(process.execPath, ['-e', `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec('BEGIN IMMEDIATE');
    console.log('locked');
    setTimeout(() => db.exec('COMMIT'), 150);
  `, join(dir, 'site.sqlite')]);
  await once(writer.stdout, 'data');
  await call('withdraw', { id });
  assert.equal((await call('guests')).find(p => p.id === id).visible, 0);
});

test('24 人样例可重导和清除，测试预填独立，60 张开场卡区分破冰与意外相遇', async t => {
  const { samples } = await import('./samples.mjs');
  const { matchTypes } = await import('./social.mjs');
  const { normalizePhone } = await import('./inputs.mjs');
  const {db}=await fixture(t);
  const [target]=await db.read("SELECT id,profile FROM site_guests WHERE profile->>'nickname'='示例7'");
  await assert.rejects(samples(db,'import','1234'));
  for(let round=0;round<2;round++) {
    await samples(db,'import',target.id);
    const people=await db.read("SELECT phone,appearance FROM site_guests WHERE phone LIKE 'demo:%'");
    assert.equal(people.length,24);
    assert.ok(people.every(p=>!normalizePhone(p.phone)));
    assert.ok(new Set(people.map(p=>p.appearance)).size>2);
    const cards=await db.read("SELECT * FROM site_matches WHERE version='sample-509'");
    assert.equal(cards.length,63);
    const types = cards.map(c=>JSON.parse(c.reason.slice(5))[0]);
    assert.ok(types.every(type=>matchTypes.includes(type)));
    const handpicked = cards.filter(c=>c.viewer!==target.id);
    const count = type => handpicked.filter(c=>JSON.parse(c.reason.slice(5))[0]===type).length;
    assert.equal(count('破冰'),8);
    assert.equal(count('意外相遇'),10);
    const mine=cards.filter(c=>c.viewer===target.id);
    assert.equal(mine.length,3);
    assert.ok(mine.some(c=>c.reason.includes('意外相遇')));
    assert.equal(new Set(mine.map(c=>JSON.parse(c.reason.slice(5))[0])).size,3);
  }
  await samples(db,'clear');
  assert.deepEqual(await db.read('SELECT id,profile FROM site_guests WHERE id=?',target.id),[target]);
  for(const table of ['demo','matches']) assert.equal((await db.read('SELECT * FROM site_'+table)).length,0);
  assert.equal((await db.read('SELECT count(*) n FROM site_guests'))[0].n,9);
});

test('自动收集只入待审，失败重试沿用对象键，按来源和内容去重，删除保留清理清单', async t => {
  const {collect,checkSpace}=await import('./collect-media.mjs');
  assert.throws(()=>checkSpace({bavail:5,bsize:1024**3},1),/5 GB/);
  checkSpace({bavail:6,bsize:1024**3},1);
  const {db,dir,env,call,login,content}=await fixture(t);
  await login();
  env.SITE_MEDIA_PUBLISH=join(dir,'fake.mjs');
  await writeFile(env.SITE_MEDIA_PUBLISH,`
    import {copyFile,stat} from 'node:fs/promises';
    export const calls=[];
    export async function publish(files) {
      calls.push(files.map(f=>!!f.listed));
      for(const f of files) {
        await copyFile(f.path, new URL('./'+f.objectKey.split('/')[1],import.meta.url));
        await f.onStored?.();
        await stat(new URL('./ready',import.meta.url));
      }
    }
  `);
  const path=new URL('./public/assets/img/hero-main.jpg',import.meta.url).pathname;
  const info=JSON.stringify({group:'虚拟筹备群',sender:'虚拟昵称',date:'2026-12-29',note:'内部备注'});
  const run=(id,file=path)=>collect(db,env,[file,'测试图',info,id]);
  await assert.rejects(run('first'),{code:'ENOENT'});
  const [pending]=await db.read("SELECT id FROM site_media_index WHERE source='first'");
  assert.deepEqual((await call('state')).leftovers,[{title:'测试图',keys:['uploads/'+pending.id+'.webp']}]);
  await writeFile(join(dir,'ready'),'');
  const {id}=await run('first');
  assert.equal(id,pending.id);
  for(const dup of [await run('other'),await run('first',join(dir,'ready'))])
    assert.deepEqual(dup,{status:'duplicate',id});
  const {data,revision,sources}=await call('state');
  assert.deepEqual((await call('state')).leftovers,[]);
  assert.deepEqual(await call('upload',await readFile(path)),{duplicate:true,id});
  assert.equal(sources[id].fresh,true);
  assert.deepEqual(await readFile(join(dir,'originals',sources[id].original)),await readFile(path));
  assert.equal(data.assets.at(-1).note,'内部备注');
  const read=async()=> (await fetch(content)).text();
  assert.ok(!(await read()).includes(id));
  const titles=Object.fromEntries(data.assets.map(a=>[a.id,a.title]));
  const saved=await call('edit',{revision,section:'media',value:{hero:[id],library:[id],titles,note:{id,text:'内部备注'}}});
  assert.equal(saved.sources[id].fresh,false);
  assert.ok((await read()).includes(id));
  assert.doesNotMatch(await read(),/虚拟筹备群|虚拟昵称|内部备注|first/);
  const deleted=await call('edit',{revision:saved.revision,section:'media',value:{hero:[],library:[],titles,remove:id}});
  assert.equal(deleted.leftovers[0].keys.length,2);
  const {calls}=await import(env.SITE_MEDIA_PUBLISH);
  assert.deepEqual(calls.slice(-2),[[true,true],[false,false]]);
  assert.ok(!(await read()).includes(id));
  assert.equal((await run('first')).status,'duplicate');
});
