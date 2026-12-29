import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';

export const digest = content => createHash('sha256').update(content).digest('hex').slice(0, 16);

export async function* fixedFiles(root, directory) {
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const relative = directory + '/' + entry.name;
    if (entry.isDirectory()) {
      yield* fixedFiles(root, relative);
    } else {
      if (!entry.isFile()) throw new Error(`Unsupported static entry: ${relative}`);
      const path = join(root, relative);
      const content = await readFile(path);
      const suffix = extname(relative);
      const objectKey = 'immutable/' + relative.slice(0, relative.length - suffix.length) + '.' + digest(content) + suffix;
      yield { relative, objectKey, path, content };
    }
  }
}
