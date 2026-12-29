import { requestCode,digest } from './sms.mjs';
import { publicContent } from './publication.mjs';
import { createPortraitQueue } from '../bot-portraits/queue.mjs';
import { accountState, createAccounts, registrationChoice, response } from './accounts.mjs';
import { Unavailable } from './db.mjs';
import { InputError, reject, pickProfile } from './inputs.mjs';
import { createMeta } from './meta.mjs';
import { createSocial } from './social.mjs';

export const offline = () => response({ code: 'OFFLINE', error: '服务暂不可用，请稍后重试。' }, 503);

export function app(db, blocked, env = process.env, preview = false) {
  const accounts = createAccounts(db, blocked, env, preview);
  const social = createSocial(db, accounts);
  const meta = createMeta(db, env);
  // 独立进程渲染 Bot 外观图：配置 PORTRAIT_CACHE 时启用队列读写
  const portraits = env.PORTRAIT_CACHE
    ? createPortraitQueue({
      directory: env.PORTRAIT_CACHE,
      assetPrefix: env.GUSU_SITE_ASSET_PREFIX || '',
    })
    : null;

  // 为单个 Bot 附加已渲染的真实头像与全身图地址（读缓存目录出错时照原样返回，不阻塞接口）
  async function addBotImages(bot, enqueue = false) {
    if (!bot || !portraits) return bot;
    try {
      const images = await (enqueue ? portraits.request(bot) : portraits.lookup(bot));
      return images
        ? { ...bot, imageUrl: images.avatar, fullImageUrl: images.full }
        : { ...bot, pendingPortrait: portraits.pendingPortrait(bot) };
    } catch (error) {
      console.error('服务请求未完成');
      return bot;
    }
  }

  // 为已登录来宾补充方向字段与 Bot 真实外观图（保持未登录时 { guest: null } 结构不变）
  async function enrichGuestState(state, row, enqueue = false) {
    if (!state?.guest || !row) return state;
    const [{ direction, rawDirection }, bot] = await Promise.all([
      social.guestDirection(row),
      addBotImages(state.guest.bot, enqueue),
    ]);
    return { ...state, guest: { ...state.guest, direction, rawDirection, bot } };
  }

  // 为授权通过后的公开资料、推荐与名帖列表附加已就绪的 Bot 真实外观图（仅 lookup，不额外入队）
  async function enrichSocialResult(result) {
    if (!portraits || !result?.body) return result;
    if (Array.isArray(result.body.people)) {
      result.body = {
        ...result.body,
        people: await Promise.all(result.body.people.map(async person => ({
          ...person,
          bot: await addBotImages(person.bot, false),
        }))),
      };
    } else if (result.body.person) {
      result.body = {
        ...result.body,
        person: {
          ...result.body.person,
          bot: await addBotImages(result.body.person.bot, false),
        },
      };
    } else if (Array.isArray(result.body.items)) {
      result.body = {
        ...result.body,
        items: await Promise.all(result.body.items.map(async item => ({
          ...item,
          person: item.person
            ? { ...item.person, bot: await addBotImages(item.person.bot, false) }
            : item.person,
        }))),
      };
    }
    return result;
  }

  return {
    checkIn: accounts.checkIn,
    portraitQueue: portraits,
    async handle(call) {
      try {
        const { path, method } = call;
        if(call.session) call={...call,session:digest(call.session,env)};
        if (method === 'GET' && path === '/content') return await publicContent(db, env, call.tag);
        if (method === 'GET' && path === '/summary') return await meta.summary();
        if (method === 'POST' && path === '/codes') return await requestCode(db,call,env,preview);
        if (method === 'POST' && path === '/login') {
          const result = await accounts.login(call);
          const signed = {...call, session:digest(result.cookies.session,env)};
          const row = await accounts.signedIn(signed);
          if (!row.appearance) await social.claim({...signed,path:'/claim',body:{}},row);
          return result;
        }
        const guest = await accounts.signedIn(call);
        if (method === 'GET' && path === '/me') return response(await enrichGuestState(accountState(guest), guest, true));
        if (!guest) reject(401, 'SIGN_IN_REQUIRED', '请先登录。');
        if (path === '/registration' && ['GET','POST'].includes(method)) {
          const owner=[guest.id,call.session];
          if(method==='POST'){
            if(typeof call.body.yes!=='boolean')reject(400,'CHOICE','请选择是否核对报名资料。');
            if (!call.body.yes) {
              await accounts.save({...call,body:{consents:{public:false}}},guest);
              return {...response({registration:{}}),publicId:guest.public && guest.id};
            }
            await db.write([registrationChoice(accounts.bindings(guest,call),1)]);
          }
          const [row]=await db.read('SELECT r.fields,d.fields AS sample FROM site_registration r JOIN site_guests ON r.guest=id LEFT JOIN site_demo d ON d.guest=id WHERE choice=1 AND id=? AND session=?',...owner);
          return response({registration:row?pickProfile({...JSON.parse(row.sample||'{}'),...Object.fromEntries(Object.entries(JSON.parse(row.fields)).filter(([,v])=>v))},true):{}});
        }
        if (method === 'POST' && path === '/logout') return await accounts.logout(call, guest);
        if (method === 'PUT' && path === '/profile') {
          const saved = await accounts.save(call, guest);
          if (saved.body?.guest) {
            const fresh = await accounts.signedIn(call);
            saved.body = await enrichGuestState(saved.body, fresh ?? guest, false);
          }
          return saved;
        }
        if (method === 'PUT' && path === '/direction') return await social.setDirection(call, guest);
        if (method === 'POST' && (path === '/claim' || path === '/appearance')) {
          const claimed = await social.claim(call, guest);
          if (claimed.body?.guest) {
            const fresh = await accounts.signedIn(call);
            claimed.body = await enrichGuestState(claimed.body, fresh ?? guest, true);
          }
          return claimed;
        }
        if (method === 'POST' && (path === '/heard' || path === '/shared')) {
          const updated = await social.progress(call, guest);
          if (updated.body?.guest) {
            const fresh = await accounts.signedIn(call);
            updated.body = await enrichGuestState(updated.body, fresh ?? guest, false);
          }
          return updated;
        }
        if (method === 'GET' && /^\/(guests(?:\/bot-[a-f0-9-]+)?|recommendations)$/.test(path)) {
          return await enrichSocialResult(await social.guests(call, guest));
        }
        const related = path.match(/^\/(cards|photos)(?:\/([a-f0-9-]{36}))?$/);
        if (related && ['GET', 'POST'].includes(method)) {
          const res = await social.connections(call, guest, related[1] === 'cards' ? 'card' : 'photo', related[2]);
          return method === 'GET' ? await enrichSocialResult(res) : res;
        }
        return response({ code: 'NOT_FOUND' }, 404);
      } catch (error) {
        if (error instanceof Unavailable) return offline();
        if (error instanceof InputError) return response({ code: error.code, error: error.message }, error.status);
        throw error;
      }
    },
  };
}
