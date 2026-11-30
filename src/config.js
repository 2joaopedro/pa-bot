import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** Carrega config.default.json e, se existir, mescla config.json (ou o arquivo indicado). */
export function loadConfig(path) {
  const base = JSON.parse(readFileSync(join(ROOT, 'config.default.json'), 'utf8'));
  const userPath = path || join(ROOT, 'config.json');
  if (existsSync(userPath)) return deepMerge(base, JSON.parse(readFileSync(userPath, 'utf8')));
  return base;
}

export function defaultConfig() {
  return JSON.parse(readFileSync(join(ROOT, 'config.default.json'), 'utf8'));
}
