'use strict';
const D = JSON.parse(document.getElementById('data').textContent);
const IMAGES = JSON.parse(document.getElementById('images').textContent);
const el = (tag, props, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'style') for (const [a, b] of Object.entries(v)) node.style.setProperty(a, b);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false) node.setAttribute(k, v);
  }
  node.append(...kids.filter((x) => x !== undefined && x !== ''));
  return node;
};
const src = (i) => 'data:image/webp;base64,' + IMAGES[i];
const localeName = (l) => {
  if (l === 'pseudo') return 'pseudo';
  try { return `${l} ${new Intl.DisplayNames(['en'], { type: 'language' }).of(l.replace('_', '-'))}`; } catch { return l; }
};
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const state = {
  only: D.groups.length > 0 && D.shots.length > 12,
  scene: 'all',
  locales: new Set(D.locales),
  sizes: new Set(D.sizes.map((_, i) => i)),
  kinds: new Set(Object.keys(D.kinds)),
  boxes: true,
};
const problemsOf = (s) => s.problems.filter((p) => state.kinds.has(p.kind));
const byKey = new Map(D.shots.map((s) => [`${s.scene}|${s.locale}|${s.size}`, s]));

function chip(label, on, toggle, title) {
  return el('button', { type: 'button', 'aria-pressed': String(on), title, onclick: () => { toggle(); draw(); } }, label);
}
const flip = (set, v) => () => { set.has(v) ? set.delete(v) : set.add(v); };

function filters() {
  const used = new Set(D.groups.map((g) => g.kind));
  const bar = document.getElementById('filters');
  const focused = [...bar.querySelectorAll('button, select')].indexOf(document.activeElement);
  const pick = el('select', { 'aria-label': 'Menu', onchange: (e) => { state.scene = e.target.value; draw(); } },
    el('option', { value: 'all' }, 'all menus'), ...D.scenes.map((s, i) => el('option', { value: String(i) }, s.name)));
  pick.value = state.scene;
  bar.replaceChildren(
    chip('only problems', state.only, () => { state.only = !state.only; }),
    pick,
    el('div', { class: 'chips' }, ...D.locales.map((l) => chip(l, state.locales.has(l), flip(state.locales, l), localeName(l)))),
    el('div', { class: 'chips' }, ...D.sizes.map((s, i) => chip(s.name, state.sizes.has(i), flip(state.sizes, i), `${s.width}x${s.height}`))),
    el('div', { class: 'chips' }, ...Object.entries(D.kinds).filter(([k]) => used.has(k)).map(([k, v]) => chip(v, state.kinds.has(k), flip(state.kinds, k)))),
    chip('red boxes', state.boxes, () => { state.boxes = !state.boxes; }),
  );
  // These are new elements. Without this, everybody who uses the keyboard starts at the top again.
  if (focused >= 0) bar.querySelectorAll('button, select')[focused]?.focus({ preventScroll: true });
}

function boxes(shot, labels) {
  if (!state.boxes) return [];
  const { width, height } = D.sizes[shot.size];
  return problemsOf(shot).map((p, i) => {
    let [x, y, w, h] = p.rect;
    const r = Math.min(x + w, width), b = Math.min(y + h, height);
    x = Math.max(0, Math.min(x, width - 8)); y = Math.max(0, Math.min(y, height - 8));
    return el('span', { class: 'box', title: p.why, style: {
      left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%`,
      width: `${(Math.max(8, r - x) / width) * 100}%`, height: `${(Math.max(8, b - y) / height) * 100}%`,
    } }, labels ? el('b', {}, String(i + 1)) : '');
  });
}

function thumb(shot) {
  const size = D.sizes[shot.size];
  const list = problemsOf(shot);
  const h = size.height > size.width ? 260 : 150;
  const kind = shot.error || (list.length && shot.locale !== 'pseudo') ? ' bad' : list.length ? ' risky' : '';
  const label = `${D.scenes[shot.scene].name}, ${localeName(shot.locale)}, ${size.width}x${size.height}, ${many(list.length, 'problem')}`;
  return el('button', { type: 'button', class: `shot${kind}`, 'aria-label': label, style: { width: `${(h * size.width) / size.height}px`, height: `${h}px` }, onclick: () => open(shot) },
    shot.image >= 0 ? el('img', { src: src(shot.image), alt: '', loading: 'lazy', decoding: 'async' }) : el('div', { class: 'fail' }, shot.error || 'no picture'),
    ...(shot.image >= 0 ? boxes(shot) : []), list.length ? el('span', { class: 'count' }, String(list.length)) : '');
}

function where(g) {
  const shots = g.shots.map((id) => D.shots.find((s) => s.id === id));
  const l = [...new Set(shots.map((s) => s.locale))], z = [...new Set(shots.map((s) => s.size))];
  return `${l.length === D.locales.length ? 'every language' : l.join(', ')} · ${z.length === D.sizes.length ? 'every size' : z.map((i) => D.sizes[i].name).join(', ')}`;
}

function visible(s) { return state.locales.has(s.locale) && state.sizes.has(s.size); }

function draw() {
  filters();
  const main = document.getElementById('main');
  main.replaceChildren();
  let shown = 0;
  D.scenes.forEach((scene, i) => {
    if (state.scene !== 'all' && state.scene !== String(i)) return;
    const shots = D.shots.filter((s) => s.scene === i && visible(s));
    const wanted = state.only ? shots.filter((s) => problemsOf(s).length || s.error) : shots;
    if (!wanted.length) return;
    const sizes = D.sizes.map((_, z) => z).filter((z) => wanted.some((s) => s.size === z));
    const locales = D.locales.filter((l) => wanted.some((s) => s.locale === l));
    shown += wanted.length;
    const groups = D.groups.filter((g) => (g.scenes ? g.scenes.includes(i) : g.scene === i) && state.kinds.has(g.kind) && g.shots.some((id) => wanted.some((s) => s.id === id)));
    main.append(el('section', {},
      el('h2', {}, scene.name, el('small', {}, scene.file)),
      ...D.notes.filter((n) => n.scene === scene.name).map((n) => el('p', { class: `note ${n.level}` }, n.text)),
      el('ul', { class: 'issues' }, ...groups.map((g) => el('li', { class: g.pseudoOnly ? 'risk' : '' },
        el('span', { class: 'kind' }, D.kinds[g.kind]),
        el('span', {}, g.text ? `“${g.text}” ` : '', el('span', { class: 'why' }, g.why), el('br'), el('span', { class: 'node' }, `${g.node}  ·  ${where(g)}`)),
        el('button', { type: 'button', onclick: () => open(D.shots.find((s) => s.scene === i && g.shots.includes(s.id))) }, 'show')))),
      el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}), ...sizes.map((z) => el('th', { scope: 'col' }, `${D.sizes[z].width}x${D.sizes[z].height} ${D.sizes[z].name.includes('x') ? '' : D.sizes[z].name}`)))),
        el('tbody', {}, ...locales.map((l) => el('tr', {}, el('th', { scope: 'row', title: localeName(l) }, l),
          ...sizes.map((z) => { const s = wanted.find((w) => w.locale === l && w.size === z); return el('td', {}, s ? thumb(s) : ''); }))))))));
  });
  if (!shown) main.append(el('p', { class: 'note' }, D.groups.length ? 'Nothing matches these filters.' : 'No problems found. Turn off “only problems” to see every picture.'));
  if (D.hardcoded.length) {
    main.append(el('details', {}, el('summary', {}, `${many(D.hardcoded.length, 'text')} the same in every language`),
      el('p', { class: 'note' }, 'Fine for names. If a player should read it in their language, it is not translated yet.'),
      el('ul', {}, ...D.hardcoded.map((h) => el('li', {}, `“${h.text}” `, el('span', { class: 'node' }, `${D.scenes[h.scene].name} · ${h.node}`))))));
  }
  for (const n of D.notes.filter((x) => !x.scene)) main.append(el('p', { class: `note ${n.level}` }, n.text));
}

const big = document.getElementById('big');
let current;
function open(shot) {
  current = shot;
  const size = D.sizes[shot.size];
  document.getElementById('bigtitle').textContent = `${D.scenes[shot.scene].name} · ${localeName(shot.locale)} · ${size.width}x${size.height}`;
  if (!big.open) big.showModal();
  const list = problemsOf(shot);
  document.getElementById('biglist').replaceChildren(...(list.length ? list.map((p) => el('li', {}, el('span', { class: 'kind' }, D.kinds[p.kind]), p.text ? ` “${p.text}”` : '', el('div', { class: 'why' }, p.why), el('div', { class: 'node' }, p.node))) : [el('p', { class: 'note' }, shot.error || 'No problems in this picture.')]));
  const stage = document.getElementById('bigshot');
  stage.replaceChildren(...(shot.image >= 0 ? [el('img', { src: src(shot.image), alt: '' }), ...boxes(shot, true)] : [el('div', { class: 'fail' }, shot.error || 'no picture')]));
  fit();
}
function fit() {
  if (!big.open) return;
  const stage = document.getElementById('bigshot');
  const room = stage.parentElement.getBoundingClientRect();
  const { width, height } = D.sizes[current.size];
  const wide = room.width - (innerWidth > 800 ? 300 : 0) - 28;
  const under = innerWidth > 800 ? 0 : document.getElementById('biglist').offsetHeight;
  const k = Math.max(0.02, Math.min(wide / width, (room.height - under - 40) / height));
  stage.style.width = `${width * k}px`;
  stage.style.height = `${height * k}px`;
}
addEventListener('resize', fit);
document.getElementById('close').addEventListener('click', () => big.close());
big.addEventListener('click', (e) => { if (e.target === big) big.close(); });
big.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (!step) return;
  e.preventDefault();
  const l = D.locales[D.locales.indexOf(current.locale) + step[0]];
  const next = byKey.get(`${current.scene}|${l}|${current.size + step[1]}`);
  if (next) open(next);
});

document.getElementById('title').textContent = `${D.project}: ${many(D.scenes.length, 'menu')} x ${many(D.sizes.length, 'size')} x ${many(D.locales.filter((l) => l !== 'pseudo').length, 'language')}${D.locales.includes('pseudo') ? ' + pseudo' : ''}`;
const fix = D.groups.filter((g) => !g.pseudoOnly).length, risk = D.groups.length - fix;
document.getElementById('sub').textContent = [fix ? `${many(fix, 'thing')} to fix` : 'Nothing to fix in the real languages', risk ? `${many(risk, 'place')} with no room for longer text (pseudo only)` : '', `Godot ${D.godot}`].filter(Boolean).join(' · ');
draw();
