import {
  AGENDA,
  ARRIVAL_GUIDE,
  GALLERY,
  GUEST_SLOTS,
  HERO_SLIDES,
  PARTNERS,
  RECAP,
} from './public/js/content.mjs';
import { safeEntryUrl } from './public/js/config.mjs';
import { publicConfig } from './meta.mjs';
import { invalid, reject } from './inputs.mjs';

export function initial(env) {
  const assets = [...HERO_SLIDES.map(({ path, alt }) => ({ path, title: alt, thumb: path })), ...GALLERY].map(
    (item, i) => ({ ...item, id: 'base-' + i }),
  );
  return structuredClone({
    assets,
    hero: [assets[0].id],
    library: assets.slice(1).map((a) => a.id),
    agenda: AGENDA,
    speakers: GUEST_SLOTS,
    guide: ARRIVAL_GUIDE.map((g) => g.value),
    partners: PARTNERS.map((g) => g.items),
    recap: RECAP,
    entries: publicConfig(env).entries,
  });
}

export function published({ assets, hero, library, agenda,speakers,guide,partners,recap,entries }) {
  const byId = new Map(assets.map(({id,title,path,thumb,cover,src,dur}) => [id,{id,title,path,thumb,cover,src,dur}]));
  const items = library.map((id) => byId.get(id));
  return {
    agenda,speakers,guide,partners,recap,entries,
    hero: hero.map((id) => byId.get(id)),
    gallery: items.filter((a) => !a.src),
    videos: items.filter((a) => a.src),
  };
}

export async function readContent(db, env, tag) {
  const [row] = await db.read(
    'SELECT revision, CASE WHEN revision != ? THEN data END AS data FROM site_content WHERE id=1',
    tag ?? -1,
  );
  return { revision: row?.revision ?? 0, data: row ? row.data && JSON.parse(row.data) : initial(env) };
}

export async function visibleUpload(db,env,path) {
  if (!env.SITE_MEDIA_DIR || !path.startsWith('/uploads/')) return;
  const {data}=await readContent(db,env);
  const {hero,gallery,videos,partners,speakers}=published(data);
  const key=path.slice(1);
  if ([...hero,...gallery,...videos].some(a=>[a.path,a.thumb,a.cover,a.src].includes(key)) ||
    partners.flat().some(p=>p.logo===key) || speakers.some(s=>s.avatar===key)) return env.SITE_MEDIA_DIR;
}

export async function publicContent(db, env, tag) {
  const { revision, data } = await readContent(db, env, tag);
  if (!data || revision === tag) return { status: 304, revision };
  return { status: 200, revision, body: published(data) };
}

export const audit = (actor, action) => [
  'INSERT INTO site_audit(actor,action,at) SELECT ?,?,? WHERE changes()>0',
  actor,
  action,
  new Date().toISOString(),
];

export async function saveContent(db, actor, revision, data, action, extra = []) {
  const [result] = await db.write([
    [
      `INSERT INTO site_content VALUES (1,1,?)
     ON CONFLICT(id) DO UPDATE SET revision=revision+1,data=excluded.data WHERE revision=?`,
      JSON.stringify(data),
      revision,
    ],
    audit(actor, action),
    ["INSERT INTO site_writes SELECT 'content:'||? WHERE changes()>0",crypto.randomUUID()],
    ...extra,
  ]);
  if (!result.rows_affected) reject(409, 'STALE', '内容已更新，请刷新后再操作。');
  return { revision: revision + 1, data };
}

export function edit(data, { section, value }) {
  const labels = {
    agenda: '议程',
    speakers: '嘉宾',
    guide: '到场须知',
    partners: '主办与协办',
    recap: '会后回看',
    entries: '入口',
  };
  if (section === 'media') {
    const { titles, hero, library, remove } = value;
    if (remove) data.assets = data.assets.filter((a) => a.id !== remove);
    const ids = new Set(data.assets.map((a) => a.id));
    for (const list of [hero, library]) {
      if (list.some((id) => !ids.has(id)) || new Set(list).size !== list.length) invalid('请核对素材顺序。');
    }
    for (const item of data.assets) item.title = titles[item.id].trim() || '未命名';
    if (value.note) data.assets.find((a) => a.id === value.note.id).note = value.note.text;
    if (value.cover) {
      const { id, path, thumb } = value.cover;
      Object.assign(
        data.assets.find((a) => a.id === id && a.src),
        { path, thumb, cover: path },
      );
    }
    data.hero = hero;
    data.library = library;
    return remove ? '删除素材' : '调整素材上架、标题或顺序';
  }
  if (!Object.hasOwn(labels, section)) invalid('栏目不存在。');
  if (section === 'entries' && Object.values(value).some((url) => url && !safeEntryUrl(url)))
    invalid('请填写有效网址。');
  if (section === 'recap') {
    for (const item of [...value.slides, ...value.videos]) {
      if (!safeEntryUrl(item.url)) invalid('请填写讲稿或录像网址。');
    }
  }
  if (section === 'speakers')
    value.forEach((s, i) => {
      s.shape = GUEST_SLOTS[i % GUEST_SLOTS.length].shape;
    });
  data[section] = value;
  return '修改' + labels[section];
}
