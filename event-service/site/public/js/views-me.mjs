import { esc, longText, nameSizeClass, resolveBotImage } from './art.mjs';
import { assetUrl } from './config.mjs';

export const fields = {
  nickname: '昵称',
  agents: '用过的 AI Agent',
  offer: '分享主题',
  doing: '公司／学校、角色、近况',
  goal: '参会诉求',
  soul: '描述自己的 soul',
  want: '想认识怎样的人',
  website:'网站或作品（选填）',
  wechat: '微信号',
};

export function loginFormHtml(state) {
  const status = state.loginError || state.codeMessage;
  return `<form class="lf" novalidate><p>用报名时的手机号登录</p>
    <input class="inp" type="tel" name="phone" inputmode="tel" autocomplete="tel" aria-label="报名手机号" placeholder="报名手机号" value="${esc(state.phoneInput)}">
    <div class="sms"><input class="inp" type="text" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" aria-label="短信验证码" placeholder="6 位验证码" value="${esc(state.codeInput)}">
    <button type="button" class="btn sec" data-do="send-code" ${state.sending ? 'disabled' : ''}>${state.sending ? '发送中' : '获取验证码'}</button></div>
    ${status ? `<small role="status">${esc(status)}</small>` : ''}
    <button type="submit" class="btn r full" ${state.loginBusy ? 'disabled' : ''}>${state.loginBusy ? '登录中…' : '登录'}</button></form>`;
}

const profVal = (v) =>
  String(v ?? '').trim() ? `<dd>${longText(v)}</dd>` : '<dd class="empty">未填写</dd>';

export function profileActions(g) {
  const allowed = g.sync === 'public' || g.sync === 'pending';
  const label = {public:'已授权 · 名帖已公开', pending:'已授权 · 待确认', revoked:'已撤回授权', declined:'暂未授权'};
  return `<div class="sync-actions">
    ${label[g.sync] ? `<span>${label[g.sync]}</span>` : ''}
    <button class="btn ${allowed?'sec':'r'}" data-do="open">授权同步资料</button>
    <button class="btn sec" data-do="edit-prof">修改资料</button>
    ${allowed?'<button class="btn ghost" data-do="pub">撤回授权</button>':''}</div>`;
}

// 「我的」整页渲染
export function renderMe(state) {
  if (!state.guest) {
    return `<div class="page is-gate view-in"><div class="gate" data-anchor="gate"><h1 class="b">还没登录</h1><img src="${assetUrl('assets/img/bot-xiaoman.webp')}" alt="" decoding="async"><div class="login">${loginFormHtml(state)}</div></div></div>`;
  }

  const g = state.guest;
  const name = g.profile.nickname || '来宾';
  return `<div class="page view-in"><div class="mebot"><div class="mebot-info">
    <h1 class="nickname${nameSizeClass(name)}">${esc(name)}</h1><p>已登录</p>
    ${profileActions(g)}</div>
    <div class="mebot-fig"><img src="${resolveBotImage(g.bot, g.id, 'full')}" alt=""></div></div>
    <h2 class="b sub">个人资料</h2><section class="prof"><dl>${Object.entries(fields)
      .map(([k, v]) => `<dt>${v}</dt>${profVal(g.profile[k])}`)
      .join('')}</dl></section>
    <button class="btn ghost out" data-do="out">退出登录</button></div>`;
}
