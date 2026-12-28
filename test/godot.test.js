// These need a real Godot 4: set GODOT, or have it where uisheet looks for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGodot, displayFor } from '../src/godot.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'bin', 'uisheet.js');
let skip = false;
try {
  displayFor(findGodot());
} catch (error) {
  skip = error.message.split('\n')[0];
}

const cli = (args, options = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 100_000, ...options });

/** Every file with its content and its time, so that even a rewrite shows. */
function fingerprint(dir) {
  const lines = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) {
        lines.push(`${full}/`);
        walk(full);
      } else lines.push(`${full} ${statSync(full).mtimeMs} ${createHash('sha256').update(readFileSync(full)).digest('hex')}`);
    }
  };
  walk(dir);
  return lines.sort().join('\n');
}

test('the demo project: exactly the planted defects, nothing else', { skip }, () => {
  const work = mkdtempSync(path.join(tmpdir(), 'uisheet-ığüş çalışma-'));
  try {
    const project = path.join(work, 'gece limanı');
    cpSync(path.join(HERE, 'fixtures', 'demo'), project, { recursive: true });
    const before = fingerprint(project);
    const run = cli([project, '--sizes', '720p,ultrawide', '--out', path.join(work, 'sheet.html'), '--json', '--fail-on', 'cut']);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(fingerprint(project), before, 'the project must stay byte for byte the same');
    const data = JSON.parse(run.stdout);
    assert.deepEqual(data.locales, ['en', 'de', 'ja', 'tr', 'pseudo']);
    assert.equal(data.summary.pictures, 3 * 2 * 5);
    const short = (f) => `${f.kind} ${f.node ?? f.font} ${f.locales.join(',')} ${f.sizes.join(',')}`;
    assert.deepEqual(data.findings.filter((f) => !f.pseudoOnly).map(short).sort(), [
      'cut Center/Box/Rows/Warning de 720p,ultrawide', // clip_text, the third line is lost
      'cut Menu/NewGame de 720p,ultrawide', // clip_text in a 180 px button
      'glyph title.fnt tr 720p,ultrawide', // the title font has no ı
      'offscreen Bug en,de,ja,tr,pseudo 720p', // placed at x = 1300
      'overlap Card/VolumeLabel de 720p,ultrawide', // runs into the slider
      'untranslated Menu/Report de,ja,tr 720p,ultrawide',
      'untranslated Tagline ja 720p,ultrawide',
    ]);
    assert.deepEqual(data.findings.filter((f) => f.pseudoOnly).map(short), ['spill Card/Badge/BadgeText pseudo 720p,ultrawide']);
    assert.deepEqual(data.sameInEveryLanguage.map((t) => t.text), ['Early build 0.3']);
    assert.deepEqual(data.findings.find((f) => f.kind === 'glyph').missing, 'ı');
    assert.ok(statSync(path.join(work, 'sheet.html')).size > 100_000);
    assert.ok(!readdirSync(tmpdir()).some((n) => /^uisheet-\w{6}$/.test(n) && existsSync(path.join(tmpdir(), n, 'home', 'x'))));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('menus that quit, leave, hang on errors or need a push', { skip }, () => {
  const work = mkdtempSync(path.join(tmpdir(), 'uisheet-nasty-'));
  const put = (name, text) => {
    mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    writeFileSync(path.join(work, name), text.replaceAll('\n', '\r\n'));
  };
  const menu = (script) => `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://${script}" id="1"]

[node name="Menu" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
script = ExtResource("1")

[node name="Open" type="Button" parent="."]
offset_right = 200.0
offset_bottom = 60.0
text = "Open"

[node name="Page" type="Label" parent="."]
visible = false
offset_left = 300.0
offset_right = 340.0
offset_bottom = 40.0
text = "A page that was hidden"
clip_text = true
`;
  try {
    // Untyped code as an error would stop our own runner too, if it were not switched off.
    put('project.godot', 'config_version=5\n\n[application]\n\nconfig/name="Nasty"\nrun/low_processor_mode=true\n\n[debug]\n\ngdscript/warnings/untyped_declaration=2\n\n[display]\n\nwindow/size/mode=3\n');
    put('a_quits.tscn', menu('quits.gd'));
    put('quits.gd', 'extends Control\n\nfunc _ready() -> void:\n\tOS.kill(OS.get_process_id())\n');
    put('b_leaves.tscn', menu('leaves.gd'));
    put('leaves.gd', 'extends Control\n\nfunc _ready() -> void:\n\tget_tree().paused = true\n\tget_tree().change_scene_to_file("res://c_plain.tscn")\n');
    put('c_plain.tscn', menu('plain.gd'));
    put('plain.gd', 'extends Control\n\nfunc _ready() -> void:\n\t$Open.pressed.connect(func() -> void: $Page.show())\n');
    put('d_spams.tscn', menu('spams.gd'));
    put('spams.gd', 'extends Control\n\nfunc _ready() -> void:\n\twhile true:\n\t\tprint("still here")\n\t\tOS.delay_msec(5)\n');
    put('tools/setup.gd', 'extends RefCounted\n\nfunc before_ready(root: Node, ctx: Dictionary) -> void:\n\troot.get_node("Open").text = "%s %d" % [ctx.locale, ctx.size.x]\n\nfunc setup(root: Node, _ctx: Dictionary) -> void:\n\tawait root.get_tree().process_frame\n\troot.get_node("Page").text = "Set by the setup script"\n');
    put('uisheet.config.json', JSON.stringify({
      sizes: ['small=640x360'],
      timeout: 12,
      scenes: ['a_quits.tscn', 'b_leaves.tscn', 'c_plain.tscn', 'd_spams.tscn', { scene: 'c_plain.tscn', name: 'page open', press: ['Open'], setup: 'tools/setup.gd' }, { scene: 'c_plain.tscn', name: 'wrong', show: 'Nope' }],
    }));
    const before = fingerprint(work);
    const run = cli(['--json', '--fail-on', 'error'], { cwd: work });
    assert.equal(run.status, 1, run.stderr);
    assert.equal(fingerprint(work), before);
    const data = JSON.parse(run.stdout);
    const note = (scene) => data.notes.filter((n) => n.scene === scene).map((n) => n.text).join(' ');
    assert.match(note('a_quits'), /quit the game or crashed/);
    assert.match(note('b_leaves'), /switched to another scene/);
    assert.equal(note('c_plain'), '');
    assert.match(note('d_spams'), /hung on this scene for 12 s/);
    assert.match(note('wrong'), /No node at "Nope"/);
    assert.equal(data.shots.filter((s) => !s.error).length, 8);
    assert.deepEqual(data.findings.map((f) => [f.name, f.kind, f.node, f.text]), [['page open', 'cut', 'Page', 'Set by the setup script']]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
