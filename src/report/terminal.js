import { KINDS } from '../options.js';

export function colours(stream, env = process.env) {
  const on = env.FORCE_COLOR ? env.FORCE_COLOR !== '0' : !env.NO_COLOR && Boolean(stream.isTTY);
  const wrap = (code) => (text) => (on ? `\u001b[${code}m${text}\u001b[0m` : String(text));
  return { bold: wrap(1), dim: wrap(2), red: wrap(31), green: wrap(32), yellow: wrap(33), cyan: wrap(36) };
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function some(list, total, all, limit) {
  if (list.length === total && total > 1) return all;
  return list.length > limit ? `${list.slice(0, limit).join(', ')} +${list.length - limit}` : list.join(', ');
}

const clip = (text, width) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);

/** Text from a project may hold control characters, and a terminal obeys some of them. */
export const printable = (text) => String(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');

const cleaned = (list) => list.map((item) => Object.fromEntries(Object.entries(item).map(([k, v]) => [k, typeof v === 'string' ? printable(v) : v])));

/** The summary printed after a run. */
export function renderTerminal(raw, c, { limit = 12 } = {}) {
  const sheet = { ...raw, project: printable(raw.project), scenes: cleaned(raw.scenes), groups: cleaned(raw.groups), hardcoded: cleaned(raw.hardcoded), notes: cleaned(raw.notes) };
  const lines = [''];
  const pictures = sheet.shots.filter((s) => s.file).length;
  const translated = sheet.locales.filter((l) => l !== 'pseudo');
  const pseudo = sheet.locales.includes('pseudo');
  lines.push(
    `  ${c.bold(sheet.project)}  ${plural(sheet.scenes.length, 'menu')} x ${plural(sheet.sizes.length, 'size')} x ${plural(translated.length, 'language')}${pseudo ? ' + pseudo' : ''} = ${plural(pictures, 'picture')}  ${c.dim(`${sheet.seconds.toFixed(1)} s, Godot ${/^[\d.]+/.exec(sheet.godot)?.[0].replace(/\.$/, '')}`)}`,
  );
  const real = sheet.groups.filter((g) => !g.pseudoOnly);
  const risky = sheet.groups.filter((g) => g.pseudoOnly);

  const print = (groups, colour) => {
    let last;
    for (const g of groups) {
      if (g.scene !== last) lines.push('', g.scene < 0 ? `  ${c.bold('fonts')}` : `  ${c.bold(sheet.scenes[g.scene].name)} ${c.dim(sheet.scenes[g.scene].file)}`);
      last = g.scene;
      const langs = g.pseudoOnly ? '' : some(g.locales.filter((l) => l !== 'pseudo'), translated.length, 'every language', 5);
      const sizes = some(g.sizes.map((s) => sheet.sizes[s].name), sheet.sizes.length, 'every size', 3);
      const where = [langs, sizes].filter(Boolean).join(' · ');
      const name = g.text ? `"${clip(g.text, 44)}"` : g.node;
      lines.push(`    ${colour(KINDS[g.kind].padEnd(20))} ${name}  ${c.dim(g.text ? clip(g.node, 48) : '')}`.trimEnd());
      lines.push(`    ${' '.repeat(20)} ${g.why}  ${c.dim(where)}`);
    }
  };
  if (real.length) {
    print(real.slice(0, limit * 2), c.red);
    if (real.length > limit * 2) lines.push('', `    ${c.dim(`and ${real.length - limit * 2} more, all in the page`)}`);
  }
  if (risky.length) {
    lines.push('', `  ${c.yellow(`${plural(risky.length, 'place')} with no room for longer text`)} ${c.dim('(fine today, breaks in the test language, which is a third longer)')}`);
    for (const g of risky.slice(0, 5)) lines.push(`    ${c.dim((sheet.scenes[g.scene]?.name ?? 'fonts').padEnd(16))} ${KINDS[g.kind].padEnd(20)} ${g.node}`);
    if (risky.length > 5) lines.push(`    ${c.dim(`and ${risky.length - 5} more`)}`);
  }
  if (sheet.hardcoded.length) {
    const names = sheet.hardcoded.slice(0, 6).map((h) => `"${clip(h.text, 24)}"`).join(', ');
    lines.push('', `  ${c.cyan(`${plural(sheet.hardcoded.length, 'text')} the same in every language`)}: ${names}${sheet.hardcoded.length > 6 ? ', …' : ''} ${c.dim('(fine for names)')}`);
  }
  for (const note of sheet.notes) {
    const paint = note.level === 'error' ? c.red : note.level === 'warn' ? c.yellow : c.dim;
    lines.push('', `  ${paint(`${note.scene ? `${note.scene}: ` : ''}${note.text}`)}`);
  }
  lines.push('');
  if (sheet.notes.some((n) => n.empty === sheet.scenes.length)) lines.push(`  ${c.yellow('Nothing to check: no menu showed any text or button.')}`);
  else if (!sheet.groups.length && !sheet.shots.some((s) => s.error)) lines.push(`  ${c.green('No problems found.')}`);
  else if (!real.length) lines.push(`  ${c.green('Nothing to fix in the real languages.')}`);
  else lines.push(`  ${c.red(`${plural(real.length, 'thing')} to fix`)} in ${plural(new Set(real.flatMap((g) => g.scenes ?? [g.scene])).size, 'menu')}`);
  if (sheet.ignored) lines.push(`  ${c.dim(`${plural(sheet.ignored, 'finding')} hidden by "ignore" in the config`)}`);
  return lines.join('\n');
}
