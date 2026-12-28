import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGodot, displayFor } from '../src/godot.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'bin', 'uisheet.js');
const DEMO = path.join(HERE, 'fixtures', 'demo');
const cli = (args, options = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 60_000, ...options });

function inTemp(run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'uisheet-cli ış-'));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('--help, --version, --list', () => {
  assert.match(cli(['--help']).stdout, /Exit codes/);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  const list = cli([DEMO, '--list']);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /3 menus/);
  assert.match(list.stdout, /ui\/save_slot\.tscn/);
  const json = JSON.parse(cli([DEMO, '--list', '--json', '--sizes', '1080p']).stdout);
  assert.deepEqual(json.scenes, ['ui/main_menu.tscn', 'ui/pause.tscn', 'ui/settings.tscn']);
  assert.equal(json.sizes.length, 1);
  assert.equal(JSON.parse(cli([DEMO, '--list', '--json', '--scenes', 'ui/{main_menu,pause}.tscn']).stdout).scenes.length, 2);
});

test('user mistakes: one line, exit code 2, no stack', () => {
  inTemp((dir) => {
    const wrong = (args, pattern, options) => {
      const run = cli(args, options);
      assert.equal(run.status, 2);
      assert.match(run.stderr, pattern);
      assert.doesNotMatch(run.stderr, /\n\s+at /);
      assert.equal(run.stdout, '');
    };
    wrong([dir], /No project\.godot in/);
    wrong([path.join(dir, 'nowhere')], /There is no folder/);
    wrong([DEMO, '--what'], /Unknown option/);
    wrong([DEMO, '--fail-on', 'everything'], /does not know "everything"/);
    wrong([DEMO, '--godot', path.join(dir, 'godot')], /--godot points to/);
    wrong([DEMO, '--scenes', 'nope/*.tscn'], /No scene matches/);
    wrong([DEMO, '--scenes', 'ui/{main_menu,pause'], /No scene matches/);
    wrong([DEMO, '--out', dir], /is a folder/);
    writeFileSync(path.join(dir, 'menu.tscn'), 'mine');
    wrong([DEMO, '--out', path.join(dir, 'menu.tscn')], /exists and does not look like/);
    writeFileSync(path.join(dir, 'project.godot'), 'config_version=4\n');
    wrong([dir], /Godot 3/);
    writeFileSync(path.join(dir, 'project.godot'), 'config_version=5\n');
    wrong([dir], /no menu scenes/);
  });
});

test('looks for Godot in --godot, $GODOT and PATH', () => {
  inTemp((dir) => {
    const win = process.platform === 'win32';
    const make = (name) => {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, '');
      chmodSync(file, 0o755);
      return file;
    };
    const a = make(win ? 'a/Godot_v4.5-stable_win64.exe' : 'a/Godot_v4.5-stable_linux.x86_64');
    const b = make(win ? 'b/godot.exe' : 'b/godot');
    assert.equal(findGodot(a, {}), a);
    assert.equal(findGodot(path.join(dir, 'a'), {}), a);
    assert.equal(findGodot(undefined, { GODOT: a, PATH: path.join(dir, 'b') }), a);
    assert.equal(findGodot(undefined, { PATH: path.join(dir, 'b') }), b);
    assert.throws(() => findGodot(undefined, { GODOT: path.join(dir, 'gone') }), /\$GODOT points to/);
    if (win) {
      const twin = make('a/Godot_v4.5-stable_win64_console.exe');
      assert.equal(findGodot(a, {}), twin);
    }
  });
});

test('Linux without a display', { skip: process.platform !== 'linux' && 'Linux only' }, () => {
  inTemp((dir) => {
    assert.throws(() => displayFor('/godot', { PATH: dir }), /apt-get install -y xvfb/);
    writeFileSync(path.join(dir, 'xvfb-run'), '#!/bin/sh\n', { mode: 0o755 });
    assert.equal(displayFor('/godot', { PATH: dir }).how, 'xvfb');
    assert.equal(displayFor('/godot', { PATH: dir, DISPLAY: ':0' }).how, 'display');
  });
});
