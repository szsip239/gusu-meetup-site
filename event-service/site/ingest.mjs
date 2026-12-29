import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { managedUpload } from './production/cos/media-keys.mjs';
import { upload } from './media.mjs';
import { readContent, saveContent } from './publication.mjs';
import { invalid } from './inputs.mjs';

// 独立保存来源和桶清理记录，旧网关也不会把它们放进公开内容。
export const mediaIndex = `CREATE TABLE IF NOT EXISTS site_media_index (
 id TEXT PRIMARY KEY, source TEXT UNIQUE, hash TEXT, info TEXT, objects TEXT, title TEXT, reviewed INTEGER DEFAULT 0, removed INTEGER DEFAULT 0)`;

export async function ensureMediaIndex(db) {
  if (!(await db.read("SELECT name FROM sqlite_master WHERE name='site_media_index'")).length)
    await db.write([[mediaIndex]]);
}

export async function mediaState(db) {
  const rows=await db.read('SELECT id,info,objects,title,reviewed,removed FROM site_media_index WHERE info IS NOT NULL OR removed<>0');
  const sources={}, leftovers=[];
  for(const row of rows) {
    if(row.removed) {
      const keys=JSON.parse(row.objects);
      if(keys?.length) leftovers.push({title:row.title,keys});
    } else if(row.info) sources[row.id]={...JSON.parse(row.info),fresh:!row.reviewed};
  }
  return {sources,leftovers};
}

function activeKeys(data) {
  const ids = new Set([...data.hero,...data.library]);
  const keys = data.assets.filter(a=>ids.has(a.id)).flatMap(a=>[a.path,a.thumb,a.src]);
  keys.push(...data.speakers.map(s=>s.avatar), ...data.partners.flat().map(p=>p.logo));
  return new Set(keys.filter(managedUpload));
}

export async function saveWithVisibility(env,before,after,save) {
  if (!env.SITE_MEDIA_PUBLISH) return save();
  const prev=activeKeys(before), next=activeKeys(after);
  const changed = [...prev.difference(next), ...next.difference(prev)];
  if (!changed.length) return save();
  const {publish}=await import(pathToFileURL(env.SITE_MEDIA_PUBLISH));
  const written=[];
  const entry=(objectKey,listed)=>({objectKey,listed,path:join(env.SITE_MEDIA_DIR,objectKey)});
  try {
    await publish(changed.map(key=>({...entry(key,next.has(key)),onStored:()=>written.push(key)})));
    return await save();
  } catch(error) {
    // 缩图或清单保存失败时，撤销已成功的大图权限切换。
    if (written.length) await publish(written.map(key=>entry(key,prev.has(key))));
    throw error;
  }
}

export async function reviewMedia(db,env,data,value) {
  const item=data.assets.find(a=>a.id===(value.remove||value.note?.id));
  if (!item) return [];
  const removed=!!value.remove;
  const listed=value.hero.includes(item.id) || value.library.includes(item.id);
  if (!removed && !listed && !value.cover) return [];
  const [record]=await db.read('SELECT objects FROM site_media_index WHERE id=?',item.id);
  const objects=new Set(record?JSON.parse(record.objects):[]);
  const wasListed=data.hero.includes(item.id)||data.library.includes(item.id);
  const media=[item.path,item.thumb,item.src].filter(k=>k?.startsWith('uploads/'));
  if (env.SITE_MEDIA_PUBLISH) {
    if (wasListed && !record) media.forEach(k=>objects.add(k));
    if (value.cover) {
      objects.add(value.cover.path);
      objects.add(value.cover.thumb);
    }
    const missing=media.filter(k=>!managedUpload(k) && !objects.has(k));
    if (!removed && listed && missing.length) {
      const {publish}=await import(pathToFileURL(env.SITE_MEDIA_PUBLISH));
      await publish(missing.map(objectKey=>({objectKey,path:join(env.SITE_MEDIA_DIR,objectKey)})));
      missing.forEach(k=>objects.add(k));
    }
  }
  return [[`INSERT INTO site_media_index(id,objects,title,reviewed,removed)
    SELECT ?,?,?,?,? WHERE changes()>0 ON CONFLICT(id) DO UPDATE SET
    objects=excluded.objects,title=excluded.title,reviewed=max(reviewed,excluded.reviewed),removed=excluded.removed`,
    item.id,JSON.stringify([...objects]),value.titles[item.id] || item.title,Number(listed),Number(removed)]];
}

export async function ingest(db,env,stream,publish,{actor,title,note='',source=null,info=null}) {
  let hash, id;
  const stored = new Set();
  const name = title.trim() || '未命名';
  async function publishMissing(files,input,kind) {
    // removed=2 表示上传未完成，重试补齐后随清单一起转为正常。
    await db.write([[`INSERT INTO site_media_index(id,source,hash,title,removed) VALUES(?,?,?,?,2)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,removed=2`,id,source,hash,name]]);
    for (const file of files) {
      file.stored = stored.has(file.objectKey);
      file.onStored = async () => {
        stored.add(file.objectKey);
        await db.write([['UPDATE site_media_index SET objects=? WHERE id=? AND removed=2',JSON.stringify([...stored]),id]]);
      };
    }
    await publish(files);
    if (source) {
      const dir=join(env.SITE_MEDIA_DIR,'originals');
      await mkdir(dir,{recursive:true,mode:0o700});
      info.original=id+'.'+(kind==='video' ? (/\.mov$/i.test(stream.path)?'mov':'mp4') : kind);
      const file=join(dir,info.original);
      await copyFile(input,file);
      await chmod(file,0o600);
    }
  }
  const item=await upload(stream,publishMissing,false,async (digest,newId)=>{
    hash=digest;
    const [prior]=await db.read(`SELECT id,objects,removed FROM site_media_index
      WHERE (source=? OR hash=?) AND (? IS NOT NULL OR removed<>1) LIMIT 1`,source,hash,source);
    if (prior?.objects && prior.removed!==2) return {duplicate:true,id:prior.id};
    id=prior?.id || newId;
    for (const key of JSON.parse(prior?.objects || '[]')) stored.add(key);
    return {id};
  });
  if(item.duplicate) return item;
  const {data,revision}=await readContent(db,env);
  if (data.assets.some(a=>a.id===item.id)) return {duplicate:true,id:item.id};
  item.title=name;
  item.note=note;
  data.assets.push(item);
  const objects=env.SITE_MEDIA_PUBLISH?[item.path,item.thumb,item.src].filter(Boolean):[];
  const record=[`UPDATE site_media_index SET removed=0,info=?,objects=?,title=?,hash=?
    WHERE id=? AND changes()>0`,info?JSON.stringify(info):null,JSON.stringify(objects),item.title,hash,item.id];
  return saveContent(db,actor,revision,data,source?'收集素材':'上传素材',[record]);
}

export function sourceInfo(raw,id) {
  if(!id?.trim()) invalid('缺少来源编号。');
  let meta;
  try {meta=JSON.parse(raw);} catch {invalid('来源备注须为 JSON。');}
  const {group,sender,date,note=''}=meta||{};
  if (![group,sender,date].every(v=>typeof v==='string' && v.trim()) || typeof note!=='string')
    invalid('请填写来源群、发送人和日期。');
  return {source:id,info:{group,sender,date},note};
}
