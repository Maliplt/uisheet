import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOutside, findHardcoded, applyIgnore, groupProblems } from '../src/analyze.js';
import { renderHtml } from '../src/report/html.js';
import { renderTerminal, colours } from '../src/report/terminal.js';
import { toJson } from '../src/report/json.js';

const sizes = [{ name: 'a', width: 100, height: 100 }, { name: 'b', width: 300, height: 100 }];
const shot = (n, extra) => ({ shot: n, scene: 0, locale: 'en', size: n % 2, problems: [], outside: [], texts: [], ...extra });
const problem = (extra) => ({ kind: 'cut', node: 'A', type: 'Label', text: 'x', why: 'w', rect: [0, 0, 10, 10], ...extra });

test('fully off screen counts only when another size shows it', () => {
  const lost = problem({ kind: 'offscreen', why: '' });
  const one = [shot(0, { outside: [lost] }), shot(1)];
  resolveOutside(one, sizes);
  assert.equal(one[0].problems[0].why, 'outside the screen here, visible at 300x100');
  const both = [shot(0, { outside: [lost] }), shot(1, { outside: [lost] })];
  resolveOutside(both, sizes);
  assert.equal(both[0].problems.length + both[1].problems.length, 0);
});

test('texts that are the same in every language', () => {
  const t = (locale, texts) => shot(0, { locale, texts });
  const shots = [t('en', [['A', 'Quit', 'Quit'], ['B', 'KEY', 'Hi'], ['C', '12:00', '12:00'], ['D', 'One', 'One']]), t('de', [['A', 'Quit', 'Quit'], ['B', 'KEY', 'Hallo'], ['C', '12:00', '12:00'], ['D', 'Eins', 'Eins']])];
  assert.deepEqual(findHardcoded(shots, ['en', 'de']).map((h) => h.text), ['Quit']);
  assert.deepEqual(findHardcoded(shots, ['en']), []);
});

test('ignore rules', () => {
  const shots = [shot(0, { problems: [problem(), problem({ node: 'Deep/B', kind: 'overlap' })] })];
  assert.equal(applyIgnore(shots, [{ scene: 'hud.tscn', node: '**/B' }], [{ file: 'hud.tscn', name: 'hud' }], sizes), 1);
  assert.deepEqual(shots[0].problems.map((p) => p.node), ['A']);
});

test('one line per thing to fix, letters of one font together', () => {
  const glyph = (node, missing) => problem({ kind: 'glyph', node, missing, font: 'f.ttf', system: false });
  const shots = [
    shot(0, { locale: 'pseudo', problems: [problem({ text: '[x]' })] }),
    shot(1, { problems: [problem({ text: 'real' }), glyph('A', 'ğş')] }),
    shot(2, { scene: 1, problems: [glyph('B', 'şı')] }),
    shot(3, { locale: 'pseudo', problems: [problem({ node: 'P' })] }),
  ];
  const groups = groupProblems(shots);
  assert.deepEqual(groups.map((g) => [g.kind, g.node, g.pseudoOnly]), [['glyph', 'f.ttf', false], ['cut', 'A', false], ['cut', 'P', true]]);
  assert.equal(groups[0].why, 'no ğ ş ı, needed by 2 texts in 2 menus');
  assert.equal(groups[1].text, 'real');
});

test('the page holds hostile text safely', () => {
  const nasty = '</script><script>alert(1)</script>$& <!--';
  const shots = [shot(0, { file: '0.webp', image: Buffer.from('x'), problems: [problem({ text: nasty })] })];
  const sheet = { project: nasty, godot: '4.5', sizes, locales: ['en'], scenes: [{ name: 'm', file: 'm.tscn' }], parts: [], shots, groups: groupProblems(shots), hardcoded: [], notes: [], ignored: 0, seconds: 1 };
  const html = renderHtml(sheet);
  assert.equal(html.match(/<\/script>/g).length, 3);
  const data = JSON.parse(/id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(data.shots[0].problems[0].text, nasty);
  assert.equal(toJson(sheet).summary.toFix, 1);
  const text = renderTerminal(sheet, colours({}, {}));
  assert.match(text, /1 thing to fix/);
  assert.ok(!text.includes('\u001b['));
});
