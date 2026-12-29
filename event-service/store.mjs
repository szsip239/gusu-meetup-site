import { randomBytes, randomInt } from 'node:crypto';

export const makeRecoveryCode = () => randomBytes(12).toString('base64url');
const appearanceOptions = {
  body: ['wave', 'vine', 'leaf', 'grid'],
  accent: ['celadon', 'ivory', 'mist', 'ochre', 'lotus'],
  accessory: ['none', 'fan', 'jade', 'sprig', 'tea', 'window'],
  buckle: ['gold', 'stone', 'quatrefoil', 'blossom'],
  pendant: ['none', 'ribbon', 'pearl', 'tassel'],
};

export function appearanceFor(headwear, previous) {
  let appearance;
  do {
    appearance = { version: 1, headwear, ...Object.fromEntries(Object.entries(appearanceOptions)
      .map(([field, choices]) => [field, choices[randomInt(choices.length)]])) };
  } while (JSON.stringify(appearance) === previous);
  return JSON.stringify(appearance);
}
