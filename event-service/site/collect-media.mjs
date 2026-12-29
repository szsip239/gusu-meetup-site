import { createReadStream } from 'node:fs';
import { stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { connect } from './db.mjs';
import { publisher,limit } from './media.mjs';
import { ingest,ensureMediaIndex,sourceInfo } from './ingest.mjs';
import { InputError,invalid } from './inputs.mjs';

export function checkSpace({bavail,bsize},size) {
  if (bavail*bsize-size < 5*1024**3) invalid('后台磁盘可用空间不足 5 GB 或保存原文件后不足 5 GB，已停止收集。');
}

export async function collect(db,env,[file,title,raw,id,...extra]) {
  if(extra.length || !title?.trim() || !file) invalid('请提供文件、标题、来源备注和来源编号。');
  const details=sourceInfo(raw,id);
  const entry=await stat(file);
  if(!entry.isFile() || entry.size>limit) invalid('文件不存在或超过 600 MB。');
  if(!env.SITE_MEDIA_PUBLISH) invalid('未设置 COS 上传模块。');
  const publish=await publisher(env);
  checkSpace(await statfs(env.SITE_MEDIA_DIR), entry.size);
  const result=await ingest(db,env,createReadStream(file),publish,{actor:'自动收集',title,...details});
  return result.duplicate?{status:'duplicate',id:result.id}:{status:'created',id:result.data.assets.at(-1).id};
}

if(import.meta.main) {
  try {
    const dir=process.env.GUSU_SITE_PREVIEW_DIR;
    const db=dir?(await import('./preview.mjs')).createLocalDb(join(dir,'site.sqlite')):connect();
    await ensureMediaIndex(db);
    console.log(JSON.stringify(await collect(db,process.env,process.argv.slice(2))));
    db.close?.();
  } catch(error) {
    const message=error instanceof InputError?error.message:error.code==='ENOENT'?'文件或处理工具不存在。':'收集未完成，请核对服务后重试。';
    console.error(JSON.stringify({status:'error',error:message}));
    process.exitCode=1;
  }
}
