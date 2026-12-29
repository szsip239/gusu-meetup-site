import { constants, existsSync, watch } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { portraitJob } from './appearance.mjs';

const filenames = { full: 'full.webp', avatar: 'avatar.webp' };
const byteLimits = { full: 60_000, avatar: 12_000 };

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function createPortraitQueue({ directory, assetPrefix }) {
  const pending = join(directory, 'pending');
  const portraits = join(directory, 'portraits');
  const publicBase = assetPrefix.replace(/\/+$/, '') + '/portraits';
  const ready = key => exists(join(portraits, key, '.ready'));
  const urls = key => Object.fromEntries(Object.entries(filenames)
    .map(([kind, file]) => [kind, `${publicBase}/${key}/${file}`]));
  const readyEvent = key => 'portrait:' + key.slice(-24);

  function pendingPortrait(bot) {
    const { key } = portraitJob(bot);
    const { avatar, full } = urls(key);
    return { event: readyEvent(key), imageUrl: avatar, fullImageUrl: full };
  }

  // 独立 worker 在两张图都发布、写好 .ready 后才移除待办。
  async function watchReady(onReady) {
    try {
      await mkdir(pending, { recursive: true });
      return watch(pending, (_, name) => {
        if (!name?.endsWith('.json')) return;
        const key = name.slice(0, -5);
        if (existsSync(join(portraits, key, '.ready'))) onReady(readyEvent(key));
      });
    } catch (error) {
      console.error('Bot 外观图队列监听失败：', error.message);
    }
  }

  async function lookup(bot) {
    const { key } = portraitJob(bot);
    return await ready(key) ? urls(key) : null;
  }

  async function request(bot) {
    const job = portraitJob(bot);
    if (await ready(job.key)) return urls(job.key);

    const target = join(pending, job.key + '.json');
    if (!await exists(target)) {
      await mkdir(pending, { recursive: true });
      const temp = join(pending, '.' + randomUUID());
      try {
        await writeFile(temp, JSON.stringify(job.appearance));
        await rename(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    }
    return null;
  }

  // A single worker consumes a spool. The site only reads ready images and writes jobs.
  async function drain({ render, publish, onRendered, signal }) {
    await mkdir(pending, { recursive: true });
    await mkdir(portraits, { recursive: true });
    for (const name of await readdir(pending)) {
      if (signal?.aborted) break;
      if (!name.endsWith('.json')) continue;
      const source = join(pending, name);
      const key = name.slice(0, -5);
      const folder = join(portraits, key);
      if (!await ready(key)) {
        if (!await exists(folder)) {
          const appearance = JSON.parse(await readFile(source, 'utf8'));
          const started = performance.now();
          const pair = await render(appearance);
          const staged = await mkdtemp(join(portraits, '.render-'));
          try {
            for (const [kind, filename] of Object.entries(filenames)) {
              const data = pair[kind];
              if (data.length > byteLimits[kind] || data.toString('ascii', 8, 12) !== 'WEBP') {
                throw new Error(`Invalid ${kind} WebP for ${key}`);
              }
              await writeFile(join(staged, filename), data);
            }
            await rename(staged, folder);
          } finally {
            await rm(staged, { force: true, recursive: true });
          }
          onRendered?.({ key, milliseconds: performance.now() - started,
            full: pair.full.length, avatar: pair.avatar.length });
        }
        if (publish) {
          await publish(Object.values(filenames).map(file => ({
            path: join(folder, file),
            objectKey: `portraits/${key}/${file}`,
          })));
        }
        await writeFile(join(folder, '.ready'), '');
      }
      await rm(source, { force: true });
    }
  }

  return { request, lookup, drain, pendingPortrait, watchReady };
}
