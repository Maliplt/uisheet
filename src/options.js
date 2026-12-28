import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';

export const PRESETS = {
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  ultrawide: [2560, 1080],
  steamdeck: [1280, 800],
  phone: [2340, 1080],
  'phone-portrait': [1080, 2340],
};

export const KINDS = {
  cut: 'cut text',
  spill: 'text leaves its box',
  offscreen: 'off screen',
  overlap: 'overlap',
  glyph: 'missing glyph',
  untranslated: 'untranslated',
};

/** Handheld orientations of Godot in which the player can hold the phone upright. */
const UPRIGHT = new Set([1, 3, 5, 6]);

export function defaultSizes(settings) {
  const upright = UPRIGHT.has(settings.orientation) || settings.height > settings.width;
  const names = ['720p', '1080p', 'ultrawide', 'steamdeck', 'phone'];
  if (upright) names.push('phone-portrait');
  return { sizes: names.map((n) => parseSize(n)), portraitSkipped: !upright };
}

/** "1280x720", "tv=3840x2160" or a preset name. */
export function parseSize(text) {
  const value = String(text).trim();
  if (Object.hasOwn(PRESETS, value)) return { name: value, width: PRESETS[value][0], height: PRESETS[value][1] };
  const match = /^(?:([^=]+)=)?(\d+)[x×*](\d+)$/i.exec(value);
  if (!match) throw new UserError(`"${value}" is not a size. Use 1280x720, tv=3840x2160 or one of ${Object.keys(PRESETS).join(', ')}.`);
  const [width, height] = [Number(match[2]), Number(match[3])];
  if (width < 64 || height < 64 || width > 8192 || height > 8192) throw new UserError(`${value}: each side has to be between 64 and 8192.`);
  return { name: match[1]?.trim() ?? `${width}x${height}`, width, height };
}

// A comma inside of ui/{shop,pause}.tscn does not split.
const split = (value) => (String(value).match(/(?:\{[^{}]*\}|[^,])+/g) ?? []).map((s) => s.trim()).filter(Boolean);

const FLAGS = {
  '--godot': 'value', '--scenes': 'list', '--exclude': 'list', '--sizes': 'list', '--locales': 'list', '--config': 'value',
  '--out': 'value', '--json': 'maybe', '--fail-on': 'list', '--wait': 'number', '--timeout': 'number', '--max-image': 'number',
  '--quality': 'number', '--renderer': 'value', '--no-pseudo': 'flag', '--no-accents': 'flag', '--list': 'flag', '--open': 'flag',
  '--keep': 'flag', '--verbose': 'flag', '--help': 'flag', '--version': 'flag',
};
const SHORT = { '-o': '--out', '-h': '--help', '-v': '--version', '-s': '--scenes', '-l': '--locales' };

/** @param {string[]} argv */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline;
    if (arg.startsWith('--') && arg.includes('=')) [arg, inline] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)];
    arg = SHORT[arg] ?? arg;
    if (!arg.startsWith('-') || arg === '-') {
      out._.push(arg);
      continue;
    }
    const kind = FLAGS[arg];
    if (!kind) throw new UserError(`Unknown option ${arg}. See uisheet --help.`);
    const key = arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (kind === 'flag') {
      if (inline !== undefined) throw new UserError(`${arg} takes no value.`);
      out[key] = true;
      continue;
    }
    if (kind === 'maybe') {
      out[key] = inline ?? true;
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined || (inline === undefined && value.startsWith('--'))) throw new UserError(`${arg} needs a value.`);
    if (kind === 'list') out[key] = [...(out[key] ?? []), ...split(value)];
    else if (kind === 'number') {
      out[key] = Number(value);
      if (!Number.isFinite(out[key]) || out[key] < 0) throw new UserError(`${arg} needs a number, not "${value}".`);
    } else out[key] = value;
  }
  if (out._.length > 1) throw new UserError(`One project at a time, please. Got: ${out._.join(' ')}`);
  return out;
}

const CONFIG_KEYS = new Set(['$schema', 'godot', 'sizes', 'locales', 'scenes', 'exclude', 'pseudo', 'wait', 'timeout', 'failOn', 'ignore', 'renderer', 'out']);
const SCENE_KEYS = new Set(['scene', 'name', 'setup', 'show', 'hide', 'press', 'set', 'wait']);

/** Reads uisheet.config.json. Wrong keys are errors: a typo that does nothing is worse. */
export function readConfig(root, asked) {
  const file = asked ? path.resolve(asked) : path.join(root, 'uisheet.config.json');
  if (!existsSync(file)) {
    if (asked) throw new UserError(`There is no config file ${asked}.`);
    return {};
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`${path.basename(file)} is not valid JSON: ${error.message}`);
  }
  const bad = (what) => new UserError(`${path.basename(file)}: ${what}`);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw bad('expected an object.');
  for (const key of Object.keys(data)) if (!CONFIG_KEYS.has(key)) throw bad(`unknown key "${key}". Known: ${[...CONFIG_KEYS].slice(1).join(', ')}.`);
  for (const key of ['locales', 'scenes', 'exclude', 'failOn', 'ignore']) {
    if (data[key] !== undefined && !Array.isArray(data[key])) throw bad(`"${key}" has to be a list.`);
  }
  if (data.sizes && !Array.isArray(data.sizes)) {
    if (typeof data.sizes !== 'object') throw bad('"sizes" has to be a list or an object of name: "1280x720".');
    data.sizes = Object.entries(data.sizes).map(([name, size]) => `${name}=${Array.isArray(size) ? size.join('x') : size}`);
  }
  data.scenes = data.scenes?.map((entry) => {
    if (typeof entry === 'string') return { scene: entry };
    if (typeof entry?.scene !== 'string') throw bad('every entry of "scenes" is a path, or an object with "scene".');
    for (const key of Object.keys(entry)) if (!SCENE_KEYS.has(key)) throw bad(`unknown key "${key}" in the entry for ${entry.scene}. Known: ${[...SCENE_KEYS].join(', ')}.`);
    for (const key of ['show', 'hide', 'press']) if (typeof entry[key] === 'string') entry[key] = [entry[key]];
    for (const key of Object.keys(entry.set ?? {})) if (!/.:./.test(key)) throw bad(`"set" wants "node/path:property", not "${key}".`);
    return entry;
  });
  for (const rule of data.ignore ?? []) {
    if (typeof rule !== 'object' || !rule || !Object.keys(rule).length) throw bad('every entry of "ignore" is an object like {"scene": "hud.tscn", "node": "Title", "kind": "cut"}.');
    for (const key of Object.keys(rule)) if (!['scene', 'node', 'kind', 'text', 'locale', 'size'].includes(key)) throw bad(`unknown key "${key}" in "ignore".`);
  }
  return data;
}

/** @returns {{ kinds: Set<string>, pseudo: boolean, error: boolean }} */
export function parseFailOn(list = []) {
  const kinds = new Set();
  let pseudo = false;
  let error = false;
  for (const item of list) {
    if (item === 'any') {
      Object.keys(KINDS).forEach((k) => kinds.add(k));
      error = true;
    } else if (item === 'pseudo') pseudo = true;
    else if (item === 'error') error = true;
    else if (Object.hasOwn(KINDS, item)) kinds.add(item);
    else if (item !== 'none') throw new UserError(`--fail-on does not know "${item}". Known: any, ${Object.keys(KINDS).join(', ')}, error, pseudo, none.`);
  }
  if (pseudo && !kinds.size) Object.keys(KINDS).forEach((k) => kinds.add(k));
  return { kinds, pseudo, error };
}
