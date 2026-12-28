import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, symlinkSync, chmodSync, existsSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readScene, globToRegExp, findMenus, findProject, readSettings, copyProject } from '../src/project.js';
import { chooseScenes } from '../src/sheet.js';

function tree(files) {
  const root = path.join(mkdtempSync(path.join(tmpdir(), 'uisheet-ışık klasörü-')), 'oyun projesi');
  for (const [name, text] of Object.entries({ 'project.godot': 'config_version=5\r\n[application]\r\nconfig/name="Işık"\r\nrun/main_scene="res://start.tscn"\r\n', ...files })) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return { root, done: () => rmSync(path.dirname(root), { recursive: true, force: true }) };
}
const scene = (type, { fills = false, uid = '' } = {}) =>
  `[gd_scene format=3${uid ? ` uid="${uid}"` : ''}]\r\n\r\n[node name="R" type="${type}"]\r\n${fills ? 'anchors_preset = 15\r\nanchor_right = 1.0\r\nanchor_bottom = 1.0\r\n' : ''}\r\n[node name="C" type="Label" parent="."]\r\nanchors_preset = 15\r\n`;

test('reads the root node only', () => {
  assert.deepEqual(readScene(scene('Control')), { type: 'Control', base: undefined, fills: false, uid: undefined });
  assert.equal(readScene(scene('Control', { fills: true })).fills, true);
  const child = readScene('[gd_scene load_steps=2 format=3 uid="uid://abc"]\n\n[ext_resource type="PackedScene" uid="uid://x" path="res://ui/base.tscn" id="1_x"]\n[ext_resource type="Script" path="res://other.gd" id="11_x"]\n\n[node name="A" instance=ExtResource("1_x")]\n');
  assert.equal(child.base, 'ui/base.tscn');
  assert.equal(child.uid, 'uid://abc');
  assert.equal(readScene('not a scene'), undefined);
  // A root node in a group has a ] in the middle of its line.
  const grouped = readScene('[gd_scene format=3]\n\n[node name="M" type="Control" groups=["menus", "x"]]\nanchors_preset = 15\n\n[node name="L" type="Label" parent="."]\n');
  assert.deepEqual([grouped.type, grouped.fills], ['Control', true]);
});

test('globs', () => {
  assert.ok(globToRegExp('ui/**/*.tscn').test('ui/a/b.tscn'));
  assert.ok(globToRegExp('ui/**/*.tscn').test('ui/b.tscn'));
  assert.ok(!globToRegExp('ui/*.tscn').test('ui/a/b.tscn'));
  assert.ok(globToRegExp('res://ui/{a,b}.tscn').test('ui/b.tscn'));
  assert.ok(globToRegExp('ui\\menü.tscn').test('ui/menü.tscn'));
  assert.ok(globToRegExp('ui/{a.tscn').test('ui/{a.tscn'));
});

test('finds menus and leaves out parts', () => {
  const { root, done } = tree({
    'start.tscn': scene('PanelContainer'),
    'full.tscn': scene('Control', { fills: true }),
    'hud.tscn': scene('CanvasLayer'),
    'level.tscn': scene('Node2D'),
    'row.tscn': scene('HBoxContainer', { uid: 'uid://row' }),
    'badge.tscn': scene('PanelContainer'),
    'button.tscn': scene('Button', { fills: true }),
    'options.tscn': scene('MarginContainer'),
    'inherited.tscn': '[gd_scene load_steps=2 format=3]\n[ext_resource type="PackedScene" path="res://full.tscn" id="1"]\n[node name="X" instance=ExtResource("1")]\n',
    'list.gd': 'const Row = preload("uid://row")\nconst Badge = preload("badge.tscn")\nfunc go():\n\tget_tree().change_scene_to_file("res://options.tscn")\n\tget_tree().change_scene_to_file("res://start.tscn")\n',
    'addons/thing/panel.tscn': scene('Control', { fills: true }),
    'docs/.gdignore': '',
    'docs/old.tscn': scene('Control', { fills: true }),
    'nested/project.godot': '',
    'nested/other.tscn': scene('Control', { fills: true }),
  });
  try {
    const { menus, parts } = findMenus(root, readSettings(root).mainScene);
    assert.deepEqual(menus.sort(), ['full.tscn', 'hud.tscn', 'inherited.tscn', 'options.tscn', 'start.tscn']);
    assert.deepEqual(parts.sort(), ['badge.tscn', 'button.tscn', 'row.tscn']);
    const picked = chooseScenes(root, { scenes: ['row.tscn', '*u*.tscn'], exclude: ['button.tscn'] }, {});
    assert.deepEqual(picked.scenes.map((s) => s.file), ['row.tscn', 'full.tscn', 'hud.tscn']);
    assert.throws(() => chooseScenes(root, { scenes: ['nope.tscn'] }, {}), /No scene matches "nope.tscn"/);
  } finally {
    done();
  }
});

test('finds the project from a folder inside it, and copies it without touching it', () => {
  const { root, done } = tree({ 'ui/a.tscn': scene('Control'), '.git/HEAD': 'x', '.godot/shader_cache/x': '1', '.godot/imported/y': '2', 'boş.txt': '' });
  try {
    assert.equal(findProject(path.join(root, 'ui')), root);
    assert.equal(readSettings(root).name, 'Işık');
    const to = path.join(path.dirname(root), 'copy');
    copyProject(root, to);
    assert.ok(existsSync(path.join(to, 'boş.txt')));
    assert.ok(existsSync(path.join(to, '.godot/imported/y')));
    assert.ok(!existsSync(path.join(to, '.git')));
    assert.ok(!existsSync(path.join(to, '.godot/shader_cache')));
    assert.equal(readFileSync(path.join(to, 'ui/a.tscn'), 'utf8'), scene('Control'));
    assert.ok(Math.abs(statSync(path.join(to, 'ui/a.tscn')).mtimeMs - statSync(path.join(root, 'ui/a.tscn')).mtimeMs) < 1000);
  } finally {
    done();
  }
});

test('the copy: read-only files become writable, two links to one folder are two folders', { skip: process.platform === 'win32' && 'needs symlinks' }, () => {
  const { root, done } = tree({ 'real/a.tscn': 'a', 'override.cfg': 'x=1' });
  try {
    chmodSync(path.join(root, 'override.cfg'), 0o444);
    symlinkSync(path.join(root, 'real'), path.join(root, 'alias'));
    symlinkSync(root, path.join(root, 'real', 'loop'));
    const copy = path.join(path.dirname(root), 'copy');
    copyProject(root, copy);
    assert.ok(statSync(path.join(copy, 'override.cfg')).mode & 0o200);
    assert.ok(existsSync(path.join(copy, 'real', 'a.tscn')) && existsSync(path.join(copy, 'alias', 'a.tscn')));
    assert.ok(!existsSync(path.join(copy, 'real', 'loop')));
  } finally {
    done();
  }
});
