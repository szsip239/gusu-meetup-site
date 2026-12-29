// 前端状态管理与 /api/site 后端协调层（直接复用 site-client.mjs，不另写连接与重连逻辑）

import { SiteError, siteClient } from '../site-client.mjs';
import { hasServerBotImage } from './art.mjs';
import { applyServerConfig } from './config.mjs';

const DRAFT_PREFIX = 'gusu27_draft_';
const PENDING_CHECKIN_KEY = 'gusu27_pending_checkin';

// 生成符合服务端 validId 校验的 UUIDv4（兼容私网 HTTP 与旧版移动 WebView）
export function makeUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// 读取本机 JSON 存储（容错禁用存储或隐私模式）
function readStore(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStore(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式或存储受限时静默降级为内存态
  }
}

// 统一将后端错误码与网络异常转为明确人话（429 等服务端已有文案直接原样展示，不另写一份）
export function friendlyError(error, context = '') {
  if (error instanceof SiteError) {
    if (error.code === 'TRY_LATER' || error.status === 429) {
      return error.message || '尝试次数太多，请过几分钟再试。';
    }
    if (error.code === 'SIGN_IN_FAILED' || error.status === 401) {
      if (error.message) return error.message;
      return '登录状态已失效，请重新登录。';
    }
    if (error.code === 'OFFLINE' || error.status === 503) {
      if (context === 'profile') {
        return '网络繁忙，资料还没存上，内容还留在这里，稍后再点保存。';
      }
      return error.message || '活动服务暂时不可用，请稍后再试。';
    }
    if (error.status === 400 && error.message) {
      return context === 'profile' ? `资料还没存上：${error.message}` : error.message;
    }
    return error.message || '操作暂时失败，请稍后再试。';
  }
  const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offlineNow || error instanceof TypeError) {
    if (context === 'profile') return '网络断开了，资料还没存上，内容还留在这里，连上网后再点保存。';
    if (context === 'checkin') return '网络断开了，签到已先记下，连上网会自动提交。';
    if (context === 'login' || context === 'recover') return '网络断开了，暂时无法登录，连上网后再试。';
    if (context === 'consent') return '网络断开了，开关还没改好，连上网后再试。';
    return '网络断开了或暂时连不上，请稍后再试。';
  }
  return '请求未能完成，请稍后再试。';
}

const met = cards => cards.some(c=>c.direction==='sent'||c.status==='accepted');

export function completedTasks(state) {
  const done = new Set();
  const guest = state.guest;
  if (!guest) return done;
  if (guest.progress?.checkedInAt) done.add('sign');
  if (guest.progress?.heardAt) done.add('hear');
  if (guest.consents?.public?.enabled && (guest.progress?.met || met(state.cards))) {
    done.add('meet');
  }
  return done;
}

// 依据 URL 仅读取栏目切换（严禁读取 login/public/done/sent/shared/phase 等演示参数）
function readInitialTab() {
  if (typeof location === 'undefined') return 'home';
  const hash = new URLSearchParams(location.hash.slice(1));
  const tab = hash.get('tab');
  return ['home', 'friends', 'me'].includes(tab) ? tab : 'home';
}

// 创建前端应用状态容器与动作集合
export function createStore({ baseUrl, onChange, onPeerBot, onToast, onContent, onDetail }) {
  const client = siteClient(baseUrl);
  let checkInAbort = null;
  let stopSocket = null;
  let flushingCheckIn = false;
  let listTimer;
  const changedGuests = new Set();
  let activeRefreshPromise = null;
  let portraitTimer = null;
  let portraitSig = '';
  let portraitTries = 0;

  // 生成当前 Bot 外观签名，用于辨别换装后是否拿到对应的新图
  function appearanceSig(bot) {
    if (!bot?.appearance) return '';
    return `${bot.botId || ''}:${JSON.stringify(bot.appearance)}`;
  }

  function stopPortraitWatch() {
    clearTimeout(portraitTimer);
    portraitTimer = null;
    portraitSig = '';
    portraitTries = 0;
  }

  // 认领或换装后，仅当当前 Bot 尚无真实外观图时做短时回读 /me，拿到图或切换外观后立刻停止
  function watchBotPortrait(bot) {
    if (!bot || hasServerBotImage(bot)) {
      stopPortraitWatch();
      return;
    }
    const sig = appearanceSig(bot);
    if (!sig) return;
    if (portraitSig === sig && portraitTimer) return;
    stopPortraitWatch();
    portraitSig = sig;
    portraitTries = 0;
    const pollOnce = async () => {
      portraitTimer = null;
      if (!state.guest?.bot || appearanceSig(state.guest.bot) !== sig) {
        stopPortraitWatch();
        return;
      }
      if (hasServerBotImage(state.guest.bot) || portraitTries >= 12) {
        stopPortraitWatch();
        return;
      }
      portraitTries++;
      try {
        const data = await client.request('/me');
        const nextGuest = data.guest ?? null;
        if (!nextGuest?.bot || appearanceSig(nextGuest.bot) !== sig) {
          stopPortraitWatch();
          return;
        }
        if (hasServerBotImage(nextGuest.bot)) {
          state.guest = nextGuest;
          stopPortraitWatch();
          notify();
          return;
        }
      } catch {
        // 渲染进程暂不可用或网络波动时静默保持通用图，不打扰来宾
      }
      if (portraitTries < 12 && state.guest?.bot && appearanceSig(state.guest.bot) === sig) {
        portraitTimer = setTimeout(pollOnce, 600);
      } else {
        stopPortraitWatch();
      }
    };
    portraitTimer = setTimeout(pollOnce, 600);
  }

  const failures = new Map();
  function contentStatus(ok) {
    const changed = failures.has('content') === ok;
    if (ok) failures.delete('content');
    else failures.set('content', '服务暂不可用，请稍后重试。');
    if (changed) notify();
  }

  const state = {
    tab: readInitialTab(),
    loading: true,
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    socketReady: false,
    // 服务端汇总（阶段按服务端时间判定，人数来自服务端公开来宾，不写死 64）
    summary: {
      serverTime: null,
      phase: 'before',
      publicCount: 0,
      directions: [
        { direction: '写代码', count: 0 },
        { direction: '做产品', count: 0 },
        { direction: '做设计', count: 0 },
        { direction: '做内容', count: 0 },
        { direction: '其他', count: 0 },
      ],
    },
    guest: null,
    guests: [],
    recommendations: [],
    cards: [],
    photos: [],
    // 界面局部状态
    dir: '全部',
    sending:false,codeMessage:'',
    phoneInput: '',
    codeInput: '',
    loginError: '',
    loginBusy: false,
    profileError: '',
    profileBusy: false,
    consentBusy: false,
    botBusy: false,
    botStyle: 'hat',
    // 本机持久化的未保存资料草稿与待确认签到回执
    draft: null,
    pendingCheckIn: readStore(PENDING_CHECKIN_KEY),
    justDone: null,
    signHold: false,
    signHoldTimer: null,
    get netError() { return failures.values().next().value || ''; },
    viewingGuestId: null,
  };

  const notify = () => onChange?.();
  const toast = msg => onToast?.(msg);

  // 出图通知有时比单人资料响应先到，按同一份外观的标记合并。
  const readyPortraits = new Set();
  function applyPortrait(bot) {
    const pending = bot?.pendingPortrait;
    if (!pending || !readyPortraits.has(pending.event)) return false;
    bot.imageUrl = pending.imageUrl;
    bot.fullImageUrl = pending.fullImageUrl;
    delete bot.pendingPortrait;
    return true;
  }

  function socialPeople() {
    return [...state.guests, ...state.recommendations,
      ...state.cards.map(item => item.person), ...state.photos.map(item => item.person)];
  }

  function portraitReady(event) {
    readyPortraits.add(event);
    const peers = new Map();
    for (const person of socialPeople()) {
      if (applyPortrait(person?.bot)) peers.set(person.id, person.bot);
    }
    if (applyPortrait(state.guest?.bot)) {
      stopPortraitWatch();
      notify();
    } else {
      for (const [id, bot] of peers) onPeerBot(id, bot);
    }
  }

  async function refreshBot(suffix) {
    if (state.tab === 'home' || !state.guest?.consents.public.enabled) return;
    const matches = person => person?.id.endsWith(suffix);
    if (state.tab === 'me' && !state.cards.some(item => matches(item.person))) return;
    const people = socialPeople().filter(matches);
    if (!people.length) return;
    try {
      const { person } = await client.request('/guests/' + people[0].id);
      applyPortrait(person.bot);
      for (const peer of people) peer.bot = person.bot;
      onPeerBot(person.id, person.bot);
    } catch (error) {
      if (error instanceof SiteError && [401, 403, 404].includes(error.status)) return;
      toast(friendlyError(error));
    }
  }

  // 加载当前登录账号对应的本机草稿
  function loadDraftFor(guest) {
    if (!guest) return null;
    return readStore(DRAFT_PREFIX + guest.id);
  }

  function saveDraft(draft) {
    state.draft = draft;
    if (state.guest) writeStore(DRAFT_PREFIX + state.guest.id, draft);
  }

  function clearDraft() {
    if (state.guest) writeStore(DRAFT_PREFIX + state.guest.id, null);
    state.draft = null;
  }

  function setPendingCheckIn(entry) {
    state.pendingCheckIn = entry;
    writeStore(PENDING_CHECKIN_KEY, entry);
  }

  // 未登录或撤回公开后立即清空一切他人资料缓存
  function clearSocial() {
    state.guests = [];
    state.recommendations = [];
    state.cards = [];
    state.photos = [];
    changedGuests.clear();
  }

  // 同步服务端汇总（阶段、公开人数、配置）
  async function refreshSummary() {
    try {
      const data = await client.request('/summary');
      state.summary = {
        serverTime: data.serverTime,
        phase: data.phase,
        publicCount: data.publicCount ?? 0,
        directions: Array.isArray(data.directions) ? data.directions : state.summary.directions,
      };
      applyServerConfig(data.config);
      failures.delete('summary');
      return true;
    } catch (error) {
      failures.set('summary', friendlyError(error));
      return false;
    }
  }

  async function refreshPart(part, changed, append=false) {
    if (!state.guest?.consents.public.enabled) return;
    // 200 个变更标记约占 5 KB，开场 800 人同批变更时改读一次完整名单。
    const query = append ? '?offset='+state.guests.length : changed?.size && changed.size <= 200 ? '?changed=' + [...changed].join(',') : '';
    try {
      const data = await client.request('/' + part + query);
      if (!state.guest?.consents.public.enabled) return;
      if(part==='guests'&&!changed) state.more=data.more;
      if(append) state.guests.push(...data.people);
      else if (part === 'guests' && query) {
        const keep = state.guests.filter(p => !changed.has(p.id.slice(-24)));
        state.guests = keep.concat(data.people).sort((a, b) => a.id < b.id ? -1 : 1);
      } else {
        state[part] = data.people ?? data.items;
      }
      if (part === 'cards') state.guest.progress.met = met(state.cards);
      for (const item of state[part]) applyPortrait((item.person ?? item).bot);
    } catch (error) {
      if (error instanceof SiteError && (error.status === 401 || error.status === 403)) clearSocial();
      else toast(friendlyError(error));
    }
  }

  async function refreshList(changed) {
    if (state.tab !== 'friends') return;
    if (!state.guest?.consents.public.enabled) return refreshSummary();
    const tasks = [refreshPart('guests', changed)];
    tasks.push(refreshPart('recommendations'));
    await Promise.all(tasks);
  }

  function refreshSocial() {
    return Promise.all([refreshList(), refreshPart('cards'), refreshPart('photos')]);
  }

  // 拉取 /me 并将账号状态与本机草稿对齐
  async function refreshMe(checkCards = false) {
    try {
      const data = await client.request('/me');
      if (state.guest?.sync === 'public' && data.guest?.sync !== 'public') clearDraft();
      if (state.guest && !data.guest) {
        clearSession();
        state.tab = 'me';
        notify();
      }
      state.guest = data.guest ?? null;
      if (state.guest) {
        state.botStyle = state.guest.bot?.appearance?.headwear ?? state.botStyle;
        if (!state.draft) state.draft = loadDraftFor(state.guest);
        if (state.guest.progress?.checkedInAt && state.pendingCheckIn) {
          setPendingCheckIn(null);
        }
        if (state.guest.consents?.public?.enabled) {
          if (state.tab === 'friends') await refreshSocial();
          else if (checkCards) await refreshPart('cards');
        } else {
          clearSocial();
        }
        watchBotPortrait(state.guest.bot);
      } else {
        clearSocial();
        state.draft = null;
        stopPortraitWatch();
      }
      failures.delete('me');
      return true;
    } catch (error) {
      failures.set('me', friendlyError(error));
      return false;
    }
  }

  // 触发签到完成后的 650ms 防连点打勾态
  function markCheckInConfirmed(checkedInAt, message = '签到好了') {
    if (state.guest) {
      state.guest = {
        ...state.guest,
        progress: { ...state.guest.progress, checkedInAt },
      };
    }
    setPendingCheckIn(null);
    state.justDone = 'sign';
    state.signHold = true;
    notify();
    state.justDone = null;
    toast(message);
    clearTimeout(state.signHoldTimer);
    state.signHoldTimer = setTimeout(() => {
      state.signHold = false;
      notify();
    }, 650);
  }

  // 轮询 202 待确认签到回执，确认后自动转为已签到
  async function watchPendingReceipt(receiptId) {
    checkInAbort?.abort();
    checkInAbort = new AbortController();
    const { signal } = checkInAbort;
    try {
      const receipt = await client.waitForCheckIn(receiptId, signal);
      if (receipt?.status === 'confirmed') {
        markCheckInConfirmed(receipt.checkedInAt, '签到已确认');
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
      setPendingCheckIn(null);
      toast(friendlyError(error, 'checkin'));
      notify();
    }
  }

  // 联网或 WebSocket 恢复后自动补发本机暂存的离线签到，或继续追查 202 回执
  async function flushPendingCheckIn() {
    if (flushingCheckIn || !state.pendingCheckIn) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    flushingCheckIn = true;
    const current = state.pendingCheckIn;
    try {
      if (current.state === 'pending') {
        flushingCheckIn = false;
        await watchPendingReceipt(current.id);
        return;
      }
      const res = await client.checkIn({ id: current.id, phone: current.phone || undefined });
      if (res.status === 'confirmed') {
        markCheckInConfirmed(res.checkedInAt, '网络已恢复，签到已确认');
      } else if (res.status === 'pending') {
        setPendingCheckIn({ id: res.id || current.id, state: 'pending', phone: current.phone || '' });
        notify();
        flushingCheckIn = false;
        await watchPendingReceipt(res.id || current.id);
        return;
      }
    } catch (error) {
      if (error instanceof SiteError && error.status !== 503) {
        // 明确业务拒绝（如号码无效/限频），清除无效队列并如实提示
        setPendingCheckIn(null);
        toast(friendlyError(error, 'checkin'));
        notify();
      }
      // 网络仍断或 503 时保留队列，等待下次联网/重连自动重试
    } finally {
      flushingCheckIn = false;
    }
  }

  // 切页、回前台时同步最新汇总与登录态
  async function refreshActive() {
    if (activeRefreshPromise) return activeRefreshPromise;
    activeRefreshPromise = (async () => {
      await Promise.all([refreshSummary(), (state.guest || failures.has('me')) && refreshMe()]);
      notify();
    })().finally(() => {
      activeRefreshPromise = null;
    });
    return activeRefreshPromise;
  }

  // 第一条变化定下刷新时间，后来的变化只合并，不推迟已排定的读取。
  function queueListChange(suffix) {
    if (state.tab !== 'friends' || document.visibilityState === 'hidden') return;
    changedGuests.add(suffix);
    if (listTimer) return;
    listTimer = setTimeout(async () => {
      listTimer = null;
      const batch = new Set(changedGuests);
      changedGuests.clear();
      if (!batch.size || state.tab !== 'friends' || document.visibilityState === 'hidden') return;
      await refreshList(batch);
      notify();
    }, 10000 + Math.random() * 10000);
  }

  function removeGuest(suffix) {
    const keep = item => !(item.person ?? item).id.endsWith(suffix);
    changedGuests.delete(suffix);
    for (const part of ['guests', 'recommendations', 'cards', 'photos']) {
      state[part] = state[part].filter(keep);
    }
    notify();
  }

  // 首次启动：拉取服务端状态 + 接入现有 WebSocket 连接与断网重连监听
  async function init() {
    state.loading = true;
    await Promise.all([refreshSummary(), refreshMe()]);
    state.loading = false;
    notify();

    let pending;
    function connected() {
      if (!state.online) {
        state.online = true;
        notify();
      }
      onContent();
      flushPendingCheckIn();
      if (!pending) pending = setTimeout(async () => {
        pending = null;
        if (failures.has('summary')) refreshSummary().then(notify);
        const previousError = state.netError;
        await refreshMe(true);
        if (state.guest || state.netError !== previousError) notify();
        if (state.guest?.consents.public.enabled) onDetail?.();
      }, Math.random() * 1100);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', connected);
      window.addEventListener('offline', () => {
        state.online = false;
        state.socketReady = false;
        notify();
      });
    }

    stopSocket = client.connect(ready => {
      state.socketReady = ready;
      if (ready) connected();
    }, event => {
      if (event === 'content') onContent();
      if (event.startsWith('stop:') && state.cards.some(c=>c.id.endsWith(event.slice(5)))) {
        state.cards=state.cards.filter(c=>!c.id.endsWith(event.slice(5)));
        state.guest.progress.met=met(state.cards);
        notify();
      }
      if (event === 'cards' || event === 'photos') refreshPart(event).then(notify);
      if (event.startsWith('guests:')) queueListChange(event.slice(7));
      if (/^(remove|unbind):/.test(event) && state.guest?.id.endsWith(event.slice(7))) {
        refreshMe().then(notify);
        return;
      }
      if(event.startsWith('unbind:')){
        const keep=c=>!c.person.id.endsWith(event.slice(7));
        state.cards=state.cards.filter(keep);
        state.photos=state.photos.filter(keep);
        notify();
      }
      if (event.startsWith('remove:')) {
        if (state.guest?.consents.public.enabled) removeGuest(event.slice(7));
        else queueListChange(event.slice(7));
      }
      if (event.startsWith('bot:')) refreshBot(event.slice(4));
      if (event.startsWith('portrait:')) portraitReady(event);
    });

    if (state.pendingCheckIn) {
      flushPendingCheckIn();
    }
  }

  async function sendCode() {
    state.sending=true;
    state.loginError='';
    notify();
    try {
      const result=await client.request('/codes','POST',{phone:state.phoneInput});
      state.codeMessage=result.message;
    } catch(error) {state.loginError=friendlyError(error);}
    finally {state.sending=false;notify();}
  }

  async function submitLogin({phone,code}) {
    state.loginBusy=true;
    state.loginError='';
    notify();
    try {
      await client.request('/login','POST',{phone,code});
      await Promise.all([refreshMe(),refreshSummary()]);
      state.codeInput=state.codeMessage='';
      return true;
    } catch(error) {state.loginError=friendlyError(error);return false;}
    finally {state.loginBusy=false;notify();}
  }

  async function prepareProfile(publish) {
    const g=state.guest;
    let registration={};
    if (publish) {
      try {({registration}=await client.request('/registration','POST',{yes:true}));}
      catch(error){toast(friendlyError(error));return false;}
    }
    state.draft={...g.profile,...state.draft};
    state.filled=[];
    state.syncMessage='';
    if (publish) {
      if (!g.consents.public.enabled) g.sync='pending';
      const entries=Object.entries(registration).filter(([,value])=>value.trim());
      for(const [key,value] of entries) {
        if(state.draft[key]?.trim()) continue;
        state.draft[key]=value;
        state.filled.push(key);
      }
      state.syncMessage=!entries.length?'暂无可同步的报名资料，可自行填写。':
        state.filled.length?'已补入空栏，确认保存后才对外显示。':'已有内容已保留，没有可补充的空栏。';
      notify();
    }
    state.profileError='';
    return true;
  }

  // 退出登录（清理服务端会话、本机草稿与他人资料）
  function clearSession() {
    checkInAbort?.abort();
    stopPortraitWatch();
    clearDraft();
    setPendingCheckIn(null);
    clearSocial();
    state.guest = null;
    state.phoneInput = '';
    state.codeInput = '';
    state.codeMessage='';
    state.loginError = '';
    state.dir = '全部';
  }

  async function logout() {
    try {
      await client.request('/logout', 'POST', {});
    } catch (error) {
      toast(friendlyError(error));
      return false;
    }
    clearSession();
    await refreshSummary();
    notify();
    toast('已退出登录');
    return true;
  }

  // 发起签到（支持 200 立即确认、202 排队等待、断网本机暂存并自动重试）
  async function doCheckIn() {
    if (state.signHold) return;
    if (state.guest?.progress?.checkedInAt) {
      toast('已签到');
      return;
    }
    if (state.pendingCheckIn?.state === 'pending') {
      toast('已收到，正在等待确认');
      return;
    }
    const id = state.pendingCheckIn?.id || makeUuidV4();
    setPendingCheckIn({ id, state: 'offline', phone: '' });
    notify();
    try {
      const res = await client.checkIn({ id });
      if (res.status === 'confirmed') {
        markCheckInConfirmed(res.checkedInAt, '签到好了');
      } else if (res.status === 'pending') {
        setPendingCheckIn({ id: res.id || id, state: 'pending', phone: '' });
        toast(res.message || '已收到，稍后确认');
        notify();
        watchPendingReceipt(res.id || id);
      }
    } catch (error) {
      if (error instanceof SiteError && error.status !== 503) {
        setPendingCheckIn(null);
        toast(friendlyError(error, 'checkin'));
      } else {
        // 断网或 503 保持暂存态，待联网后自动重送同一 UUID
        toast(friendlyError(error, 'checkin'));
      }
      notify();
    }
  }

  // 标记「学到」完成
  async function markHeard() {
    try {
      const res = await client.request('/heard', 'POST', {});
      state.guest = res.guest;
      state.justDone = 'hear';
      notify();
      state.justDone = null;
      return true;
    } catch (error) {
      toast(friendlyError(error));
      return false;
    }
  }

  // 标记「我发好了」完成（仅本人点击确认时调用）
  async function markShared() {
    try {
      const res = await client.request('/shared', 'POST', {});
      state.guest = res.guest;
      notify();
      toast('已记为发好了');
      return true;
    } catch (error) {
      toast(friendlyError(error));
      return false;
    }
  }

  async function saveProfile(formValues,publish) {
    const payload=formValues;
    const c=state.guest.consents;
    if ((publish || c.public.enabled) && !payload.nickname?.trim()) {
      state.profileError='请填写公开显示的昵称。';
      return false;
    }
    const consents=publish ? {public:c.public.version} : undefined;
    state.profileBusy = true;
    state.profileError = '';
    notify();
    try {
      const saved = await client.request('/profile', 'PUT', { profile: payload,consents });
      state.guest = saved.guest;
      clearDraft();
      if (state.tab==='friends' && saved.guest.consents.public.enabled) await refreshSocial();
      if (!publish) toast('资料已保存');
      return true;
    } catch (error) {
      state.profileError = friendlyError(error, 'profile');
      return false;
    } finally {
      state.profileBusy = false;
      notify();
    }
  }

  // 更新公开授权（版本和说明文字均取自服务端返回）
  async function updateConsents(selection, successMsg = '') {
    if (!state.guest) return false;
    state.consentBusy = true;
    state.profileError = '';
    notify();
    try {
      const res = await client.request('/profile', 'PUT', { consents: selection });
      state.guest = res.guest;
      if (!state.guest.consents.public.enabled) {
        clearDraft();
        clearSocial();
        if (state.tab === 'friends') await refreshSummary();
      }
      if (successMsg) toast(successMsg);
      return true;
    } catch (error) {
      if (error instanceof SiteError && error.code === 'CONSENT_CHANGED') {
        await refreshMe();
      }
      const msg = friendlyError(error, 'consent');
      state.profileError = msg;
      toast(msg);
      return false;
    } finally {
      state.consentBusy = false;
      notify();
    }
  }

  async function changeConnection(part, id, body, message) {
    try {
      await client.request('/' + part + (id ? '/' + id : ''), 'POST', body);
      await refreshPart(part);
      if (part === 'cards' && !id) state.justDone = 'meet';
      notify();
      state.justDone = null;
      toast(message);
      return true;
    } catch (error) {
      if (error instanceof SiteError && error.code === 'CONNECTION_CHANGED') await refreshPart(part);
      toast(friendlyError(error));
      notify();
      return false;
    }
  }

  const sendCard = to => changeConnection('cards', null, { to }, '名帖递出去了');
  const sendPhotoInvite = to => changeConnection('photos', null, { to }, '已发出相识照邀请，对方同意后生效');

  function actCard(id, action) {
    const labels = { accept: '已接受名帖', decline: '已谢绝该名帖', withdraw: '已撤回名帖', stop: '已解除名帖交换' };
    return changeConnection('cards', id, { action }, labels[action] || '状态已更新');
  }

  function actPhoto(id, action) {
    const labels = { accept: '双方已同意相识照，照片准备中', decline: '已婉拒相识照', withdraw: '已撤回邀请', stop: '已取消同框授权' };
    return changeConnection('photos', id, { action }, labels[action] || '状态已更新');
  }

  // 读取双方已同意的相识照真实名册（GET /api/site/photos/:id）
  async function fetchPhotoRoster(photoId) {
    try {
      return await client.request('/photos/' + photoId);
    } catch (error) {
      toast(friendlyError(error));
      return null;
    }
  }

  // 认领 Bot 或随机换身打扮（保留 botId 与 finish 质感）
  async function claimOrDress(style) {
    state.botBusy = true;
    notify();
    try {
      const endpoint = state.guest?.bot ? '/appearance' : '/claim';
      const res = await client.request(endpoint, 'POST', { style });
      state.guest = res.guest;
      state.botStyle = state.guest.bot?.appearance?.headwear ?? style;
      watchBotPortrait(state.guest.bot);
      toast('造型已保存');
      return true;
    } catch (error) {
      toast(friendlyError(error));
      return false;
    } finally {
      state.botBusy = false;
      notify();
    }
  }

  function destroy() {
    checkInAbort?.abort();
    stopPortraitWatch();
    clearTimeout(listTimer);
    clearTimeout(state.signHoldTimer);
    stopSocket?.();
  }

  return {
    state,
    contentStatus,
    init,
    destroy,
    async loadMore(){await refreshPart('guests',null,true);notify();},
    async detail(id){
      try{return (await client.request('/guests/'+id)).person;}
      catch(error){toast(friendlyError(error));}
    },
    refreshActive,
    refreshSummary,
    refreshMe,
    refreshSocial,
    async declineRegistration(){
      try {
        await client.request('/registration','POST',{yes:false});
        clearDraft();
        clearSocial();
        state.guest.consents.public.enabled=false;
        state.guest.sync='declined';
        notify();
        await refreshActive();
        return true;
      } catch(error) {
        toast(friendlyError(error));
        return false;
      }
    },
    sendCode,prepareProfile,submitLogin,
    logout,
    doCheckIn,
    markHeard,
    markShared,
    saveProfile,
    updateConsents,
    sendCard,
    actCard,
    sendPhotoInvite,
    actPhoto,
    fetchPhotoRoster,
    claimOrDress,
    saveDraft,
    clearDraft,
    loadDraftFor,
    flushPendingCheckIn,
  };
}
