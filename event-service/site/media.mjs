import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { invalid, reject } from './inputs.mjs';

const run = promisify(execFile);
export const limit = 600 * 1024 * 1024;

export async function publisher(env) {
  const remote = env.SITE_MEDIA_PUBLISH && (await import(pathToFileURL(env.SITE_MEDIA_PUBLISH))).publish;
  const dir = env.SITE_MEDIA_DIR;
  if (dir) await mkdir(join(dir, 'uploads'), { recursive: true });
  if (!dir && !remote) throw Error('请设置素材目录或上传模块。');
  return async files => {
    if (remote) await remote(files.filter(file => !file.stored));
    if (dir) await Promise.all(files.map(file => copyFile(file.path, join(dir,file.objectKey))));
  };
}

async function identify(path) {
  const file = await open(path);
  const { buffer } = await file.read(Buffer.alloc(32));
  await file.close();
  const hex = buffer.toString('hex');
  if (hex.startsWith('ffd8ff')) return 'jpeg';
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (hex.startsWith('52494646') && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (
    buffer.toString('ascii', 4, 8) === 'ftyp' &&
    /^(isom|iso[2-9]|mp4[12]|avc1|qt  |M4V )$/.test(buffer.toString('ascii', 8, 12))
  )
    return 'video';
  invalid('只支持 JPG、PNG、WebP、MP4 或 MOV。');
}

export async function upload(stream, publish, imageOnly = false, prepare) {
  const dir = await mkdtemp(join(tmpdir(), 'site-media-'));
  const input = join(dir, 'source');
  let id = 'a-' + randomUUID();
  const hash = createHash('sha256');
  const files = [];
  function output(suffix) {
    const file = { path: join(dir, id + suffix), objectKey: 'uploads/' + id + suffix };
    files.push(file);
    return file;
  }
  try {
    let size = 0;
    await pipeline(
      stream,
      async function* (chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > limit) reject(413, 'TOO_LARGE', '单个文件不能超过 600 MB。');
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(input),
    );
    if (prepare) {
      const result=await prepare(hash.digest('hex'),id);
      if (result.duplicate) return result;
      id=result.id;
    }
    const kind = await identify(input);
    const item = { id };
    let image = kind + ':' + input + '[0]';
    if (kind === 'video') {
      if (imageOnly) invalid('请上传图片。');
      const movie = output('.mp4');
      const args = ['-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file'];
      await run('ffmpeg', [
        ...args,
        '-f',
        'mov',
        '-i',
        input,
        '-map',
        '0:V:0',
        '-map',
        '0:a:0?',
        '-vf',
        "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        '-maxrate',
        '3700k',
        '-bufsize',
        '7400k',
        '-b:a',
        '128k',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-map_chapters', '-1',
        '-map_metadata',
        '-1',
        '-movflags',
        '+faststart',
        movie.path,
      ]);
      image = join(dir, 'frame.png');
      const { stdout } = await run('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        movie.path,
      ]);
      await run('ffmpeg', [
        ...args,
        '-ss',
        String(Number(stdout) * 0.15),
        '-i',
        movie.path,
        '-frames:v',
        '1',
        image,
      ]);
      item.src = movie.objectKey;
    }
    const large = output('.webp'), thumb = output('-thumb.webp');
    await run('magick', ['-define','jpeg:size=1920x1920',image,'-auto-orient','-strip',
      '-resize','960x>','-quality','85','-write',large.path,'-resize','360x>',thumb.path]);
    item.path = large.objectKey;
    item.thumb = thumb.objectKey;
    if (item.src) item.cover = item.path;
    await publish(files, input, kind);
    return item;
  } catch (error) {
    if (['magick', 'ffmpeg'].includes(error.cmd?.split(' ')[0]) && error.code !== 'ENOENT')
      invalid('文件无法解码，请核对格式和内容。');
    throw error;
  } finally {
    await rm(dir, { recursive: true });
  }
}
