// 首页栏目渲染（严格 1:1 复刻定稿版面、文案与首屏外延后加载）

import { botImg, CHK_IC, dot, eggs, esc, lazyImg, LD, mosaic, mtagHtml, pxChk, pxNum } from './art.mjs';
import { assetUrl } from './config.mjs';
import { EVENT_INFO, GALLERY, GUEST_SLOTS, HERO_SLIDES, PARTNERS, RECAP, VIDEOS } from './content.mjs';
import { completedTasks } from './state.mjs';

export const TASKS = [['sign', '签到'], ['hear', '学到'], ['meet', '遇到']];

// 计算三件事当前待办
export function nextTask(state) {
  const done = completedTasks(state);
  return TASKS.find(t => !done.has(t[0]));
}

// 步径单格图标（已完成=点阵勾 / 当前=定稿斗笠小满 / 未到=彩格马赛克数字）
export function markOf(st, i, k, state, onDark, isDoneCard) {
  const pop = st === 'ok' && state.justDone === k ? ' pop' : '';
  let inner = '';
  if (st === 'ok') inner = pxChk(isDoneCard ? '#15191c' : onDark ? '#93ccc3' : '#ffffff');
  else if (st === 'cur') inner = botImg('me', 'pbot');
  else inner = pxNum(i + 1, onDark ? 'mosaic' : 'card');
  return `<span class="pmark${pop}" aria-hidden="true">${inner}</span>`;
}

// 首页任务卡顶部三件事步径
function stepsHome(state) {
  const done = completedTasks(state);
  const nxt = nextTask(state);
  const isDone = !nxt && !state.signHold;
  return `<div class="plaque plaque-home"><ol class="plaque-list">${TASKS.map((t, i) => {
    const st = state.signHold ? (i === 0 ? 'ok' : i === 1 ? 'cur' : 'wait') : (done.has(t[0]) ? 'ok' : nxt === t ? 'cur' : 'wait');
    const lit = state.signHold ? i === 1 : (i > 0 && done.has(TASKS[i - 1][0]));
    return `<li class="pstep ${st}${lit ? ' seg-lit' : ''}"${st === 'cur' ? ' aria-current="step"' : ''}>${markOf(st, i, t[0], state, false, isDone)}<span class="plbl">${t[1]}</span><span class="pbar-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="vh">${st === 'ok' ? '已完成' : st === 'cur' ? '当前步骤' : '未轮到'}</span></li>`;
  }).join('')}</ol></div>`;
}

function learningBoard(scale) {
  const glyphs = [dot('看', scale), dot('听', scale), dot('学', scale)];
  return `<span class="learn-board" aria-hidden="true">${glyphs.map(glyph =>
    `<span>${glyph}</span><span>${glyph}</span>`).join('')}</span>${dot('到', scale)}`;
}

// 首页当下一件事大卡（支持 202 已收到稍后确认与断网暂存状态）
function taskCard(state) {
  if (state.signHold) {
    return `<div class="task" data-anchor="task">${stepsHome(state)}<div class="task-body"><h2 aria-label="签到">${dot('签到', 3.35)}</h2><button class="btn w is-done" disabled>${CHK_IC}已签到</button></div><img class="pic" src="${assetUrl('assets/img/bot-xiaoman.webp')}" alt="" decoding="async"></div>`;
  }
  const nxt = nextTask(state);
  const key = nxt?.[0] || 'done';
  if (key === 'sign' && state.pendingCheckIn) {
    const isPending = state.pendingCheckIn.state === 'pending';
    const label = isPending ? `${LD}已收到，稍后确认` : `${LD}等网络恢复后签到`;
    const hint = isPending
      ? '已收到签到，确认后会自动打勾。'
      : '网络断开了，签到已先记下，连上网会自动提交。';
    return `<div class="task" data-anchor="task">${stepsHome(state)}<div class="task-body"><h2 aria-label="签到">${dot('签到', 3.35)}</h2><button class="btn w is-loading" aria-busy="true" disabled>${label}</button><p class="task-hint">${hint}</p></div><img class="pic" src="${assetUrl('assets/img/bot-xiaoman.webp')}" alt="" decoding="async"></div>`;
  }
  const map = {
    sign: ['', '签到', '签到', 3.35, 'data-do="sign"', '13:30 起签到', 'assets/img/bot-xiaoman.webp'],
    hear: ['hear', '学', '学到', 3.35, 'data-s="agenda"', '看议程', 'assets/img/bot-huishou.webp'],
    meet: ['meet', '遇到', '遇到', 3.35, 'data-go="friends"', '去看看', 'assets/img/bot-gongsan.webp'],
    done: ['done', '三件/齐了', '三件齐了', 2.55, 'data-go="friends"', '看我的名帖', 'assets/img/bot-daoli.webp'],
  };
  const [cls, title, plainTitle, scale, act, label, pic] = map[key];
  return `<div class="task ${cls}" data-anchor="task">${stepsHome(state)}<div class="task-body"><h2 aria-label="${plainTitle}">${key === 'hear' ? learningBoard(scale) : dot(title, scale)}</h2><button class="btn ${cls === 'done' ? '' : 'w'}" ${act}>${label}</button></div><img class="pic" src="${assetUrl(pic)}" alt="" decoding="async"></div>`;
}

// 首屏主视觉（首屏即载，其余轮播图延后）
function hero() {
  if (!HERO_SLIDES.length) return '<header class="hero">待公布</header>';
  const multi = HERO_SLIDES.length > 1;
  const needOv = HERO_SLIDES.some(s => !s.hasTitle);
  const firstHasTitle = !!HERO_SLIDES[0]?.hasTitle;
  const slides = HERO_SLIDES.map((s, idx) => `<div data-path="${esc(s.path)}" class="slide ${s.hasTitle ? 'is-art' : 'is-photo'}"><img ${idx ? 'data-next' : 'src'}="${esc(assetUrl(s.path))}" alt="${esc(s.alt)}"${idx === 0 ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"${s.pos ? ` style="object-position:${s.pos}"` : ''}>${s.src ? `<button type="button" data-play="${idx}" data-hero aria-label="播放${esc(s.title)}" class="vplay"></button>` : ''}</div>`).join('');
  return `<header class="hero${multi ? ' has-multi' : ''}" data-anchor="hero">
    <h1 class="vh">${esc(EVENT_INFO.title)}</h1>
    <div class="htrack${multi ? '' : ' is-single'}" id="htrack"${multi ? ' role="region" aria-roledescription="carousel" aria-label="大会主视觉"' : ''}>${slides}</div>
    ${needOv ? `<div class="hero-ov${firstHasTitle ? ' is-hidden' : ''}" id="heroOv" aria-hidden="true"><div class="htitle"><span class="d">Grok Bot Meetup</span></div><canvas id="dots" width="900" height="420"></canvas></div>` : ''}
    ${multi ? `<div class="hdots" id="hdots">${HERO_SLIDES.map((_, i) => `<button type="button" data-slide="${i}" aria-label="第 ${i + 1} 张"${i === 0 ? ' aria-current="true"' : ''}><i></i></button>`).join('')}</div>` : ''}
  </header>`;
}

// 活动前引导尚未公开的来宾
function prepBanner(state) {
  if (state.summary.phase !== 'before') return '';
  if (state.guest?.consents.public.enabled) return '';
  const title='完善个人资料',sub='让聊得来的人找到你',btn='去填写';
  return `<div class="prep-wrap" data-anchor="prep"><section class="prep" aria-label="活动前完善个人资料提醒"><div class="prep-main">${botImg('me', 'prep-av')}<div class="prep-txt"><b>${title}</b><span>${sub}</span></div></div><button class="btn r" data-do="meet">${btn}</button></section></div>`;
}

// 会后回看招牌（仅服务端判定 phase==='after' 时显示）
function recapBanner(state) {
  if (state.summary.phase !== 'after') return '';
  const hasS = RECAP.slides.length > 0;
  const hasV = RECAP.videos.length > 0;
  return `<div class="recap-wrap" data-anchor="recap"><section class="recap" aria-label="会后回看"><div class="recap-hd"><h2 class="b">会后回看</h2></div><div class="recap-grid">
    <button class="rc-item rc-photo" data-s="gallery">${GALLERY.length ? lazyImg(GALLERY[0].thumb, '', 'rc-bg') : ''}<b>大会照片</b><small>${GALLERY.length} 张 ›</small></button>
    <button class="rc-item${hasS ? '' : ' is-pending'}" data-do="recap-slides"><b>讲稿</b><small>${hasS ? `${RECAP.slides.length} 份 ›` : '待公布'}</small></button>
    <button class="rc-item${hasV ? '' : ' is-pending'}" data-do="recap-videos"><b>录像</b><small>${hasV ? `${RECAP.videos.length} 段 ›` : '待公布'}</small></button>
  </div></section></div>`;
}

// 宣传片与图片招牌（首屏外图片全部走缩略图与延迟加载）
function mediaCard() {
  if (!VIDEOS.length && !GALLERY.length) return '<div class="sign s-pian">待公布</div>';
  if (VIDEOS.length) {
    return `<div class="sign s-pian"><button class="pv" data-s="videos">${lazyImg(VIDEOS[0].cover, VIDEOS[0].title)}<span class="play" aria-hidden="true"></span>${mtagHtml(`影片 · ${VIDEOS.length}`)}</button><button class="pg" data-s="gallery"><span class="film">${GALLERY.slice(0, 5).map(x => lazyImg(x.thumb, '')).join('')}</span><span class="pbar"><h2 class="b">宣传片与图片</h2><span>图库 · ${GALLERY.length} ›</span></span></button></div>`;
  }
  return `<div class="sign s-pian"><button class="pg" data-s="gallery"><span class="gcover">${lazyImg(GALLERY[0].thumb, GALLERY[0].title)}${mtagHtml(`图库 · ${GALLERY.length}`)}</span><span class="film">${GALLERY.slice(1, 6).map(x => lazyImg(x.thumb, '')).join('')}</span><span class="pbar"><h2 class="b">大会图片</h2><span>全部 ${GALLERY.length} 张 ›</span></span></button></div>`;
}

// 主办与协办墙
function partnerWall() {
  return `<section class="wall"><h2 class="b">主办与协办</h2>${PARTNERS.map((g, gi) => `<div class="wgrp"><h3>${esc(g.role)}</h3><div class="wgrid ${gi ? 'co' : ''}">${(g.items.length ? g.items : [{}]).map(it => `<div class="slot">${it.logo ? `<img src="${esc(assetUrl(it.logo))}" alt="${esc(it.name)}" loading="lazy">` : `<span>${esc(it.name || g.role)}<small class="pending-logo">标识待公布</small></span>`}</div>`).join('')}</div></div>`).join('')}</section>`;
}

// 断网提示条（仅离线或服务端报错时显示）
function networkNotice(state) {
  if (state.online && !state.netError) return '';
  const msg = !state.online ? '当前网络已断开，联网后会自动恢复连接。' : state.netError;
  return `<div class="net-wrap"><div class="net-bar" role="alert"><span>${esc(msg)}</span><button type="button" class="btn sec" data-do="retry-net">重试</button></div></div>`;
}

// 首页整页渲染
export function renderHome(state) {
  const named = GUEST_SLOTS.filter(s => s.name).length;
  const speakerStatus = named ? `${named} 位嘉宾` : '待公布';
  const isPublic = Boolean(state.guest?.consents?.public?.enabled);
  const photoLeft = isPublic ? 'assets/media/share-umbrella-thumb.webp' : 'assets/media/garden-gate-thumb.webp';
  return `<div class="hero-wrap">${hero()}
<div class="facts" data-anchor="facts">
  <div class="fline" aria-label="${esc(EVENT_INFO.dateLine)} ${esc(EVENT_INFO.timeLine)} 签到开始">${mosaic(EVENT_INFO.dateLine, new Set(['1', '9', '六']))}<span class="start-time">${mosaic(EVENT_INFO.timeLine, new Set(['1', '3', ':', '0']))}<small>签到开始</small></span><span class="vh">${esc(EVENT_INFO.dateLine)} ${esc(EVENT_INFO.timeLine)}</span></div>
  <div class="addr"><p>${esc(EVENT_INFO.venueName)}<span class="addr-sub">${esc(EVENT_INFO.venueSub)}</span></p><button class="navbtn" data-s="nav"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 3L3 10.5l7.5 2.7L13.2 21 21 3z"/></svg>导航</button></div>
</div></div>
${networkNotice(state)}
${prepBanner(state)}
<div class="top-pair">
  ${taskCard(state)}
  <div class="cell" data-anchor="yi"><button class="sign s-yi" data-s="agenda" aria-label="议程，14:00 至 17:30，签到、上半场 4 位、茶歇、下半场 4 位、闪电 2 位">
    <div class="yi-top"><h2 aria-label="议程">${dot('议程', 3.1)}</h2><div class="yi-time"><span class="d from">14:00</span><span class="d to">17:30</span></div></div>
    <span class="bar"><i style="flex:22"></i><i style="flex:14"></i><i class="t" style="flex:66">${eggs(4)}</i><i style="flex:8"></i><i style="flex:16"></i><i class="t" style="flex:66">${eggs(4)}</i><i class="t" style="flex:26;gap:3px;padding-bottom:6px;flex-direction:column;align-items:center;justify-content:flex-end">${eggs(2, 'sm')}</i><i style="flex:16"></i></span>
    <span class="bl"><span>签到</span><span>上半场 4 位</span><span>茶歇</span><span>下半场 4 位</span><span>闪电 2 位</span></span>
  </button></div>
</div>
${recapBanner(state)}
<div class="street">
 <div class="cell ord-1 reveal" data-anchor="jia"><button class="sign s-jia" data-s="guests" aria-label="嘉宾，${speakerStatus}"><h2 class="b">嘉宾</h2><b>${speakerStatus}</b>${lazyImg('assets/img/bot-huishou.webp', '', '', 'width:136px;left:-34px;bottom:-14px')}${lazyImg('assets/img/bot-fenhua.webp', '', 'on2', 'width:112px;right:-10px;bottom:-22px')}<span class="q d" style="left:26px;bottom:44px">?</span><span class="q d" style="right:36px;bottom:32px">?</span></button></div>
 <div class="cell ord-2 reveal" data-anchor="qu"><button class="sign s-qu" data-s="go" aria-label="怎么去，5 号线落星桥站，横山路 98 号"><h2 class="b">怎么去</h2>
  <svg viewBox="0 0 173 236" preserveAspectRatio="xMinYMin meet" aria-hidden="true"><path d="M36 82V246" stroke="#bf3a27" stroke-width="11"/><path d="M36 146H122" stroke="#15191c" stroke-width="4" stroke-dasharray="1 9" stroke-linecap="round"/><circle cx="36" cy="146" r="11" fill="#fff" stroke="#15191c" stroke-width="5"/><path d="M138 170c-15-17-21-25-21-35a21 21 0 0 1 42 0c0 10-6 18-21 35Z" fill="#1b6e5f"/><circle cx="138" cy="135" r="8" fill="#fff"/><g font-size="15" font-weight="600" fill="#15191c"><text x="54" y="98">5 号线</text><text x="54" y="192">落星桥站</text><text x="54" y="215">横山路 98 号</text></g></svg></button></div>
 <div class="wide-sm span2 ord-4 reveal" data-anchor="tu"><button class="sign s-tu" data-s="scroll" aria-label="姑苏繁华图，进城">${lazyImg('assets/media/city-07-overview.webp', '', 'pan')}<h2 class="b">姑苏繁华图</h2><span class="btn">进城</span></button></div>
 <div class="cell ord-3 reveal" data-anchor="you"><button class="sign s-you" data-s="game" aria-label="游戏广场"><h2 aria-label="游戏广场">${dot('游戏/广场', 2.75)}</h2><span class="pad" aria-hidden="true"><span class="scr">${lazyImg('assets/media/park-thumb.webp', '')}</span><span class="ctl"><svg class="dpad" viewBox="0 0 28 28"><path d="M10 2h8v8h8v8h-8v8h-8v-8H2v-8h8z"/><circle cx="14" cy="14" r="2.2" fill="#e8ebe6"/></svg><span class="ab"><i></i><i></i></span></span></span></button></div>
 <div class="cell ord-5 reveal" data-anchor="ka"><button class="sign s-ka" data-s="photo" aria-label="打卡拍照"><h2 aria-label="打卡拍照">${dot('打卡/拍照', 2.75)}</h2>${lazyImg(photoLeft, '', 'p1')}${lazyImg('assets/media/share-boat-thumb.webp', '', 'p2')}${lazyImg('assets/media/share-gate-thumb.webp', '', 'p3')}</button></div>
 <div class="cell wide-sm span2 ord-6 reveal" data-anchor="pian">${mediaCard()}</div>
 <div class="cell wide-sm ord-7 reveal" data-anchor="da"><button class="sign s-da" data-s="about" aria-label="关于大会，Connect Share Build，${esc(EVENT_INFO.summaryLine)}"><div class="da-top"><h2 class="b">关于<br>大会</h2><span class="d csb"><span>Connect</span><span>Share</span><span>Build</span></span></div><p>${esc(EVENT_INFO.summaryLine)}</p></button></div>
 <div class="cell wide ord-8 reveal" data-anchor="wall">${partnerWall()}</div>
</div>`;
}
