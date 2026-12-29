// 所有浮层抽屉渲染（返回 { title, body }，由 main.mjs 放入固定顶栏 .sh-head 与可滚动 .sh-body）

import {
  CHK_IC, titleClass, dot, esc, longText, graphemeLength, hasServerBotImage, isLongName, LD,
  PROFILE_LIMITS, resolveBotImage,
} from './art.mjs';
import { assetUrl, CONFIG, safeEntryUrl } from './config.mjs';
import {
  AGENDA, ARRIVAL_GUIDE, BOT_ACC_NAMES, BOT_BODY_NAMES, BOT_BUCKLE_NAMES,
  BOT_HEADWEAR_NAMES, BOT_PENDANT_NAMES, botFinishLabel,
  EVENT_INFO, GALLERY, gallerySrc, galleryThumb,
  getMaps, GUEST_SLOTS, RECAP, VIDEOS,
} from './content.mjs';
import { completedTasks } from './state.mjs';
import { handButton } from './views-friends.mjs';
import { fields, loginFormHtml } from './views-me.mjs';

const profileTip = '<p class="auth-note">信息越详细准确，推荐的朋友也就越符合。</p>';

function mediaSheet(tab) {
  const hasV = VIDEOS.length > 0;
  const active = hasV ? tab : 'gallery';
  return {
    title: `<h2 id="dlg-title" class="b">${hasV ? '宣传片与图片' : '大会图片'}</h2>`,
    body: `${hasV ? `<div class="mtabs" role="tablist"><button type="button" role="tab" aria-selected="${active === 'videos'}" data-s="videos">影片（${VIDEOS.length}）</button><button type="button" role="tab" aria-selected="${active === 'gallery'}" data-s="gallery">图库（${GALLERY.length}）</button></div>` : ''}
      ${active === 'videos'
        ? `<div class="vlist">${VIDEOS.map((v, i) => `<button type="button" class="vcard" data-play="${i}"><span class="vwrap"><img src="${esc(assetUrl(v.cover))}" alt="${esc(v.title)}" loading="lazy"><span class="vplay" aria-hidden="true"></span></span><span class="vmeta"><span>${esc(v.title)}</span><small>${esc(v.dur || '')}</small></span></button>`).join('')}</div>`
        : !GALLERY.length ? '<p>待公布</p>' : `<div class="ggrid">${GALLERY.map((g, i) => `<button type="button" class="gitem" data-view="${i}"><img src="${galleryThumb(g)}" alt="${esc(g.title)}" loading="lazy"><span>${esc(g.title)}</span></button>`).join('')}</div>`}`,
  };
}

// 给配置好的外部照片入口拼接 photoId 查询参数
function buildEntryWithPhotoId(baseUrl, photoId) {
  try {
    const u = new URL(baseUrl, location.href);
    if (photoId) u.searchParams.set('photoId', photoId);
    return u.href;
  } catch {
    return baseUrl;
  }
}

export function renderSheet(key, state, extra = {}) {
  const done = completedTasks(state);
  const g = state.guest;

  switch (key) {
    case 'player': {
      const v = extra.item;
      return {
        title: `<h2 id="dlg-title" class="${titleClass(v.title)}">${esc(v.title)}</h2>`,
        body: `<video class="shot" src="${esc(assetUrl(v.src))}" poster="${esc(assetUrl(v.cover))}" controls playsinline></video>${VIDEOS.some(a => a.id === v.id) ? '<button type="button" class="btn sec full" data-s="videos">返回影片</button>' : ''}`,
      };
    }
    case 'slides':
    case 'recordings': {
      const slides = key === 'slides';
      const items = slides ? RECAP.slides : RECAP.videos;
      return {
        title: `<h2 id="dlg-title" class="b">${slides ? '讲稿' : '录像'}</h2>`,
        body: items.map(a => `<a class="btn sec full" href="${esc(safeEntryUrl(a.url))}" target="_blank" rel="noopener">${esc(a.title || a.url)}</a>`).join('') || '待公布',
      };
    }
    case 'agenda':
      return {
        title: `<h2 id="dlg-title" class="agenda-title" aria-label="议程">${dot('议程', 2.4)}</h2>`,
        body: `<p class="pending-info">正式议程待公布</p><ul class="ag">${AGENDA.map(a => `<li class="${a[2] ? 'big' : ''}"><span class="${titleClass(a[0], 'd')}">${esc(a[0])}</span>${esc(a[1] || '待公布')}</li>`).join('') || '待公布'}</ul>${done.has('hear') ? `<button type="button" class="btn full is-done" disabled>${CHK_IC}已学到</button>` : `<button type="button" class="btn r full" data-do="heard">我听完了</button>`}`,
      };

    case 'guests': {
      const anyNamed = GUEST_SLOTS.some(s => s.name);
      return {
        title: '<h2 id="dlg-title" class="b">嘉宾</h2>',
        body: !anyNamed ? '<p class="pending-info">嘉宾名单待公布</p>' : `<div class="card6">${GUEST_SLOTS.map(s => `<div>${s.avatar ? `<img src="${esc(assetUrl(s.avatar))}" alt="" width="44" height="52" style="display:block;margin:auto;object-fit:cover;border-radius:50%">` : `<svg aria-hidden="true"><use href="#e${s.shape}"/></svg>`}${esc(s.name || (anyNamed ? '待公布' : s.role))}</div>`).join('')}</div>${GUEST_SLOTS.filter(s => s.name).map(s => `<p><b>${esc(s.name)} · ${esc(s.role)}</b><br>${esc(s.intro || '待公布')}</p>`).join('')}<p style="margin:18px 0 0;font-weight:600">${anyNamed ? '完整议题顺序以现场为准' : '待公布'}</p>`,
      };
    }

    case 'go':
      return {
        title: '<h2 id="dlg-title" class="b">怎么去</h2>',
        body: `<p><b>${esc(EVENT_INFO.venueName)}</b></p><p>${esc(EVENT_INFO.venueDetail)}</p><button type="button" class="btn r full" data-s="nav">打开地图导航</button><button type="button" class="btn sec full" data-do="copy">复制地址</button><dl class="guide-list">${ARRIVAL_GUIDE.map(item => `<div class="g-row"><dt>${esc(item.label)}</dt><dd class="${item.value ? '' : 'tbd'}">${item.value ? esc(item.value) : '待公布'}</dd></div>`).join('')}</dl>`,
      };

    case 'nav': {
      const maps = getMaps(CONFIG);
      return {
        title: '<h2 id="dlg-title" class="b">怎么去</h2>',
        body: `<p><b>${esc(EVENT_INFO.venueName)}</b><br>${esc(EVENT_INFO.venueDetail)}</p><div class="mlist">${maps.map(m => `<a class="mlink" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(m.name)}</span><span aria-hidden="true">↗</span></a>`).join('')}</div><button type="button" class="btn sec full" data-do="copy">复制地址</button>`,
      };
    }

    case 'profile': {
      const d=state.draft || g.profile;
      return {title:'<h2 id="dlg-title" class="b">完善资料</h2>',
        body:`<form class="pf"><p class="slogan">一次相遇，一段人生</p>
          ${state.syncMessage?`<p class="auth-note">${state.syncMessage}</p>`:''}
          ${profileTip}
          ${Object.entries(fields).map(([key,label])=>`<div class="pf-f"><div class="pf-row-hd"><label for="pf-${key}">${label}${state.filled?.includes(key)?'<em class="from-form">报名资料</em>':''}</label><small data-cnt="${key}" class="${graphemeLength(d[key])>PROFILE_LIMITS[key]?'is-over':''}">${graphemeLength(d[key])} / ${PROFILE_LIMITS[key]}${graphemeLength(d[key])>PROFILE_LIMITS[key]?'，请删减':''}</small></div>
          ${key==='wechat'?'<p class="auth-note">双方同意后才能互看微信号。</p>':''}
          ${['nickname','wechat','website'].includes(key)?`<input class="inp" id="pf-${key}" data-pf="${key}" data-max-chars="${PROFILE_LIMITS[key]}" value="${esc(d[key])}" placeholder="${key==='nickname'?'自己取一个昵称':key==='website'?'https://':'选填'}">`:`<textarea class="inp" id="pf-${key}" data-pf="${key}" data-max-chars="${PROFILE_LIMITS[key]}" placeholder="选填，可修改或删除">${esc(d[key])}</textarea>`}</div>`).join('')}
          <div class="pf-foot">${state.profileError?`<p class="err-box">${esc(state.profileError)}</p>`:''}<button class="btn r full" type="submit" ${state.profileBusy?'disabled':''}>${extra.publish?'确认并公开名帖':'保存资料'}</button></div>
        </form>`};
    }
    case 'matched':
      return {title:'<h2 id="dlg-title" class="b">名帖已公开</h2>',body:'<p>活动期间，系统会帮你匹配同样愿意交朋友的来宾。去「交朋友」刷新结果，遇见想聊的人就递张名帖。</p><button class="btn r full" data-go="friends">去交朋友</button>'};
    case 'scroll': {
      const url = safeEntryUrl(CONFIG.entries.city);
      return {
        title: '<h2 id="dlg-title" class="b">姑苏繁华图</h2>',
        body: `<img class="shot" src="${assetUrl('assets/media/scroll-shantang.webp')}" alt="原画山塘桥"><img class="shot" src="${assetUrl('assets/media/garden-overview.webp')}" alt="园林俯瞰">${url ? `<a class="btn r full" href="${esc(url)}">进城</a>` : '<button type="button" class="btn r full" data-do="entry" data-entry="city">进城</button>'}`,
      };
    }

    case 'game': {
      const url = safeEntryUrl(CONFIG.entries.game);
      return {
        title: `<h2 id="dlg-title" aria-label="游戏广场">${dot('游戏广场', 2.35)}</h2>`,
        body: `<img class="shot" src="${assetUrl('assets/media/park.webp')}" alt="游乐园全景">${url ? `<a class="btn r full" href="${esc(url)}">进广场</a>` : '<button type="button" class="btn r full" data-do="entry" data-entry="game">进广场</button>'}`,
      };
    }

    case 'photo': {
      const url = safeEntryUrl(CONFIG.entries.photo);
      const dress='<button type="button" class="btn sec full" data-s="bot">选择拍照造型</button>';
      if (url) {
        return {
          title: `<h2 id="dlg-title" aria-label="打卡拍照">${dot('打卡拍照', 2.35)}</h2>`,
          body: `<img class="shot" src="${assetUrl('assets/media/garden-gate.webp')}" alt="花墙园门"><a class="btn r full" href="${esc(url)}">进入打卡拍照</a>${dress}`,
        };
      }
      return {
        title: `<h2 id="dlg-title" aria-label="打卡拍照">${dot('打卡拍照', 2.35)}</h2>`,
        body: dress + '<div class="photo-pending-box"><strong>照片准备中</strong><p>打卡拍照即将开放，届时可以在这里保存你的现场纪念照。</p></div>',
      };
    }

    case 'videos':
      return mediaSheet('videos');

    case 'gallery':
      return mediaSheet('gallery');

    case 'galleryView': {
      const item = GALLERY[extra.index];
      if (!item) return mediaSheet('gallery');
      return {
        title: '<h2 id="dlg-title" class="b">大会图片</h2>',
        body: `<div class="gallery-shot"><img class="shot" src="${gallerySrc(item)}" alt="${esc(item.title)}"><span class="hdots" aria-live="polite"><b>${extra.index + 1} / ${GALLERY.length}</b></span></div><p style="font-weight:600">${esc(item.title)}</p><button type="button" class="btn sec full" data-s="gallery">返回图库</button>`,
      };
    }

    case 'about':
      return {
        title: '<h2 id="dlg-title" class="b">关于大会</h2>',
        body: `<p class="d" style="font-size:30px;line-height:1.1;color:var(--tian)">Connect<br>Share<br>Build</p><p><b>${esc(EVENT_INFO.title)}</b></p>${EVENT_INFO.aboutLines.map(line => `<p>${esc(line)}</p>`).join('')}`,
      };

    case 'bot': {
      const myBot = g?.bot;
      const style = state.botStyle || myBot?.appearance?.headwear || 'hat';
      const sameStyle = Boolean(myBot && myBot.appearance?.headwear === style);
      const previewBot = sameStyle
        ? myBot
        : { botId: myBot?.botId || g?.id, appearance: { headwear: style } };
      const previewImg = resolveBotImage(previewBot, g?.id, 'full');
      const showRealAttrs = Boolean(sameStyle && hasServerBotImage(myBot));
      const ap = myBot?.appearance;
      const finishLabel = botFinishLabel(ap);
      const bodyLabel = ap?.body ? (BOT_BODY_NAMES[ap.body] || ap.body) : '';
      const accLabel = ap?.accessory ? (BOT_ACC_NAMES[ap.accessory] || ap.accessory) : '';
      const buckleLabel = ap?.buckle ? (BOT_BUCKLE_NAMES[ap.buckle] || ap.buckle) : '';
      const pendantLabel = ap?.pendant ? (BOT_PENDANT_NAMES[ap.pendant] || ap.pendant) : '';
      const busyAttr = state.botBusy ? ' disabled' : '';

      // 只有真实外观图已展示且与当前所选款式一致时，才列出质感和衣饰细节，保证图文严格一致
      const realDetails = showRealAttrs
        ? `${finishLabel ? `<dt>质感</dt><dd>${esc(finishLabel)}</dd>` : ''}
           ${bodyLabel ? `<dt>衣纹</dt><dd>${esc(bodyLabel)}</dd>` : ''}
           ${accLabel ? `<dt>手持</dt><dd>${esc(accLabel)}</dd>` : ''}
           ${buckleLabel ? `<dt>腰扣</dt><dd>${esc(buckleLabel)}</dd>` : ''}
           ${pendantLabel ? `<dt>垂饰</dt><dd>${esc(pendantLabel)}</dd>` : ''}`
        : '';

      return {
        title: '<h2 id="dlg-title" class="b">我的 Bot</h2>',
        body: `<div class="bot-stage"><img src="${previewImg}" alt="我的 Bot"></div>
          <div class="bot-styles" role="group" aria-label="选择款式">
            <button type="button" class="dir-chip" aria-pressed="${style === 'hat'}" data-bot-style="hat"${busyAttr}>男款 · 斗笠</button>
            <button type="button" class="dir-chip" aria-pressed="${style === 'flower'}" data-bot-style="flower"${busyAttr}>女款 · 发花</button>
          </div>
          <div class="bot-meta"><dl>
            <dt>款式</dt><dd>${esc(BOT_HEADWEAR_NAMES[style] || style)}</dd>
            ${realDetails}
          </dl></div>
          <button type="button" class="btn r full${state.botBusy ? ' is-loading' : ''}" data-do="bot-dress"${state.botBusy ? ' aria-busy="true" disabled' : ''}>${state.botBusy ? `${LD}处理中` : '确认造型'}</button>`,
      };
    }

    case 'login':
      return {
        title: `<h2 id="dlg-title" class="b">先登录</h2>`,
        body: loginFormHtml(state),
      };

    case 'share': {
      const shareUrl = safeEntryUrl(CONFIG.entries.sharePhoto);
      const isShared = Boolean(g?.progress?.sharedAt);
      if (shareUrl) {
        return {
          title: `<h2 id="dlg-title" aria-label="分享到朋友圈">${dot('分享到朋友圈', 1.95)}</h2>`,
          body: `<p class="cue" style="margin-bottom:12px">点击下方打开你的专属分享照，发完朋友圈后回来点确认。</p>
            <a class="btn sec full" href="${esc(shareUrl)}">打开我的分享照</a>
            ${isShared ? `<button type="button" class="btn full is-done" disabled>${CHK_IC}已发朋友圈</button>` : `<button type="button" class="btn r full" data-do="shared">我发好了</button>`}`,
        };
      }
      // 照片尚未准备好时只说明「照片准备中」，不出现「分享到朋友圈」「我发好了」和主按钮
      return {
        title: '<h2 id="dlg-title" class="b">分享照</h2>',
        body: '<div class="photo-pending-box"><strong>照片准备中</strong><p>分享照即将开放。</p></div>',
      };
    }

    case 'pairPhoto': {
      const roster = extra.roster;
      const shareUrl = safeEntryUrl(CONFIG.entries.sharePhoto);
      const names = Array.isArray(roster?.people)
        ? roster.people.map(p => esc(p.name || '来宾')).join(' × ')
        : '';
      if (shareUrl && roster?.photoId) {
        const target = buildEntryWithPhotoId(shareUrl, roster.photoId);
        return {
          title: '<h2 id="dlg-title" class="b">相识照</h2>',
          body: `${names ? `<p><b>${names}</b></p>` : ''}
            <p>双方都已同意合影，点击下方查看相识照。</p>
            <a class="btn r full" href="${esc(target)}">打开相识照</a>`,
        };
      }
      return {
        title: '<h2 id="dlg-title" class="b">相识照</h2>',
        body: `${names ? `<p><b>${names}</b></p>` : ''}
          <div class="photo-pending-box"><strong>照片准备中</strong><p>双方已同意合影，照片准备好后会显示在这里。</p></div>`,
      };
    }

    case 'ask':
      return {title:'<h2 id="dlg-title" class="b">一起交朋友</h2>',
        body:`<p>是否愿意寻找志同道合的朋友？</p>
        <p>其他来宾只能看到你的昵称和你确认对外显示的资料，看不到姓名、手机等隐私信息。</p>
        ${profileTip}
        <button class="btn r full" data-do="open">是，查看我的报名资料</button>
        <button class="btn ghost full" data-do="decline-public">否，暂不</button>`};
    case 'person': {
      const cardRel = state.cards.find(c => c.person?.id === extra.personId);
      const visible=[...state.guests,...state.recommendations, ...state.cards.map(c=>c.person)].some(p=>p.id===extra.personId);
      const person=visible && extra.person;
      if (!person) {
        return {
          title: '<h2 id="dlg-title" class="b">来宾名帖</h2>',
          body: '<p>对方已关闭公开或资料暂不可看。</p>',
        };
      }
      const p = person.profile || {};
      const rawName = p.nickname || '来宾';
      const longCls = isLongName(rawName) ? ' is-long' : '';
      const safeSite = safeEntryUrl(p.website);
      const labels = { agents:'AI Agent', doing:'近况', goal:'参会诉求', soul:'Soul', offer:'分享主题', want:'想认识谁' };
      const details = Object.entries(labels)
        .filter(([key]) => p[key]?.trim())
        .map(([key,label]) => `<dt>${label}</dt><dd>${longText(p[key])}</dd>`).join('');
      const photoRel = state.photos.find(c => c.person?.id === person.id);
      let cardBtn = handButton(person, 'btn r full');
      if (cardRel?.status === 'accepted') cardBtn = `${cardRel.wechat?.trim() ? `<p class="wx">微信号 · ${esc(cardRel.wechat)}</p>` : ''}<button type="button" class="btn sec full" data-card-act="stop" data-card-id="${esc(cardRel.id)}">收回名帖</button>`;
      else if (cardRel?.direction === 'sent') cardBtn = `<button type="button" class="btn sec full" data-card-act="withdraw" data-card-id="${esc(cardRel.id)}">撤回已递出的名帖</button>`;
      else if (cardRel?.direction === 'received') cardBtn = `<button type="button" class="btn r full" data-card-act="accept" data-card-id="${esc(cardRel.id)}">接受对方的名帖</button>`;

      let photoBtn = '';
      if (g?.bot && person.bot) {
        if (!photoRel) photoBtn = `<button type="button" class="btn sec full" data-photo-send="${esc(person.id)}">约拍相识照（需对方同意）</button>`;
        else if (photoRel.status === 'accepted') photoBtn = `<button type="button" class="btn sec full" data-pair-photo="${esc(photoRel.photoId || photoRel.id)}">相识照 · 照片准备中</button><button type="button" class="btn ghost full" data-photo-act="stop" data-photo-id="${esc(photoRel.id)}">取消合影授权</button>`;
        else if (photoRel.direction === 'received') photoBtn = `<button type="button" class="btn r full" data-photo-act="accept" data-photo-id="${esc(photoRel.id)}">同意一起拍相识照</button>`;
        else photoBtn = `<button type="button" class="btn sec full" data-photo-act="withdraw" data-photo-id="${esc(photoRel.id)}">相识照邀请中 · 撤回</button>`;
      }

      return {
        title: `<h2 id="dlg-title" class="nickname${longCls}">${esc(rawName)}</h2>`,
        body: `<div class="person-stage"><img src="${resolveBotImage(person.bot, person.id, 'full')}" alt=""></div>
          ${details || safeSite ? `<div class="bot-meta"><dl>${details}
            ${safeSite ? `<dt>网站或作品</dt><dd><a href="${esc(safeSite)}" target="_blank" rel="noopener noreferrer" style="color:var(--tian)">查看网站或作品</a></dd>` : ''}
          </dl></div>` : ''}
          ${cardBtn}${photoBtn}`,
      };
    }

    default:
      return { title: '', body: '' };
  }
}
