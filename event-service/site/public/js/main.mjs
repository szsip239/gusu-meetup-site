// 官网入口模块：挂载渲染、事件委派、微信返回键与软键盘适配、首屏外图片延后加载与折叠屏锚定保位

import { graphemeLength, icFriends, icHome, icMe, paintSuzhouDots, resolveBotImage, sliceGraphemes } from './art.mjs';
import { CONFIG, safeEntryUrl } from './config.mjs';
import { applyPublication, EVENT_INFO, GALLERY, HERO_SLIDES, VIDEOS } from './content.mjs';
import { renderSheet } from './sheets.mjs';
import { createStore } from './state.mjs';
import { renderFriends } from './views-friends.mjs';
import { renderHome } from './views-home.mjs';
import { renderMe } from './views-me.mjs';

const $ = sel => document.querySelector(sel);
const dlg = $('#dlg');
const sh = $('#sh');
const viewEl = $('#v');
const tabsEl = $('#tabs');

// 底部三栏 HTML（已登录且已生成真图时，「我的」图标显示本人 Bot 头像）
function tabButtonsHtml(activeTab, guest) {
  const isLogin = Boolean(guest);
  const c = t => (activeTab === t ? ' aria-current="page"' : '');
  return `<button type="button" data-go="home"${c('home')}><span class="tic">${icHome(activeTab === 'home')}</span><span class="tl">首页</span><span class="tdots" aria-hidden="true"><i></i><i></i><i></i></span></button>
  <button type="button" data-go="friends"${c('friends')}><span class="tic">${icFriends(activeTab === 'friends')}</span><span class="tl">交朋友</span><span class="tdots" aria-hidden="true"><i></i><i></i><i></i></span></button>
  <button type="button" data-go="me"${c('me')} aria-label="我的，${isLogin ? '已登录' : '未登录'}"><span class="tic">${icMe(activeTab === 'me', guest)}</span><span class="tl">我的</span><span class="tdots" aria-hidden="true"><i></i><i></i><i></i></span></button>`;
}

// 轻量提示条
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  (dlg.open ? dlg : document.body).append(t);
  t.textContent = msg;
  requestAnimationFrame(() => t.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2400);
}

// 折叠屏开合按卡片锚定保位（沿用定稿机制）
let anchorState = { id: null, offset: 0, atTop: true };
let lastW = window.innerWidth;
let lockAnchorUntil = 0;
let resizeT = null;

function captureAnchor() {
  if (dlg.open || Date.now() < lockAnchorUntil) return;
  if (window.scrollY < 32) {
    anchorState = { id: null, offset: 0, atTop: true };
    return;
  }
  const nodes = [...document.querySelectorAll('[data-anchor]')];
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.bottom > 48) {
      anchorState = { id: el.dataset.anchor, offset: Math.max(-r.height * 0.55, Math.min(r.top, 90)), atTop: false };
      return;
    }
  }
}

function restoreAnchor() {
  if (anchorState.atTop || !anchorState.id) return;
  const el = document.querySelector(`[data-anchor="${anchorState.id}"]`);
  if (!el) return;
  const targetY = Math.max(0, Math.round(window.scrollY + el.getBoundingClientRect().top - anchorState.offset));
  window.scrollTo({ top: targetY, behavior: 'instant' });
}

addEventListener('scroll', () => {
  if (Date.now() >= lockAnchorUntil) captureAnchor();
}, { passive: true });

addEventListener('resize', () => {
  const nw = window.innerWidth;
  if (Math.abs(nw - lastW) >= 20) {
    lastW = nw;
    lockAnchorUntil = Date.now() + 460;
    clearTimeout(resizeT);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      restoreAnchor();
      resizeT = setTimeout(restoreAnchor, 120);
    }));
  }
});

// 微信/移动端软键盘避让：监听 visualViewport 变化，保证浮层内确认按钮不被键盘遮挡
function syncVisualViewport() {
  if (!window.visualViewport) return;
  const h = Math.round(window.visualViewport.height);
  document.documentElement.style.setProperty('--vv-h', `${Math.max(240, h - 24)}px`);
}
if (window.visualViewport) {
  syncVisualViewport();
  window.visualViewport.addEventListener('resize', syncVisualViewport);
}

// 浮层管理（支持微信/安卓实体返回键关弹层，不误退网站）
let closeTimer = null;
let curSheet = null;
let curSheetExtra = {};
let sheetPushedHistory = false;
let closingByPop = false;
let afterLogin = null;
let openerSelector = null;

// draw 会替换整页节点，同一个操作也可能同时出现在推荐卡和普通名帖上。
function controlSelector(el) {
  if (el.id) return '#' + CSS.escape(el.id);
  const data = el.getAttributeNames().filter(name => name.startsWith('data-'));
  const cls = el.classList[0] ? '.' + CSS.escape(el.classList[0]) : '';
  return el.localName + cls + data.map(name => `[${name}="${CSS.escape(el.getAttribute(name))}"]`).join('');
}

function updateSheetPart(root, html) {
  const active = document.activeElement;
  const selector = root.contains(active) && controlSelector(active);
  root.innerHTML = html;
  if (dlg.open && (selector || !dlg.contains(document.activeElement))) {
    const next = selector && root.querySelector(selector);
    (next && !next.disabled ? next : sh.querySelector('.x')).focus({ preventScroll: true });
  }
}

function setSheetContent({ title, body }) {
  updateSheetPart(sh, `<div class="sh"><div class="sh-head">${title}<button type="button" class="x" data-do="close" aria-label="关闭"><i>×</i></button></div><div class="sh-body">${body}</div></div>`);
}

function renderCurrentSheet() {
  if (!curSheet) return;
  const content = renderSheet(curSheet, store.state, curSheetExtra) || { title: '', body: '' };
  setSheetContent(content);
}

function openSheet(key, extra = {}) {
  captureAnchor();
  clearTimeout(closeTimer);
  resetPull();
  const wasOpen = dlg.open;
  curSheet = key;
  curSheetExtra = extra;
  if (key !== 'login') store.state.loginError = '';
  if (key !== 'profile') store.state.profileError = '';
  renderCurrentSheet();
  if (!wasOpen) {
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else { dlg.classList.add('dlg-fallback'); dlg.setAttribute('open', ''); }
    sh.querySelector('.x').focus({ preventScroll: true });
    // 压入一条轻量历史记录，供微信/浏览器返回键关闭浮层
    if (!sheetPushedHistory) {
      history.pushState({ gusuSheet: key, tab: store.state.tab }, '', location.href);
      sheetPushedHistory = true;
    }
  }
  const body = sh.querySelector('.sh-body');
  if (body) body.scrollTop = 0;
  requestAnimationFrame(() => dlg.classList.add('open-anim'));
}

// Chrome 底部起滑可能只把手势交给背景，其余区域保留原生滚动。
let swipe;
sh.addEventListener('touchstart', e => {
  swipe = null;
  const body = e.target.closest('.sh-body');
  if (!body || e.touches.length !== 1 || body.scrollHeight <= body.clientHeight) return;
  if (e.target.matches('textarea') && e.target.scrollHeight > e.target.clientHeight) return;
  const { clientX: x, clientY: y } = e.touches[0];
  if (body.getBoundingClientRect().bottom - y <= 96) swipe = { body, x, y, top: body.scrollTop };
}, { passive: true });

function trackBody(point) {
  const { body, x, y, top } = swipe;
  const dy = y - point.clientY;
  if (Math.abs(dy) <= Math.abs(x - point.clientX)) return false;
  body.scrollTop = top + dy;
  return true;
}

// Chrome 在原生滚动接手前只发 pointermove，接手后只发 touchmove。
sh.addEventListener('pointermove', e => {
  if (swipe && e.pointerType === 'touch') trackBody(e);
});
sh.addEventListener('touchmove', e => {
  if (swipe && trackBody(e.touches[0]) && e.cancelable) e.preventDefault();
}, { passive: false });
sh.addEventListener('touchend', () => { swipe = null; });
sh.addEventListener('touchcancel', () => { swipe = null; });

let pull;
function resetPull() {
  pull = null;
  dlg.classList.remove('dragging');
  dlg.style.transform = '';
  dlg.style.height = '';
}

sh.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0 || !e.target.closest('.sh-head') || e.target.closest('button,a')) return;
  sh.setPointerCapture(e.pointerId);
  pull = { id: e.pointerId, start: e.clientY, samples: [e] };
});

sh.addEventListener('pointermove', e => {
  if (pull?.id !== e.pointerId) return;
  const dy = Math.max(0, e.clientY - pull.start);
  pull.samples.push(e);
  while (pull.samples.length > 1 && e.timeStamp - pull.samples[0].timeStamp > 100) pull.samples.shift();
  if (!reduced.matches) {
    dlg.classList.add('dragging');
    dlg.style.transform = 'translateY(' + dy + 'px)';
  }
});

sh.addEventListener('pointerup', e => {
  if (pull?.id !== e.pointerId) return;
  const dy = e.clientY - pull.start;
  const recent = pull.samples[0];
  const fast = dy >= 28 && e.clientY - recent.clientY > 0.65 * (e.timeStamp - recent.timeStamp);
  if (dy >= dlg.offsetHeight / 4 || fast) closeDlg({ pulled: true });
  else resetPull();
});

sh.addEventListener('lostpointercapture', e => {
  if (pull?.id === e.pointerId) resetPull();
});

function closeDlg({ fromPop = false, pulled = false } = {}) {
  if (!dlg.open) return;
  swipe = null;
  const height = dlg.offsetHeight;
  resetPull();
  const video = sh.querySelector('video');
  if (video) {
    dlg.style.height = height + 'px';
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    // Chromium 仅移除 src 后仍保留旧 currentSrc。
    video.srcObject = new MediaStream();
    setTimeout(() => { video.srcObject = null; }, 0);
    video.remove();
  }
  dlg.classList.remove('open-anim');
  if (pulled && !reduced.matches) dlg.style.transform = 'translateY(100%)';
  const ms = reduced.matches ? 0 : 180;
  clearTimeout(closeTimer);
  const shouldPop = !fromPop && sheetPushedHistory;
  if (fromPop) sheetPushedHistory = false;
  closeTimer = setTimeout(() => {
    if (!dlg.open) return;
    curSheet = null;
    curSheetExtra = {};
    if (typeof dlg.close === 'function') dlg.close();
    else dlg.removeAttribute('open');
    resetPull();
    viewEl.querySelector(openerSelector)?.focus({ preventScroll: true });
    if (shouldPop && sheetPushedHistory) {
      sheetPushedHistory = false;
      closingByPop = true;
      history.back();
    }
  }, ms);
}

window.addEventListener('popstate', () => {
  if (closingByPop) {
    closingByPop = false;
    return;
  }
  if (dlg.open) {
    closeDlg({ fromPop: true });
    return;
  }
  const tab = new URLSearchParams(location.hash.slice(1)).get('tab');
  if (['home', 'friends', 'me'].includes(tab) && tab !== store.state.tab) {
    go(tab);
  }
});

window.addEventListener('hashchange', () => {
  const tab = new URLSearchParams(location.hash.slice(1)).get('tab');
  if (['home', 'friends', 'me'].includes(tab) && tab !== store.state.tab) {
    go(tab);
  }
});

dlg.addEventListener('cancel', e => {
  e.preventDefault();
  closeDlg();
});

function stepPhoto(delta) {
  if (curSheet !== 'galleryView' || GALLERY.length < 2) return;
  curSheetExtra.index = (curSheetExtra.index + delta + GALLERY.length) % GALLERY.length;
  renderCurrentSheet();
}

sh.addEventListener('pointerdown', e => {
  const photo = e.target.closest('.gallery-shot');
  if (!photo || !e.isPrimary) return;
  photo.setPointerCapture(e.pointerId);
  photo.onpointerup = end => {
    const dx = end.clientX - e.clientX;
    if (Math.abs(dx) > Math.max(36, Math.abs(end.clientY - e.clientY))) stepPhoto(dx < 0 ? 1 : -1);
  };
});

document.addEventListener('keydown', e => {
  if (!dlg.open) return;
  if (e.key === 'Escape' && dlg.classList.contains('dlg-fallback')) return closeDlg();
  if (curSheet === 'galleryView' && ['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    return stepPhoto(e.key === 'ArrowRight' ? 1 : -1);
  }
  if (e.key !== 'Tab') return;
  const controls = [...sh.querySelectorAll('button, input, textarea, select, a[href], video[controls], [tabindex]')]
    .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!dlg.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
});

dlg.addEventListener('close', () => {
  dlg.classList.remove('open-anim');
  curSheet = null;
  curSheetExtra = {};
  sh.innerHTML = '';
  afterLogin = null;
});

// 首屏轮播控制（单图时不启定时器）
let heroTimer = null;
let heroIdx = 0;

function stopHero() {
  if (heroTimer) {
    clearInterval(heroTimer);
    heroTimer = null;
  }
}

function syncDots(idx) {
  heroIdx = idx;
  const box = $('#hdots');
  if (box) [...box.children].forEach((b, i) => (i === idx ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  const ov = $('#heroOv');
  if (ov) ov.classList.toggle('is-hidden', !!HERO_SLIDES[idx]?.hasTitle);
}

function goSlide(idx) {
  const tr = $('#htrack');
  if (!tr || HERO_SLIDES.length <= 1) return;
  const n = (idx + HERO_SLIDES.length) % HERO_SLIDES.length;
  loadSlide(tr.children[n]);
  tr.scrollTo({ left: n * tr.clientWidth, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}

function loadSlide(slide) {
  const image = slide.querySelector('img[data-next]');
  if (!image) return;
  image.src = image.dataset.next;
  delete image.dataset.next;
}

function initHero(previousPath) {
  stopHero();
  const tr = $('#htrack');
  if (!tr) return;
  for (const img of tr.querySelectorAll('.slide img')) {
    const fit = () => {
      if (img.naturalHeight > img.naturalWidth) {
        img.parentElement.classList.add('portrait');
        img.parentElement.style.setProperty('--backdrop', 'url(' + JSON.stringify(img.currentSrc || img.src) + ')');
      }
    };
    if (img.src && img.complete) fit();
    else img.addEventListener('load', fit, {once:true});
  }
  if (HERO_SLIDES.length <= 1) return;
  const first = tr.querySelector('img');
  const next = () => loadSlide(tr.children[1]);
  if (first.complete) next();
  else first.addEventListener('load', next, { once: true });
  const previous = HERO_SLIDES.findIndex(s => s.path === previousPath);
  if (previous > 0) tr.scrollLeft = previous * tr.clientWidth;
  function syncPosition() {
    if (!tr.clientWidth) return;
    const index = Math.round(tr.scrollLeft / tr.clientWidth);
    const current = Math.max(0, Math.min(index, HERO_SLIDES.length - 1));
    if (current) loadSlide(tr.children[current]);
    syncDots(current);
  }
  syncPosition();
  tr.addEventListener('scroll', syncPosition, { passive: true });
  tr.addEventListener('scrollend', syncPosition);
  tr.addEventListener('touchstart',stopHero,{passive:true});
  tr.addEventListener('touchend',auto,{passive:true});
  tr.addEventListener('touchcancel',auto,{passive:true});
  function auto(){
    stopHero();
    if (!matchMedia('(prefers-reduced-motion:reduce)').matches) heroTimer=setInterval(()=>goSlide(heroIdx+1),5500);
  }
  auto();

}

// 首屏外卡片显现 + 延迟图片激活（确保首次进入首页不拉取首屏外大图，严格控制在 600 KB 内）
let revObs = null;
let imgObs = null;

function hydrateImg(img) {
  const target = img.dataset.src;
  if (!target) return;
  img.src = target;
  delete img.dataset.src;
}

function initRevealAndLazy() {
  revObs?.disconnect();
  imgObs?.disconnect();
  revObs = null;
  imgObs = null;

  const revealEls = [...document.querySelectorAll('.reveal')];
  const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
  if (revealEls.length) {
    if (reduced || !('IntersectionObserver' in window)) {
      revealEls.forEach(el => el.classList.add('in'));
    } else {
      revObs = new IntersectionObserver(entries => {
        entries.forEach(en => {
          if (en.isIntersecting) {
            en.target.classList.add('in');
            revObs.unobserve(en.target);
          }
        });
      }, { rootMargin: '0px 0px -20px 0px', threshold: 0.05 });
      revealEls.forEach(el => revObs.observe(el));
    }
  }

  const lazyImgs = [...document.querySelectorAll('img[data-src]')];
  if (lazyImgs.length) {
    if (!('IntersectionObserver' in window)) {
      lazyImgs.forEach(hydrateImg);
    } else {
      imgObs = new IntersectionObserver(entries => {
        entries.forEach(en => {
          if (en.isIntersecting) {
            hydrateImg(en.target);
            imgObs.unobserve(en.target);
          }
        });
      }, { rootMargin: '160px 0px', threshold: 0.01 });
      lazyImgs.forEach(img => imgObs.observe(img));
    }
  }
}

// 初始化状态仓库
const store = createStore({
  baseUrl: new URL('./', location.href),
  onPeerBot(id, bot) {
    for (const el of viewEl.querySelectorAll(`[data-person="${id}"]`)) {
      const card = el.closest('.row, .tie, .ex-row');
      card.querySelector('img').src = resolveBotImage(bot, id, card.matches('.tie') ? 'full' : 'avatar');
    }
    if (curSheet === 'person' && curSheetExtra.personId === id) renderCurrentSheet();
  },
  onChange: () => {
    draw();
    if (dlg.open && curSheet === 'matched' && !store.state.guest?.consents.public.enabled) return closeDlg();
    if (dlg.open && ['profile','person'].includes(curSheet) && !store.state.guest) {
      sh.replaceChildren();
      return closeDlg();
    }
    if (dlg.open && curSheet && !['profile','login','player'].includes(curSheet)) {
      renderCurrentSheet();
    }
  },
  onToast: toast,
  onContent: scheduleContent,
  async onDetail() {
    if (!dlg.open || curSheet !== 'person') return;
    const extra = curSheetExtra;
    extra.person = await store.detail(extra.personId);
    if (curSheetExtra === extra) renderCurrentSheet();
  },
});

let version;
let scheduled;
async function refreshContent() {
  const headers = version ? { 'If-None-Match': version } : {};
  let response;
  try {
    response = await fetch(new URL('./api/site/content', location.href), { headers, cache: 'no-cache' });
    if (response.status === 304 || (response.ok && response.headers.get('ETag') === version)) {
      return store.contentStatus(true);
    }
    if (!response.ok) return store.contentStatus(false);
    applyPublication(await response.json());
    store.contentStatus(true);
  } catch {
    return store.contentStatus(false);
  }
  version = response.headers.get('ETag');
  if (store.state.tab === 'home' || store.state.tab === 'me') draw();
  if (dlg.open && curSheet === 'player' && curSheetExtra.item &&
      ![...HERO_SLIDES, ...VIDEOS].some(v => v.src === curSheetExtra.item.src)) {
    curSheetExtra = {};
    closeDlg();
    dlg.addEventListener('close', () => toast('影片已下架'), { once:true });
  }
  if (dlg.open && ['galleryView','agenda','guests','go','scroll','game','photo','share','slides','recordings','videos','gallery'].includes(curSheet)) renderCurrentSheet();
}

function scheduleContent() {
  if (scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = null;
    refreshContent();
  }, Math.random() * 1500);
}

function go(tab) {
  scheduleContent();
  clearTimeout(store.state.signHoldTimer);
  store.state.signHold = false;
  store.state.tab = tab;
  anchorState = { id: null, offset: 0, atTop: true };
  if (tab === 'friends' || tab === 'me') {
    store.refreshActive();
  }
  draw();
  window.scrollTo(0, 0);
}

// 切回前台时自动取最新数据（节流 1 秒，不增加轮询）
let lastFgRefresh = 0;
function onReturnForeground() {
  if (document.visibilityState === 'hidden') return;
  const now = Date.now();
  if (now - lastFgRefresh < 1000) return;
  lastFgRefresh = now;
  scheduleContent();
  store.refreshActive();
}
document.addEventListener('visibilitychange', onReturnForeground);
window.addEventListener('focus', onReturnForeground);

// 三张牌各翻半秒，白字各停 1.5 秒，学字停 4 秒。
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const cycle = 8500;
let boardTime = 0;
let boardObserver;
let leaves = [];
function pauseBoard() {
  if (!leaves.length) return;
  boardTime = leaves[0].currentTime % cycle;
  for (const leaf of leaves) leaf.pause();
}

function initBoard() {
  const board = $('.learn-board');
  if (!board || reduced.matches || !window.IntersectionObserver || !board.animate) return;
  const frame = (ms, angle, zIndex) => ({offset:ms/cycle, transform:`rotateX(${angle}deg)`, zIndex, easing:'ease-in-out'});
  const starts = [8000,1500,3500];
  leaves = [...board.children].map((half, i) => {
    const index = Math.floor(i/2);
    const end = index === 2 ? 4500 : 2000;
    const frames = i%2
      ? [frame(0,90,2),frame(250,90,2),frame(500,0,2),frame(end,0,1),frame(end+500,0,1),frame(end+500,90,1),frame(cycle,90,1)]
      : [frame(0,0,1),frame(500,0,2),frame(end,0,2),frame(end+250,-90,2),frame(cycle,-90,2)];
    const anim = half.animate(frames,{duration:cycle,iterations:Infinity,delay:starts[index]-cycle});
    anim.pause();
    anim.currentTime = boardTime;
    return anim;
  });
  board.classList.add('animated');
  boardObserver = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    if (!entry.target.isConnected) return;
    board.classList.toggle('in-view', entry.isIntersecting);
    syncBoard();
  });
  boardObserver.observe(board);
}

function syncBoard() {
  if (document.hidden || !$('.learn-board.in-view')) pauseBoard();
  else leaves.forEach(a=>a.play());
}
document.addEventListener('visibilitychange', syncBoard);

// 渲染当前主视图与底部三栏
function draw() {
  stopHero();
  boardObserver?.disconnect();
  pauseBoard();
  leaves = [];
  const s = store.state;
  const oldTrack = $('#htrack');
  const previousPath = oldTrack?.children[heroIdx]?.dataset.path;
  const views = { home: renderHome, friends: renderFriends, me: renderMe };
  viewEl.innerHTML = (views[s.tab] || renderHome)(s);
  tabsEl.innerHTML = tabButtonsHtml(s.tab, s.guest);
  if (!dlg.open) {
    history.replaceState(history.state, '', `#tab=${s.tab}`);
  }
  if (s.tab === 'home') {
    paintSuzhouDots();
    initHero(previousPath);
    initBoard();
    initRevealAndLazy();
  }
}

// 需要登录的前置封装
function requireLogin(fn) {
  if (store.state.guest) return fn();
  afterLogin = fn;
  store.state.loginError = '';
  openSheet('login');
}

// 剪贴板复制（兼容微信 WebView）
async function copyText(text, okMsg, failMsg) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
      return;
    }
  } catch {
    // 走降级复制
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? okMsg : failMsg);
  } catch {
    toast(failMsg);
  }
}

const DO = {
  sign: () => requireLogin(() => store.doCheckIn()),
  'edit-prof': () => requireLogin(async()=>{
    if (store.state.guest.sync==='pending') return DO.open();
    if(await store.prepareProfile(false)) openSheet('profile');
  }),
  'more-guests':()=>store.loadMore(),
  'refresh-friends':async()=>{await store.refreshActive();toast('已刷新匹配结果');},
  'decline-public':async()=>{if(await store.declineRegistration()) closeDlg();},
  hear: () => openSheet('agenda'),
  heard: () => requireLogin(async () => {
    if (store.state.guest?.progress?.heardAt) {
      closeDlg();
      return;
    }
    if (await store.markHeard()) {
      dlg.addEventListener('close', () => toast('「学到」已打勾'), { once:true });
      closeDlg();
    }
  }),
  share: () => requireLogin(() => openSheet('share', { pair: false })),
  'share-pair': () => requireLogin(() => openSheet('share', { pair: true })),
  shared: () => requireLogin(async () => {
    if (await store.markShared()) closeDlg();
  }),
  meet: () => requireLogin(() => {
    if (store.state.guest?.consents?.public?.enabled) go('friends');
    else if (store.state.guest.sync==='pending') DO.open();
    else openSheet('ask');
  }),
  open: async () => {
    if (await store.prepareProfile(true)) openSheet('profile',{publish:!store.state.guest.consents.public.enabled});
  },
  pub: async()=>{await store.updateConsents({public:false},'已撤回授权');},
  list:()=>$('.row-list')?.scrollIntoView({block:'start'}),
  'recap-slides': () => openSheet('slides'),
  'recap-videos': () => openSheet('recordings'),
  'send-code':async el=>{
    el.disabled=true;
    await store.sendCode();
    if(dlg.open && curSheet==='login') renderCurrentSheet();
  },
  'bot-dress': () => requireLogin(async () => {
    const style = store.state.botStyle || store.state.guest?.bot?.appearance?.headwear || 'hat';
    await store.claimOrDress(style);
    if (dlg.open && curSheet === 'bot') renderCurrentSheet();
  }),
  out: async () => {
    if (await store.logout()) go('me');
  },
  close: () => closeDlg(),
  copy: () => copyText(EVENT_INFO.venueFull, '地址已复制', '请长按地址复制'),
  'retry-net': async () => {
    await Promise.all([store.refreshSummary(), store.refreshMe(), refreshContent()]);
    await store.flushPendingCheckIn();
    draw();
  },
  entry: el => {
    const key = el.dataset.entry;
    const url = safeEntryUrl(CONFIG.entries[key]);
    if (url) location.href = url;
    else toast('即将开放');
  },
};

// 输入同步：按可见字形簇限长（不破坏中文输入法组合态），并实时写入本机草稿
let isComposing = false;
document.addEventListener('compositionstart', () => { isComposing = true; });
document.addEventListener('compositionend', e => {
  isComposing = false;
  syncProfileInput(e.target);
});

function syncProfileInput(el) {
  if (!el?.dataset?.pf) return;
  const max = Number(el.dataset.maxChars || 0);
  const cnt = document.querySelector(`[data-cnt="${el.dataset.pf}"]`);
  if (cnt && max > 0) {
    const len = graphemeLength(el.value);
    cnt.textContent = `${len} / ${max}${len>max?'，请删减':''}`;
    cnt.classList.toggle('is-over', len > max);
  }
  el.closest('.pf-f')?.querySelector('.from-form')?.remove();
  store.state.filled=store.state.filled?.filter(k=>k!==el.dataset.pf);
  const base = store.state.draft;
  base[el.dataset.pf] = el.value;
  store.saveDraft(base);
}

document.addEventListener('input', e => {
  if (e.target.matches('input[name="phone"]')) store.state.phoneInput = e.target.value;
  if (e.target.matches('input[name="code"]')) store.state.codeInput = e.target.value;
  if (e.target.dataset.pf) syncProfileInput(e.target);
});

// 移动端与微信软键盘弹出时，滚动 .sh-body 保持标题栏固定、输入框与提交钮不被遮挡
document.addEventListener('focusin', e => {
  if (!e.target.matches('input.inp,textarea.inp')) return;
  setTimeout(() => {
    syncVisualViewport();
    const body = e.target.closest('.sh-body');
    if (body) {
      const box = e.target.getBoundingClientRect();
      const wrap = body.getBoundingClientRect();
      if (box.top < wrap.top + 8 || box.bottom > wrap.bottom - 64) {
        body.scrollTop = Math.max(0, body.scrollTop + (box.top - wrap.top) - 24);
      }
      return;
    }
    e.target.closest('form')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, 200);
});

// 全局点击事件委派
document.addEventListener('click', async e => {
  if (e.target === dlg) return closeDlg();
  const target = e.target.closest(
    '[data-do],[data-go],[data-s],[data-hand],[data-card-act],[data-photo-send],[data-photo-act],[data-pair-photo],[data-slide],[data-play],[data-view],[data-dir],[data-bot-style],[data-person]',
  );
  if (!target || target.disabled) return;
  if (!dlg.open) openerSelector = controlSelector(target);
  const d = target.dataset;

  if (d.dir !== undefined) {
    store.state.dir = d.dir;
    draw();
  } else if (d.botStyle !== undefined) {
    store.state.botStyle = d.botStyle;
    if (dlg.open && curSheet === 'bot') renderCurrentSheet();
  } else if (d.slide !== undefined) {
    goSlide(Number(d.slide));
  } else if (d.play !== undefined) {
    const item = (d.hero !== undefined ? HERO_SLIDES : VIDEOS)[Number(d.play)];
    if (item?.src) openSheet('player', { item });
  } else if (d.view !== undefined) {
    openSheet('galleryView', { index: Number(d.view) });
  } else if (d.go) {
    if (dlg.open) closeDlg();
    go(d.go);
  } else if (d.s) {
    if (d.s === 'bot') {
      requireLogin(() => openSheet('bot'));
    } else {
      openSheet(d.s);
    }
  } else if (d.hand) {
    target.disabled = true;
    await store.sendCard(d.hand);
    if (dlg.open && curSheet === 'person') renderCurrentSheet();
  } else if (d.cardAct && d.cardId) {
    target.disabled = true;
    await store.actCard(d.cardId, d.cardAct);
    if (dlg.open && curSheet === 'person') renderCurrentSheet();
  } else if (d.photoSend) {
    target.disabled = true;
    await store.sendPhotoInvite(d.photoSend);
    if (dlg.open && curSheet === 'person') renderCurrentSheet();
  } else if (d.photoAct && d.photoId) {
    target.disabled = true;
    await store.actPhoto(d.photoId, d.photoAct);
    if (dlg.open && curSheet === 'person') renderCurrentSheet();
  } else if (d.pairPhoto) {
    const roster = await store.fetchPhotoRoster(d.pairPhoto);
    if (roster) openSheet('pairPhoto', { roster });
  } else if (d.person) {
    const person=await store.detail(d.person);
    if(person) openSheet('person',{personId:d.person,person});
  } else if (d.do && DO[d.do]) {
    DO[d.do](target);
  }
});

// 键盘回车触发卡片详情（无障碍支持）
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest?.('[data-person][role="button"]');
  if (!el) return;
  e.preventDefault();
  el.click();
});

// 表单提交：完善资料 / 登录（手机号与验证码）
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.matches('.pf')) {
    const form = e.target;
    const over=form.querySelector('.is-over');
    if(over){form.querySelector('#pf-'+over.dataset.cnt).focus();return;}
    const values={...store.state.draft};
    for(const input of form.querySelectorAll('[data-pf]')) values[input.dataset.pf]=input.value;
    const publish=curSheetExtra.publish;
    const ok=await store.saveProfile(values,publish);
    if (ok) {
      if(publish) openSheet('matched');
      else closeDlg();
    } else if (dlg.open && curSheet === 'profile') {
      renderCurrentSheet();
    }
    return;
  }

  if (e.target.matches('.lf')) {

    const ok = await store.submitLogin({
      phone: e.target.elements.phone.value,
      code: e.target.elements.code.value,
    });
    if (ok) {
      const nextAction = afterLogin;
      afterLogin = null;
      if (dlg.open) closeDlg();
      draw();
      setTimeout(async () => {
        await nextAction?.();
        if (dlg.open) return;
        const sync = store.state.guest?.sync;
        if (sync === 'new') openSheet('ask');
        if (sync === 'pending') await DO.open();
      }, 200);
    } else if (dlg.open && curSheet === 'login') {
      renderCurrentSheet();
    }
  }
});

// 首次渲染并接入服务端
draw();
store.init();
refreshContent();

let frame, edgeStart;
function parallax(){
  frame=0;
  const offset=reduced.matches?0:Math.min(400,Math.max(0,scrollY));
  const track=$('#htrack');
  if(track) track.style.transform=`translateY(${offset*.16}px)`;
  const title=$('.facts .fline');
  if(title) title.style.transform=`translateY(${offset*.025}px)`;
}
window.addEventListener('scroll',()=>{
  if(!frame && store.state.tab==='home') frame=requestAnimationFrame(parallax);
},{passive:true});
reduced.addEventListener('change',()=>{parallax();draw();});
viewEl.addEventListener('touchstart',e=>{
  const bottom=scrollY+innerHeight>=document.documentElement.scrollHeight-1;
  edgeStart=(!reduced.matches && store.state.tab==='home' && (scrollY<=0 || bottom)) ?
    { y:e.touches[0].clientY, sign:bottom?-1:1 }:null;
},{passive:true});
viewEl.addEventListener('touchmove',e=>{
  if(!edgeStart)return;
  const {y,sign}=edgeStart;
  if((e.touches[0].clientY-y)*sign<24)return;
  edgeStart=null;
  viewEl.animate([{transform:'translateY(0)'},{transform:`translateY(${sign*14}px)`,offset:.33},
    {transform:`translateY(${-sign*2}px)`,offset:.8},{transform:'translateY(0)'}],{duration:350,easing:'ease-out'});
},{passive:true});
