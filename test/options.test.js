import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSize, parseArgs, parseFailOn, readConfig, defaultSizes } from '../src/options.js';

test('sizes: numbers, names and presets', () => {
  assert.deepEqual(parseSize('1600x900'), { name: '1600x900', width: 1600, height: 900 });
  assert.deepEqual(parseSize('tv=3840X2160'), { name: 'tv', width: 3840, height: 2160 });
  assert.deepEqual(parseSize('steamdeck'), { name: 'steamdeck', width: 1280, height: 800 });
  assert.throws(() => parseSize('big'), /not a size/);
  assert.throws(() => parseSize('10x10'), /between 64 and 8192/);
});

test('portrait phones only for projects that can be held upright', () => {
  const names = (s) => defaultSizes(s).sizes.map((x) => x.name);
  assert.ok(!names({ width: 1280, height: 720, orientation: 0 }).includes('phone-portrait'));
  assert.ok(names({ width: 1280, height: 720, orientation: 6 }).includes('phone-portrait'));
  assert.ok(names({ width: 720, height: 1280, orientation: 0 }).includes('phone-portrait'));
});

test('arguments', () => {
  const a = parseArgs(['game', '-s', 'a.tscn,b.tscn', '--scenes=c.tscn', '--json', '--wait', '20', '--no-pseudo', '--fail-on', 'any']);
  assert.deepEqual(a._, ['game']);
  assert.deepEqual(a.scenes, ['a.tscn', 'b.tscn', 'c.tscn']);
  assert.equal(a.json, true);
  assert.equal(a.wait, 20);
  assert.equal(a.noPseudo, true);
  assert.equal(parseArgs(['--json=x.json']).json, 'x.json');
  assert.throws(() => parseArgs(['--bogus']), /Unknown option --bogus/);
  assert.throws(() => parseArgs(['--sizes']), /needs a value/);
  assert.throws(() => parseArgs(['--wait', 'soon']), /needs a number/);
  assert.throws(() => parseArgs(['a', 'b']), /One project/);
});

test('--fail-on', () => {
  assert.equal(parseFailOn([]).kinds.size, 0);
  assert.ok(parseFailOn(['any']).error);
  assert.deepEqual([...parseFailOn(['cut', 'glyph']).kinds], ['cut', 'glyph']);
  assert.equal(parseFailOn(['pseudo']).kinds.size, 6);
  assert.throws(() => parseFailOn(['cuts']), /does not know "cuts"/);
});

test('config: a typo is an error, not silence', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'uisheet-config-'));
  const put = (value) => writeFileSync(path.join(dir, 'uisheet.config.json'), typeof value === 'string' ? value : JSON.stringify(value));
  try {
    assert.deepEqual(readConfig(dir), {});
    put('\uFEFF{\r\n"sizes": {"tv": "3840x2160"},\r\n"scenes": ["a.tscn", {"scene": "b.tscn", "press": "Open"}]\r\n}');
    const config = readConfig(dir);
    assert.deepEqual(config.sizes, ['tv=3840x2160']);
    assert.deepEqual(config.scenes, [{ scene: 'a.tscn' }, { scene: 'b.tscn', press: ['Open'] }]);
    put({ scene: [] });
    assert.throws(() => readConfig(dir), /unknown key "scene"/);
    put({ scenes: [{ scene: 'a.tscn', setpu: 'x' }] });
    assert.throws(() => readConfig(dir), /unknown key "setpu"/);
    put({ scenes: [{ scene: 'a.tscn', set: { visible: true } }] });
    assert.throws(() => readConfig(dir), /node\/path:property/);
    put('{');
    assert.throws(() => readConfig(dir), /not valid JSON/);
    assert.throws(() => readConfig(dir, path.join(dir, 'other.json')), /no config file/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
