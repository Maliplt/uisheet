import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { KINDS } from '../options.js';

const page = (name) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const escape = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

/** One file with everything in it. Works offline and as a CI artifact. */
export function renderHtml(sheet) {
  const images = [];
  const known = new Map();
  const imageId = (buffer) => {
    if (!buffer) return -1;
    const hash = createHash('sha1').update(buffer).digest('hex');
    if (!known.has(hash)) known.set(hash, images.push(buffer.toString('base64')) - 1);
    return known.get(hash);
  };
  const data = {
    project: sheet.project,
    godot: sheet.godot,
    kinds: KINDS,
    sizes: sheet.sizes,
    locales: sheet.locales,
    scenes: sheet.scenes,
    notes: sheet.notes,
    hardcoded: sheet.hardcoded,
    groups: sheet.groups.map(({ scene, scenes, kind, node, text, why, pseudoOnly, shots }) => ({ scene, scenes, kind, node, text, why, pseudoOnly, shots })),
    shots: sheet.shots.map((s) => ({
      id: s.shot, scene: s.scene, locale: s.locale, size: s.size, image: imageId(s.image), error: s.error,
      problems: s.problems.map(({ kind, node, text, why, rect }) => ({ kind, node, text, why, rect })),
    })),
  };
  const json = (value) => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  const parts = { '/*CSS*/': page('page.css'), '<!--TITLE-->': escape(`${sheet.project}: UI sheet`), '/*DATA*/': json(data), '/*IMAGES*/': json(images), '/*JS*/': page('page.js') };
  // In one go, so that a game text like "/*JS*/" is never taken for a placeholder.
  return page('page.html').replace(/\/\*(?:CSS|DATA|IMAGES|JS)\*\/|<!--TITLE-->/g, (name) => parts[name]);
}
