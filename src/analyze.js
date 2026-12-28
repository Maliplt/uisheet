import { globToRegExp } from './project.js';

/**
 * Things only visible when the pictures are compared with each other, and the
 * grouping of problems that repeat over sizes and languages.
 */

/** A control fully off the screen is only a problem when other sizes show it. */
export function resolveOutside(shots, sizes) {
  const groups = new Map();
  for (const shot of shots) {
    if (shot.error) continue;
    const key = `${shot.scene}\0${shot.locale}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(shot);
  }
  for (const group of groups.values()) {
    for (const shot of group) {
      for (const item of shot.outside ?? []) {
        const inside = group.find((other) => !other.outside.some((o) => o.node === item.node));
        if (!inside) continue;
        shot.problems.push({ ...item, why: `outside the screen here, visible at ${sizes[inside.size].width}x${sizes[inside.size].height}` });
      }
    }
  }
}

/** Texts that stay the same in every language, though the game has translations. */
export function findHardcoded(shots, translated) {
  const real = new Set(translated);
  const scenes = new Map();
  for (const shot of shots) {
    if (shot.error || !real.has(shot.locale)) continue;
    if (!scenes.has(shot.scene)) scenes.set(shot.scene, new Map());
    const nodes = scenes.get(shot.scene);
    for (const [node, raw, shown] of shot.texts ?? []) {
      if (!nodes.has(node)) nodes.set(node, { raws: new Set(), shown: new Set(), locales: new Set() });
      const entry = nodes.get(node);
      entry.raws.add(raw);
      entry.shown.add(shown);
      entry.locales.add(shot.locale);
    }
  }
  const found = new Map();
  for (const [scene, nodes] of scenes) {
    for (const [node, { raws, shown, locales }] of nodes) {
      if (locales.size < 2 || shown.size !== 1 || raws.size !== 1) continue;
      const [text] = shown;
      if (text !== [...raws][0] || !/\p{L}{2}/u.test(text)) continue;
      const line = text.replace(/\s+/g, ' ').trim();
      if (!found.has(line)) found.set(line, { scene, node, text: line });
    }
  }
  return [...found.values()];
}

export function applyIgnore(shots, rules, scenes, sizes) {
  if (!rules?.length) return 0;
  const tests = rules.map((rule) => {
    const test = (pattern) => (pattern === undefined ? () => true : ((re) => (v) => re.test(v ?? ''))(globToRegExp(pattern)));
    const [scene, node, text] = [test(rule.scene), test(rule.node), test(rule.text)];
    return (p, shot) =>
      (scene(scenes[shot.scene].file) || scene(scenes[shot.scene].name)) && node(p.node) && text(p.text) &&
      (!rule.kind || rule.kind === p.kind) && (!rule.locale || rule.locale === shot.locale) && (!rule.size || rule.size === sizes[shot.size].name);
  });
  let dropped = 0;
  for (const shot of shots) {
    const kept = shot.problems.filter((p) => !tests.some((t) => t(p, shot)));
    dropped += shot.problems.length - kept.length;
    shot.problems = kept;
  }
  return dropped;
}

/**
 * One line per thing to fix: same scene, same node, same kind.
 * The worst language comes first, because its text is the one to look at.
 */
export function groupProblems(shots) {
  const groups = new Map();
  for (const shot of shots) {
    for (const p of shot.problems) {
      // Letters a font does not have are one thing to fix, in however many menus.
      const isFont = p.kind === 'glyph';
      const key = isFont ? `\0${p.font}` : [shot.scene, p.kind, p.node].join('\0');
      if (!groups.has(key)) {
        groups.set(key, {
          scene: isFont ? -1 : shot.scene, kind: p.kind, node: isFont ? p.font : p.node, text: isFont ? '' : p.text, why: p.why, pseudoOnly: true,
          locales: new Set(), sizes: new Set(), shots: [], ...(isFont ? { missing: new Set(), texts: new Set(), scenes: new Set(), system: p.system } : {}),
        });
      }
      const g = groups.get(key);
      if (isFont) {
        for (const ch of p.missing) g.missing.add(ch);
        g.texts.add(`${shot.scene}\0${p.node}`);
        g.scenes.add(shot.scene);
      }
      const real = shot.locale !== 'pseudo';
      if (real && g.pseudoOnly) {
        // what a real player reads beats what the test language shows
        Object.assign(g, { pseudoOnly: false, ...(isFont ? {} : { text: p.text, why: p.why }) });
      }
      g.locales.add(shot.locale);
      g.sizes.add(shot.size);
      if (g.shots.at(-1) !== shot.shot) g.shots.push(shot.shot);
    }
  }
  for (const g of groups.values()) {
    if (!g.missing) continue;
    const letters = [...g.missing];
    g.scenes = [...g.scenes];
    g.missing = letters.join('');
    g.why =
      `no ${letters.slice(0, 10).join(' ')}${letters.length > 10 ? ` and ${letters.length - 10} more` : ''}, needed by ${g.texts.size === 1 ? '1 text' : `${g.texts.size} texts`}` +
      ` in ${g.scenes.length === 1 ? '1 menu' : `${g.scenes.length} menus`}${g.system ? ". A font of the player's system may fill in, or not" : ''}`;
    delete g.texts;
  }
  return [...groups.values()]
    .map((g) => ({ ...g, locales: [...g.locales], sizes: [...g.sizes].sort((a, b) => a - b) }))
    .sort((a, b) => a.scene - b.scene || Number(a.pseudoOnly) - Number(b.pseudoOnly));
}
