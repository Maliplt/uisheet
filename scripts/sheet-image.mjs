// Makes a PNG from a page written by uisheet, for the README. Needs ImageMagick (convert).
// node scripts/sheet-image.mjs sheet.html out.png [--scenes a,b] [--locales en,de] [--sizes 720p,phone] [--height 200] [--across]
// --across puts the languages next to each other instead of the sizes.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [input, output, ...rest] = process.argv.slice(2);
const opt = (name) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : undefined);
const html = readFileSync(input, 'utf8');
const part = (id) => JSON.parse(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`).exec(html)[1]);
const data = part('data');
const images = part('images');
const pick = (list, asked) => (asked ? asked.split(',').map((a) => list.indexOf(a)) : list.map((_, i) => i));
const scenes = pick(data.scenes.map((s) => s.name), opt('scenes'));
const sizes = pick(data.sizes.map((s) => s.name), opt('sizes'));
const locales = opt('locales')?.split(',') ?? data.locales;
const across = rest.includes('--across');
const H = Number(opt('height') ?? 200);
const GAP = 14;
const font = ['-font', 'DejaVu-Sans'];
const work = mkdtempSync(path.join(tmpdir(), 'uisheet-image-'));
const convert = (args) => execFileSync('convert', args);

const widthOf = (z) => Math.round((data.sizes[z].width / data.sizes[z].height) * H);
const sizeName = (z) => `${data.sizes[z].width}x${data.sizes[z].height}`;
const rows = across ? sizes.map((z) => ({ label: '', cells: locales.map((l) => [l, z, `${l}  ${sizeName(z)}`]) })) : locales.map((l) => ({ label: l, cells: sizes.map((z) => [l, z, sizeName(z)]) }));
const LEFT = across ? 16 : 74;
const total = LEFT + Math.max(...rows.map((r) => r.cells.reduce((sum, [, z]) => sum + widthOf(z) + GAP, 0))) + 2;
const parts = [];
let y = 10;
const text = (x, yy, size, fill, value) => parts.push('-pointsize', String(size), '-fill', fill, '-annotate', `+${x}+${yy}`, value.replaceAll('%', '%%'));

function picture(shot, z, x, yy) {
  const raw = path.join(work, `${shot.id}.webp`);
  const png = path.join(work, `${shot.id}.png`);
  writeFileSync(raw, Buffer.from(images[shot.image], 'base64'));
  const w = widthOf(z);
  const k = H / data.sizes[z].height;
  const boxes = shot.problems.flatMap((p) => {
    const [bx, by, bw, bh] = p.rect.map((v) => v * k);
    const [x0, y0] = [Math.min(Math.max(1, bx), w - 9), Math.min(Math.max(1, by), H - 9)];
    return ['-draw', `rectangle ${x0},${y0} ${Math.min(w - 2, Math.max(x0 + 7, bx + bw))},${Math.min(H - 2, Math.max(y0 + 7, by + bh))}`];
  });
  convert([raw, '-resize', `${w}x${H}!`, '-fill', 'rgba(255,45,31,0.18)', '-stroke', '#ff2d1f', '-strokewidth', '2', ...boxes, '-bordercolor', shot.problems.length ? '#d92d20' : '#c8c8c2', '-stroke', 'none', '-shave', '1x1', '-border', '1', png]);
  parts.push(png, '-geometry', `+${x}+${yy}`, '-composite');
}

for (const s of scenes) {
  text(16, y + 18, 18, '#1c1d20', data.scenes[s].name);
  y += 30;
  rows.forEach((row, r) => {
    if (r === 0 || across) {
      let x = LEFT;
      for (const [, z, label] of row.cells) {
        text(x, y + 10, 12, '#63666e', label);
        x += widthOf(z) + GAP;
      }
      y += 18;
    }
    text(16, y + 14, 13, '#63666e', row.label);
    let x = LEFT;
    for (const [locale, z] of row.cells) {
      const shot = data.shots.find((q) => q.scene === s && q.size === z && q.locale === locale);
      if (shot && shot.image >= 0) picture(shot, z, x, y);
      x += widthOf(z) + GAP;
    }
    y += H + GAP;
  });
  y += 6;
}
convert(['-size', `${total}x${y}`, 'xc:#f6f6f4', ...font, ...parts, '-strip', '-define', 'png:compression-level=9', '+dither', '-colors', '255', output]);
rmSync(work, { recursive: true, force: true });
