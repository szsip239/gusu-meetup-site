import { createHash } from 'node:crypto';
import { baseTone } from '../../shantang/city/bot-look/colors.js';
import { dressFinish, finishes } from '../../shantang/city/bot-look/finishes/identity.js';

// Bump when a city asset, framing, or encoding change should refresh published portraits.
const revision = 'r1';
const fields = {
  headwear: ['hat', 'flower'],
  body: ['wave', 'vine', 'leaf', 'grid'],
  accessory: ['none', 'fan', 'jade', 'sprig', 'tea', 'window'],
  buckle: ['gold', 'stone', 'quatrefoil', 'blossom'],
  pendant: ['none', 'ribbon', 'pearl', 'tassel'],
};

export function portraitJob({ botId, appearance }) {
  const { version = 1, accent, ...outfit } = appearance;
  const saved = Object.fromEntries(Object.entries(outfit).filter(([, value]) => value !== undefined));
  const { finish, finishSeed } = dressFinish(saved, botId);
  const canonical = { accent: baseTone(accent), finish, finishSeed };
  if (version !== 1 || !['celadon', 'lotus'].includes(canonical.accent) ||
      !finishes.includes(finish) || !Number.isInteger(finishSeed) || finishSeed < 0 || finishSeed > 255) {
    throw new TypeError('Invalid Bot appearance');
  }
  for (const [field, choices] of Object.entries(fields)) {
    if (!choices.includes(outfit[field])) throw new TypeError(`Invalid Bot appearance field: ${field}`);
    canonical[field] = outfit[field];
  }
  const key = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  return { key: `${revision}-${key}`, appearance: canonical };
}
