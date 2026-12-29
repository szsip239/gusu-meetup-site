const $ = (selector) => document.querySelector(selector);
const main = $('main'),
  modal = $('dialog');
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren()});
const tabs = ['素材', '活动内容', '入口', '来宾与签到', '改动记录'];
const sections = {
  agenda: '议程',
  speakers: '嘉宾',
  guide: '到场须知',
  partners: '主办与协办',
  recap: '会后回看',
  entries: '入口',
};
const mapping = {
  phone: '手机号',
  nickname: '昵称',
  agents:'用过的 AI Agent',
  doing: '公司／学校、角色、近况',
  offer: '分享主题',
  goal:'参会诉求',
  soul:'描述自己的 soul',
  wechat:'微信号',
  want: '想认识谁',
  website: '网站',
};
const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (action, label, cls = '', disabled = false) =>
  `<button type="button" data-action="${action}" class="${cls}" ${disabled ? 'disabled' : ''}>${label}</button>`;
const field = (key, label, value = '', props = '') =>
  `<label>${label}<input name="${key}" value="${esc(value)}" ${props}></label>`;
const check = (name, label, on) =>
  `<label class="row"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`;
const stamp = (time) => new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const imageTypes = 'image/jpeg,image/png,image/webp';
let state,
  data,
  tab = 0,
  section = 'agenda',
  people,
  query = '',
  timer;
const url = (path) => '/media/' + esc(path);
const item = (id) => data.assets.find((a) => a.id === id);
function notice(msg) {
  clearTimeout(timer);
  $('output').textContent = msg;
  $('output').hidden = false;
  timer = setTimeout(() => ($('output').hidden = true), 3000);
}
async function request(path, body = {}) {
  const file = body instanceof File;
  const headers = { Authorization: 'Bearer ' + sessionStorage.token };
  if (file) headers['X-Title'] = encodeURIComponent(body.name.replace(/\.[^.]+$/, ''));
  const res = await fetch('/' + path, { method: 'POST', headers, body: file ? body : JSON.stringify(body) });
  const result = await res.json();
  if (res.status === 401 && path !== 'login') login();
  if (!res.ok || result.error) throw Error(result.error);
  return result;
}
async function run(fn) {
  try {
    await fn();
  } catch (error) {
    const box = $('dialog[open] .error') || $('.login .error');
    if (box) box.textContent = error.message;
    else notice(error.message);
  }
}
function login() {
  sessionStorage.removeItem('token');
  modal.close();
  $('aside').innerHTML = $('nav').innerHTML = '';
  main.innerHTML = `<section class="login"><form><h1>登录大会管理</h1>${field('actor', '操作人', '', 'required placeholder="填写称呼"')}${field('password', '后台口令', '', 'type="password" required')}<p class="error"></p><button class="primary">登录</button></form></section>`;
  $('form').onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      sessionStorage.token = (await request('login', Object.fromEntries(new FormData(e.target)))).token;
      await init();
    });
  };
}
async function init() {
  await navigate(0);
  $('aside').innerHTML =
    `<a href="${esc(state.site)}" target="_blank" rel="noopener">打开官网 ↗</a>${btn('logout', '退出', 'text')}`;
}
async function navigate(index) {
  tab = index;
  $('nav').innerHTML = tabs.map((t, i) => btn('tab:' + i, t, i === tab ? 'active' : '')).join('');
  if (tab === 0 || tab === 1 || tab === 2) {
    state = await request('state');
    data = state.data;
    $('header strong').textContent = state.preview ? '苏州站 / 大会管理 · 预览' : '苏州站 / 大会管理';
  }
  if (tab === 0) media();
  if (tab === 1 || tab === 2) editor(tab === 2 ? 'entries' : 'agenda');
  if (tab === 3) await guests();
  if (tab === 4) {
    const rows = await request('history');
    main.innerHTML =
      '<h1>改动记录</h1><section>' +
      (rows
        .map(
          (r) =>
            `<div class="line"><b>${esc(r.actor)}</b><span class="grow">${esc(r.action)}</span><small>${stamp(r.at)}</small></div>`,
        )
        .join('') || '暂无改动') +
      '</section>';
  }
}
function popup(title, html, submit, callback, extra = '') {
  modal.innerHTML = `<form><div class="bar"><h2>${esc(title)}</h2>${btn('close', '关闭', 'text')}</div>${html}<p class="error"></p><div class="actions">${extra}<button class="primary">${submit}</button></div></form>`;
  $('dialog form').onsubmit = (e) => {
    e.preventDefault();
    const button = e.submitter;
    button.disabled = true;
    run(async () => {
      try {
        await callback(Object.fromEntries(new FormData(e.target)));
      } finally {
        button.disabled = false;
      }
    });
  };
  modal.showModal();
}
function accept(result) {
  Object.assign(state, result);
  data = state.data;
  modal.close();
}
async function save(section, value) {
  accept(await request('edit', { revision: state.revision, section, value }));
  notice('已保存');
}
function rail(key, label) {
  const list = data[key];
  return `<section><h2>${label}<small>${list.length}</small></h2><div class="rail" id="${key}">${
    list
      .map((id, i) => {
        const a = item(id);
        return `<div class="tile">${btn('asset:' + id, `<img src="${url(a.thumb)}" alt="${esc(a.title)}"><b>${i + 1}</b>`, 'thumb')}<div class="bar"><span class="cut grow" title="${esc(a.title)}">${esc(a.title)}</span>${list.length === 1 ? '' : btn('move:' + key + ':' + i + ':-1', '<span aria-label="前移">←</span>', '', i === 0) + btn('move:' + key + ':' + i + ':1', '<span aria-label="后移">→</span>', '', i === list.length - 1)}</div></div>`;
      })
      .join('') || '<small>暂无上架素材</small>'
  }</div></section>`;
}
let freshOnly=false;
function sourceLabel(id) {
  const s=state.sources[id];
  return s ? `<small class="source">${s.fresh?'新收集 · ':''}${esc(s.group)} · ${esc(s.sender)} · ${esc(s.date)}</small>`:'';
}
function media() {
  const fresh=data.assets.filter(a=>state.sources[a.id]?.fresh);
  const visible=freshOnly?fresh:data.assets;
  const deleted=state.leftovers.map(a=>`<p><b>${esc(a.title)}</b><br>${a.keys.map(k=>'site/'+esc(k)).join('<br>')}</p>`).join('');
  const scrolls = ['hero', 'library'].map((key) => $('#' + key)?.scrollLeft || 0);
  main.innerHTML = `<div class="bar"><h1>素材管理</h1>${btn('upload', '＋ 上传素材', 'primary')}</div>${rail('hero', '首屏滚动栏')}${rail('library', '媒体库')}
  <section><div class="bar"><h2>${freshOnly?'新收集':'全部素材'}<small>${visible.length}</small></h2>
  ${btn('fresh',freshOnly?'全部素材':'新收集 · '+fresh.length,freshOnly?'primary':'')}</div>
  <div class="assets">${visible
    .slice()
    .reverse()
    .map((a) => {
      const labels = [data.hero.includes(a.id) && '首屏', data.library.includes(a.id) && '媒体库'].filter(Boolean);
      return btn(
        'asset:' + a.id,
        `<img src="${url(a.thumb)}" alt="" loading="lazy"><span class="cut">${esc(a.title)}</span><small>${a.src ? '影片 · ' : ''}${labels.join(' · ') || '不上架'}</small>${sourceLabel(a.id)}${a.note ? `<small class="note">${esc(a.note)}</small>` : ''}`,
      );
    })
    .join('')||'<small>暂无新收集素材</small>'}</div></section>
    ${deleted?`<section><details class="leftovers"><summary>已删除但桶里还在 · ${state.leftovers.length}</summary>${deleted}</details></section>`:''}`;
  ['hero', 'library'].forEach((key, i) => ($('#' + key).scrollLeft = scrolls[i]));
}
function mediaDraft() {
  return {
    hero: [...data.hero],
    library: [...data.library],
    titles: Object.fromEntries(data.assets.map((a) => [a.id, a.title])),
  };
}
async function changeMedia(value) {
  await save('media', value);
  media();
}
function editAsset(id, duplicate = false) {
  const a = item(id);
  popup(
    duplicate ? '这个素材已经有了' : '编辑素材',
    `${sourceLabel(id)}${state.sources[id]?.original ? `<a href="/media/originals/${esc(id)}" download>下载原文件</a>` : ''}${a.src ? `<video class="preview" controls playsinline src="${url(a.src)}" poster="${url(a.cover)}"></video>${field('cover', '更换封面', '', `type="file" accept="${imageTypes}"`)}` : `<img class="preview" src="${url(a.path)}" alt="">`}${field('title', '标题', a.title, 'required')}${field('note', '备注（仅后台）', a.note)}<div class="actions">${check('hero', '首屏滚动栏', data.hero.includes(id))}${check('library', '媒体库', data.library.includes(id))}</div><small>两项都不选即不上架</small>`,
    '保存',
    async (f) => {
      const draft = mediaDraft();
      draft.titles[id] = f.title;
      draft.note = { id, text: f.note.trim() };
      for (const key of ['hero', 'library']) {
        if (!f[key]) draft[key] = draft[key].filter((x) => x !== id);
        else if (!draft[key].includes(id)) draft[key].push(id);
      }
      if (f.cover?.size) draft.cover = { id, ...pickImage(await request('picture', f.cover)) };
      await changeMedia(draft);
    },
    btn('delete:' + id, state.sources[id]?.fresh?'不要':'删除', 'danger'),
  );
}
const pickImage = ({ path, thumb }) => ({ path, thumb });
const guide = ['交通', '签到台', '会场平面图', '洗手间', 'Wi-Fi', '停车', '现场联系人'];
const entryLabels = { city: '进城', game: '游戏广场', photo: '打卡拍照', sharePhoto: '分享照' };
let draft;
function editor(key) {
  section = key;
  draft = structuredClone(data[key]);
  renderEditor();
}
function renderEditor() {
  const key = section;
  const input = (path, label, props = '') => field(path, label, read(path), props);
  const list = (title, path, fields) =>
    `<section><div class="bar"><h2>${title}</h2>${btn('append:' + path, '＋ 添加')}</div>${read(path)
      .map((row, i) => {
        const root = path ? path + '.' + i : String(i);
        return `<div class="line"><div class="grow stack">${fields(row, root)}</div>${btn('remove:' + path + ':' + i, '移除', 'text danger')}</div>`;
      })
      .join('')}</section>`;
  function picture(path, label) {
    return `<div class="row">${read(path) ? `<img src="${url(read(path))}" alt="">${btn('clear:' + path, '清除', 'text')}` : ''}<label class="grow">${label}<input type="file" accept="${imageTypes}${label === 'Logo' ? ',image/svg+xml' : ''}" data-picture="${path}"></label></div>`;
  }
  let html;
  if (key === 'agenda')
    html = list(
      '议程',
      '',
      (a, p) =>
        `<div class="line agenda"><input class="time" aria-label="时间" name="${p}.0" value="${esc(a[0])}" placeholder="时间"><input class="grow" aria-label="议程" name="${p}.1" value="${esc(a[1])}" placeholder="议程">${check(p + '.2', '重点', a[2])}</div>`,
    );
  if (key === 'speakers')
    html = list(
      '嘉宾',
      '',
      (a, p) =>
        `<div class="grid">${input(p + '.name', '姓名')}<label>分享类型<select name="${p}.role"><option>主题</option><option ${a.role === '闪电' ? 'selected' : ''}>闪电</option></select></label></div>${input(p + '.intro', '介绍')}${picture(p + '.avatar', '头像')}`,
    );
  if (key === 'guide')
    html =
      '<section class="stack">' +
      guide.map((label, i) => input(String(i), label, 'placeholder="待公布"')).join('') +
      '</section>';
  if (key === 'partners')
    html = ['主办', '协办']
      .map((title, i) =>
        list(title, String(i), (a, p) => input(p + '.name', '单位名称') + picture(p + '.logo', 'Logo')),
      )
      .join('');
  if (key === 'recap')
    html =
      '<p class="space">请取得讲者同意后再发布。</p>' +
      ['slides', 'videos']
        .map((k, i) =>
          list(
            i ? '录像' : '讲稿',
            k,
            (a, p) => input(p + '.title', '标题') + input(p + '.url', '网址', 'placeholder="https://"'),
          ),
        )
        .join('');
  if (key === 'entries')
    html =
      '<section class="stack">' +
      Object.entries(entryLabels)
        .map(([k, v]) => input(k, v, 'placeholder="即将开放"'))
        .join('') +
      '</section>';
  main.innerHTML = `<div class="bar"><h1>${tabs[tab]}</h1>${btn('save', '保存并发布', 'primary')}</div>${
    tab === 1
      ? `<div class="actions space">${Object.keys(sections)
          .filter((k) => k !== 'entries')
          .map((k) => btn('section:' + k, sections[k], key === k ? 'primary' : ''))
          .join('')}</div>`
      : ''
  }${html}`;
}
function read(path) {
  return path ? path.split('.').reduce((value, k) => value[k], draft) : draft;
}
function write(path, value) {
  const parts = path.split('.');
  const k = parts.pop();
  read(parts.join('.'))[k] = value;
}
main.oninput = (e) => {
  const el = e.target;
  if (tab === 3 && el.id === 'search') {
    query = el.value;
    showPeople();
  }
  if ((tab === 1 || tab === 2) && el.name && !el.closest('form'))
    write(el.name, el.type === 'checkbox' ? el.checked : el.value.trim());
};
async function logoPng(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = Math.round((960 * img.naturalHeight) / img.naturalWidth);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new File([blob], 'logo.png', { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(img.src);
  }
}
main.onchange = (e) => {
  const el = e.target;
  if (el.dataset.picture && el.files.length)
    run(async () => {
      const button = $('[data-action="save"]');
      button.disabled = true;
      try {
        const file = el.files[0];
        const convert = section === 'partners' && file.type === 'image/svg+xml';
        const pic = await request('picture', convert ? await logoPng(file) : file);
        if (!el.isConnected) return;
        write(el.dataset.picture, pic.path);
        renderEditor();
      } finally {
        button.disabled = false;
      }
    });
};
async function guests() {
  people = await request('guests');
  const {cap,sent,paused}=await request('limits');
  main.innerHTML = `<div class="bar"><h1>来宾与签到</h1><div class="actions">${btn('export', '导出签到')}${btn('import', '导入 CSV')}${btn('add', '＋ 添加', 'primary')}</div></div><div class="stats">${[
    ['报名', people.length],
    ['已签到', people.filter((p) => p.checked).length],
    ['已公开', people.filter((p) => p.visible).length],
  ]
    .map(([label, n]) => `<section>${label}<b>${n}</b></section>`)
    .join(
      '',
    )}</div><section>今日短信 ${sent} / ${cap}${sent>=cap?' · 已停发，请生成一次性验证码':''}
  ${paused.map(p=>`<p>尾号 ${p.tail} · 详情查看暂停至 ${stamp(p.until_ms)}</p>`).join('')}</section><section><input type="search"  id="search" placeholder="昵称或手机后四位" value="${esc(query)}"><div id="people"></div></section>`;
  showPeople();
}
function showPeople() {
  $('#people').innerHTML =
    people
      .filter((p) => p.tail === query || p.name.toLowerCase().includes(query.trim().toLowerCase()))
      .map(
        (p) =>
          `<div class="line"><div class="grow"><b>${esc(p.name) || '未填写昵称'}</b> · ${btn('phone:'+p.id,'•••• '+p.tail,'text')}<br><small>${p.checked ? '签到 ' + stamp(p.checked) : '未签到'} · ${p.visible ? '已公开' : '未公开'} · ${p.bound ? '已绑定' : '未绑定'}</small></div><div class="actions">${btn('code:'+p.id,'生成一次性验证码')}${p.checked ? '' : btn('checkin:' + p.id, '代为签到')}${p.visible ? btn('withdraw:' + p.id, '收起名帖') : ''}${p.bound ? btn('unbind:' + p.id, '解除绑定', 'danger') : ''}</div></div>`,
      )
      .join('') || '<p class="space">没有匹配的来宾</p>';
}
const csvRow = (values) => values.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(',');
function exportList(records) {
  const rows = records
    .filter((p) => p.checked)
    .map((p) => csvRow([/^[=+@\-\t\r]/.test(p.name) ? "'" + p.name : p.name, p.tail, stamp(p.checked)]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob(['\ufeff昵称,手机后四位,签到时间（苏州）\r\n' + rows.join('\r\n')], { type: 'text/csv' }),
  );
  a.download = '苏州站签到.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}
function imports() {
  popup(
    '导入报名表',
    field('file', 'CSV 文件', '', 'type="file" accept=".csv,text/csv" required') +
      '<div class="grid" id="mapping"></div>',
    '预览',
    async ({ file, ...selected }) => {
      const columns = Object.fromEntries(Object.entries(selected).map(([key, index]) => [key, Number(index)]));
      const { count, skipped, errors, warnings, supplements } = await request('preview', { columns });
      const summary = `<div class="stack"><b>新增 ${count} 人</b>${supplements?`<span>补录报名资料 ${supplements} 人（不改个人资料）</span>`:''}<span>已在库里，跳过 ${skipped} 人</span><span>问题行 ${errors.length} 条</span></div>`;
      const lines = (rows, cls) =>
        rows.length ? `<div class="issues ${cls}">${rows.map((msg) => `<p>${esc(msg)}</p>`).join('')}</div>` : '';
      popup(
        '导入预览',
        summary + lines(errors, 'error-list') + lines(warnings, 'muted'),
        count+supplements ? '确认导入 ' + (count+supplements) + ' 人' : '完成',
        async () => {
          if (count+supplements) {
            const result = await request('confirm');
            query = '';
            await guests();
            notice('已导入 ' + (result.count+result.supplements) + ' 人');
          }
          modal.close();
        },
        btn('import', '重新选择'),
      );
    },
  );
  const submit = $('dialog .primary');
  submit.disabled = true;
  $('dialog input[type=file]').onchange = (e) =>
    run(async () => {
      const [file] = e.target.files;
      submit.disabled = true;
      $('#mapping').innerHTML = '';
      $('dialog .error').textContent = '';
      if (!file) return;
      const { heading, guesses } = await request('columns', file);
      $('#mapping').innerHTML = Object.entries(mapping)
        .map(([key, label]) => {
          const options = heading
            .map(
              (name, i) =>
                `<option value="${i}" ${guesses[key] === i ? 'selected' : ''}>${esc(name || '第 ' + (i + 1) + ' 列')}</option>`,
            )
            .join('');
          return `<label>${label}<select name="${key}" ${key === 'phone' ? 'required' : ''}>${key === 'phone' ? '<option value="">请选择</option>' : '<option value="-1">不导入</option>'}${options}</select></label>`;
        })
        .join('');
      submit.disabled = false;
    });
}
function add() {
  popup(
    '添加来宾',
    field('phone', '手机号', '', 'type="tel" required') + field('nickname', '昵称', '', 'required'),
    '添加',
    async (f) => {
      await request('add', {
        csv: '手机号,昵称\n' + csvRow([f.phone, f.nickname]),
        columns: { phone: '手机号', nickname: '昵称' },
      });
      modal.close();
      query = '';
      await guests();
    },
  );
}
function uploadDialog() {
  popup(
    '上传素材',
    field(
      'file',
      '图片或视频',
      '',
      'type="file" required accept="' + imageTypes + ',video/mp4,video/quicktime,.mov"',
    ) + '<small>JPG、PNG、WebP、MP4、MOV · 上限 600 MB</small>',
    '上传',
    async ({ file }) => {
      if (file.size > 600 * 1024 * 1024) throw Error('单个文件不能超过 600 MB。');
      const submit = $('dialog .primary');
      submit.textContent = '正在上传…';
      const progress = document.createElement('p');
      progress.setAttribute('role', 'status');
      submit.parentElement.before(progress);
      const started = Date.now();
      const timer = setInterval(() => {
        const video = /\.(mov|mp4)$/i.test(file.name);
        progress.textContent =
          (video ? '正在上传并转码，请保持页面打开' : '正在处理图片') +
          ' · ' +
          Math.floor((Date.now() - started) / 1000) +
          ' 秒';
      }, 1000);
      try {
        const result = await request('upload', file);
        accept(result.duplicate ? await request('state') : result);
        freshOnly=false;
        media();
        editAsset(result.duplicate ? result.id : data.assets.at(-1).id, result.duplicate);
      } finally {
        clearInterval(timer);
        progress.remove();
        submit.textContent = '上传';
      }
    },
  );
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-action]');
  if (!button) return;
  const [action, key, index, step] = button.dataset.action.split(':');
  run(async () => {
    switch (action) {
      case 'tab':
        return navigate(Number(key));
      case 'logout':
        await request('logout');
        return login();
      case 'close':
        return modal.close();
      case 'fresh':
        freshOnly=!freshOnly;
        return media();
      case 'upload':
        return uploadDialog();
      case 'asset':
        return editAsset(key);
      case 'delete': {
        if (!confirm('确认删除「' + item(key).title + '」并从所有位置下架？')) return;
        const d = mediaDraft();
        d.remove = key;
        for (const k of ['hero', 'library']) d[k] = d[k].filter((x) => x !== key);
        return changeMedia(d);
      }
      case 'move': {
        const d = mediaDraft(),
          i = Number(index),
          j = i + Number(step);
        [d[key][i], d[key][j]] = [d[key][j], d[key][i]];
        return changeMedia(d);
      }
      case 'section':
        return editor(key);
      case 'save':
        await save(section, draft);
        return editor(section);
      case 'append':
        read(key).push(section === 'agenda' ? ['', ''] : section === 'speakers' ? { role: '主题', name: '' } : {});
        return renderEditor();
      case 'remove':
        if (confirm('移除本项？保存后生效。')) read(key).splice(Number(index), 1);
        return renderEditor();
      case 'clear':
        write(key, '');
        return renderEditor();
      case 'code': {
        const person=people.find(p=>p.id===key);
        if (!confirm('已核对手机尾号 '+person.tail+' 的来宾身份？')) return;
        const {code}=await request('code',{id:key});
        return popup('一次性验证码 · 尾号 '+person.tail,'<h1>'+code+'</h1><p>5 分钟内有效，仅限本人使用一次。</p>','完成',()=>{modal.close();modal.innerHTML='';});
      }
      case 'import':
        return imports();
      case 'phone':{
        const {phone}=await request('phone',{id:key});
        return popup('查看手机号','<h2>'+esc(phone)+'</h2>','关闭',()=>modal.close());
      }
      case 'export':
        return popup('导出签到名单',field('password','再次输入后台口令','','type="password" required'),'确认导出',async body=>{
          exportList(await request('export',body));modal.close();
        });
      case 'add':
        return add();
      default:
        if (confirm(button.textContent + ' · ' + people.find((p) => p.id === key).name + '？')) {
          await request(action, { id: key });
          await guests();
        }
    }
  });
});
if (sessionStorage.token) run(init);
else login();
