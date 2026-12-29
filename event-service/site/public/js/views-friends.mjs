// 未公开时只展示人数，公开后查看推荐与名帖。

import { profileActions } from './views-me.mjs';
import { CHK_IC, esc, isLongName, resolveBotImage } from './art.mjs';
import { DIR_BG } from './content.mjs';

export function handButton(person, classes = 'btn') {
  const name = esc(person.profile?.nickname || '来宾');
  return `<button type="button" class="${classes}" data-hand="${esc(person.id)}" aria-label="向${name}递名帖">递名帖</button>`;
}

function cardColumn(title, list, bg, direction) {
  const body = list.length === 0
    ? `<p class="ex-empty">${direction === 'received' ? '暂未收到名帖' : '暂未递出名帖'}</p>`
    : list.map(item => {
        const peer = item.person;
        const rawName = peer?.profile?.nickname || '来宾';
        const name = esc(rawName);
        const longCls = isLongName(rawName) ? ' is-long' : '';
        const img = resolveBotImage(peer?.bot, peer?.id, 'avatar');
        const statusText = item.status === 'accepted'
          ? '已互换名帖'
          : (direction === 'received' ? '等你回应' : '等待对方确认');
        let actions = '';
        if (direction === 'received' && item.status === 'pending') {
          actions = `<div class="ex-acts"><button type="button" class="btn w" data-card-act="accept" data-card-id="${esc(item.id)}">接受</button><button type="button" class="btn sec" data-card-act="decline" data-card-id="${esc(item.id)}">谢绝</button></div>`;
        } else if (direction === 'sent' && item.status === 'pending') {
          actions = `<div class="ex-acts"><button type="button" class="btn sec" data-card-act="withdraw" data-card-id="${esc(item.id)}">撤回</button></div>`;
        }
        if (item.status==='accepted') actions=`<p class="wx">微信号 · ${esc(item.wechat||'未填写')}</p><button class="btn sec" data-card-act="stop" data-card-id="${esc(item.id)}">收回名帖</button>`;
        return `<div class="ex-item"><div class="ex-row" data-person="${esc(peer?.id || '')}" role="button" tabindex="0"><img src="${img}" alt="" loading="lazy"><div><b class="nickname${longCls}">${name}</b><span class="ex-st">${statusText}</span></div></div>${actions}</div>`;
      }).join('');
  return `<section style="background:var(${bg})"><h2 class="b">${title}<span class="d">${list.length}</span></h2>${body}</section>`;
}


// 依据当前名帖收发状态渲染按钮
function cardActionBtn(person, cards) {
  const rel = cards.find(item => item.person?.id === person.id);
  if (!rel) {
    return handButton(person);
  }
  if (rel.status === 'accepted') {
    return `<button type="button" class="btn is-done" disabled>${CHK_IC}已互换</button>`;
  }
  if (rel.direction === 'sent') {
    return `<button type="button" class="btn is-done" disabled>${CHK_IC}已递出</button>`;
  }
  return `<button type="button" class="btn r" data-card-act="accept" data-card-id="${esc(rel.id)}">接受名帖</button>`;
}

// 方向底色映射
const bgOf = dir => DIR_BG[dir] || '--fen';

// 单条来宾横卡（昵称、方向、在做什么/想认识谁均为纯文本转义渲染）
function personRow(person, index, cards) {
  const dir = person.direction || '其他';
  const rawName = person.profile?.nickname || '来宾';
  const name = esc(rawName);
  const longCls = isLongName(rawName) ? ' is-long' : '';
  const doing = esc(person.profile?.doing || dir);
  const want = esc(person.profile?.want || person.profile?.offer || '');
  const img = resolveBotImage(person.bot, person.id, 'avatar');
  return `<article class="row" data-anchor="row-${index}" style="background:var(${bgOf(dir)})"><img src="${img}" alt="" loading="lazy" decoding="async"><div class="row-info" data-person="${esc(person.id)}" role="button" tabindex="0" aria-label="查看 ${name} 的名帖详情"><h3 class="nickname${longCls}">${name}</h3><p>${doing}</p>${want ? `<p class="row-w">${want}</p>` : ''}</div>${cardActionBtn(person, cards)}</article>`;
}

// 本人名帖横卡
function selfRow(guest) {
  const rawName = guest.profile?.nickname || '我';
  const name = esc(rawName);
  const longCls = isLongName(rawName) ? ' is-long' : '';
  const doing = esc([...(guest.profile?.doing || '来宾')].slice(0,72).join(''));
  const want = esc(guest.profile?.want || '');
  const img = resolveBotImage(guest.bot, guest.id, 'avatar');
  return `<article class="row" data-anchor="row-me" style="background:var(--fen)"><img src="${img}" alt="" loading="lazy" decoding="async"><div><h3 class="nickname${longCls}">${name}</h3><p>${doing}</p>${want ? `<p class="row-w">${want}</p>` : ''}</div><button type="button" class="btn" data-go="me">我的</button></article>`;
}

// 交朋友整页渲染
export function renderFriends(state) {
  const isPublic = Boolean(state.guest?.consents?.public?.enabled);


  const count = state.summary.publicCount;
  const heading = count ? `愿意交朋友的来宾 · ${count} 位` : '还没有来宾公开资料';
  if (!isPublic) {
    return `<div class="page view-in"><div class="craft-grid"><button class="guest-link" data-do="meet">${heading} ›</button></div>
      ${state.guest ? profileActions(state.guest) : '<button class="btn r full" data-do="meet">交个朋友</button>'}</div>`;
  }

  const recs=state.recommendations.slice(0,3);
  return `<div class="page view-in">
    <div class="crowdhead"><h1 class="b">匹配结果</h1><button class="btn sec" data-do="refresh-friends">刷新</button></div>
    <button class="guest-link" data-do="list">${heading} ›</button>
    ${recs.length?`<div class="duo">${recs.map(p=>`<article class="tie" style="background:var(${bgOf(p.direction)})">
      <div class="tie-head${isLongName(p.profile.nickname||'来宾')?' is-long-head':''}" data-person="${esc(p.id)}" role="button" tabindex="0"><div>
      <b class="craftn">${esc(p.type || '')}</b><p class="want">${esc(p.reason)}</p></div><h3 class="nickname${isLongName(p.profile.nickname||'来宾')?' is-long':''}">${esc(p.profile.nickname||'来宾')}</h3></div>
      <img src="${resolveBotImage(p.bot,p.id,'full')}" alt="">${cardActionBtn(p,state.cards)}</article>`).join('')}</div>`:'<div class="rec-empty">活动期间会为你匹配朋友，稍后再来看看。</div>'}
    <h2 class="b sub">名帖往来</h2><p class="auth-note">双方同意后才能互看微信号。</p><div class="ex">${cardColumn('收到',state.cards.filter(i=>i.direction==='received'),'--lv','received')}${cardColumn('递出',state.cards.filter(i=>i.direction==='sent'),'--qing','sent')}</div>
    ${profileActions(state.guest)}
    <h2 class="b sub">全部名帖</h2>
    <div class="row-list">${state.guests.map((p,i)=>personRow(p,i,state.cards)).join('')}${selfRow(state.guest)}</div>${state.more?'<button class="btn sec full" data-do="more-guests">查看更多</button>':''}</div>`;
}
