import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync, appendFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './errors.js';
import { findGodot, godotVersion, displayFor, run } from './godot.js';
import { findProject, readSettings, findMenus, listFiles, globToRegExp, copyProject } from './project.js';
import { defaultSizes, parseSize, readConfig } from './options.js';
import { resolveOutside, findHardcoded, applyIgnore, groupProblems } from './analyze.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Settings for the copy only. Godot reads override.cfg after project.godot. */
const OVERRIDE = `

; written by uisheet into its temporary copy
[application]
run/low_processor_mode=false
run/main_loop_type="SceneTree"
run/max_fps=0
boot_splash/show_image=false
boot_splash/minimum_display_time=0

[debug]
gdscript/warnings/enable=false
file_logging/enable_file_logging=false
file_logging/enable_file_logging.pc=false

[display]
window/size/mode=0
window/size/window_width_override=320
window/size/window_height_override=180
window/size/borderless=true
window/size/no_focus=true
window/size/always_on_top=false
window/size/transparent=false
window/per_pixel_transparency/allowed=false
window/vsync/vsync_mode=0

[xr]
openxr/enabled=false

[internationalization]
pseudolocalization/use_pseudolocalization=false
pseudolocalization/expansion_ratio=%EXPAND%
pseudolocalization/replace_with_accents=true
pseudolocalization/double_vowels=false
pseudolocalization/fake_bidi=false
pseudolocalization/override=false
pseudolocalization/skip_placeholders=true
pseudolocalization/prefix="["
pseudolocalization/suffix="]"
`;

/** Which scenes to draw, from the command line, the config or the project itself. */
export function chooseScenes(root, options, config, mainScene) {
  const exclude = [...(config.exclude ?? []), ...(options.exclude ?? [])].map(globToRegExp);
  const all = () => listFiles(root, /\.(tscn|scn)$/i);
  const expand = (pattern) => {
    const clean = pattern.replaceAll('\\', '/').replace(/^res:\/\//, '').replace(/^\.\//, '');
    if (existsSync(path.join(root, clean)) && !statSync(path.join(root, clean)).isDirectory()) return [clean];
    const re = globToRegExp(clean.includes('/') || /[*?{]/.test(clean) ? clean : `**/${clean}`);
    const loose = clean.includes('/') ? re : globToRegExp(`**/${clean}`);
    const hits = all().filter((f) => re.test(f) || loose.test(f));
    if (!hits.length) throw new UserError(`No scene matches "${pattern}" in ${root.replaceAll('\\', '/')}.`);
    return hits;
  };
  let entries;
  let parts = [];
  if (options.scenes?.length) {
    entries = options.scenes.flatMap(expand).flatMap((file) => {
      const own = (config.scenes ?? []).filter((e) => expandQuiet(expand, e.scene).includes(file));
      return own.length ? own.map((e) => ({ ...e, scene: file })) : [{ scene: file }];
    });
  } else if (config.scenes?.length) {
    entries = config.scenes.flatMap((e) => expand(e.scene).map((file) => ({ ...e, scene: file })));
  } else {
    const found = findMenus(root, mainScene);
    parts = found.parts;
    entries = found.menus.map((file) => ({ scene: file }));
  }
  const seen = new Set();
  const scenes = [];
  for (const entry of entries) {
    if (exclude.some((re) => re.test(entry.scene))) continue;
    const name = entry.name ?? path.posix.basename(entry.scene).replace(/\.t?scn$/i, '');
    const key = `${entry.scene}\0${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scenes.push({ ...entry, file: entry.scene, name });
  }
  // Two scenes called menu.tscn: say which is which.
  for (const s of scenes) if (scenes.some((o) => o !== s && o.name === s.name && o.file !== s.file)) s.label = `${s.name} (${path.posix.dirname(s.file)})`;
  for (const s of scenes) s.name = s.label ?? s.name;
  return { scenes, parts };
}

function expandQuiet(expand, pattern) {
  try {
    return expand(pattern);
  } catch {
    return [];
  }
}

function scriptPath(root, value) {
  if (!value) return '';
  if (value.startsWith('res://') || value.startsWith('uid://')) return value;
  const full = path.resolve(root, value);
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new UserError(`The setup script ${value} has to be inside the project.`);
  if (!existsSync(full)) throw new UserError(`There is no setup script ${value}.`);
  return `res://${rel.replaceAll('\\', '/')}`;
}

/**
 * Draws every scene x language x size.
 * @param {object} options see index.d.ts
 */
export async function makeSheet(options = {}) {
  const log = options.onProgress ?? (() => {});
  const started = Date.now();
  const root = findProject(options.project ?? '.');
  const settings = readSettings(root);
  if (settings.configVersion < 5) throw new UserError('This is a Godot 3 project. uisheet needs Godot 4.');
  const config = options.configData ?? readConfig(root, options.config);

  const preset = defaultSizes(settings);
  const asked = options.sizes ?? config.sizes;
  const sizes = asked?.length ? asked.map((s) => (typeof s === 'string' ? parseSize(s) : s)) : preset.sizes;
  const { scenes, parts } = chooseScenes(root, options, config, settings.mainScene);
  if (!scenes.length) {
    throw new UserError('Found no menu scenes (root node Control or CanvasLayer). Name them: uisheet --scenes "ui/**/*.tscn"');
  }
  const pseudo = { enabled: options.pseudo ?? config.pseudo !== false, accents: options.accents ?? config.pseudo?.accents ?? true, expand: config.pseudo?.expand ?? 0.35 };
  const locales = [...(options.locales ?? config.locales ?? [])];
  if (locales.length && pseudo.enabled && !locales.includes('pseudo') && !options.locales) locales.push('pseudo');

  const plan = {
    skip: 0,
    bad: [],
    wait: options.wait ?? config.wait ?? 1000,
    quality: Math.min(100, Math.max(1, options.quality ?? 85)) / 100,
    maxImage: Math.max(64, options.maxImage || 1600),
    pseudo,
    sizes,
    locales,
    scenes: scenes.map((s) => ({
      path: `res://${s.file}`, name: s.name, setup: scriptPath(root, s.setup), show: s.show ?? [], hide: s.hide ?? [], press: s.press ?? [], set: s.set ?? {},
      ...(s.wait !== undefined ? { wait: s.wait } : {}),
    })),
  };
  if (options.dryRun) return { root, settings, scenes, parts, sizes, locales };

  const godot = findGodot(options.godot ?? config.godot);
  const version = godotVersion(godot);
  const display = displayFor(godot, process.env, { xvfb: options.xvfb });

  const work = mkdtempSync(path.join(tmpdir(), 'uisheet-'));
  const clean = () => {
    if (!options.keep) rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const abort = new AbortController();
  const onSignal = () => {
    abort.abort();
    setTimeout(() => {
      clean();
      process.exit(130);
    }, 300);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    const copy = path.join(work, 'project');
    const shotsDir = path.join(work, 'shots');
    mkdirSync(shotsDir);
    log({ step: 'copy' });
    const copied = copyProject(root, copy);
    log({ step: 'copied', ...copied });
    writeFileSync(path.join(work, '.gdignore'), '');

    // The game gets its own empty user:// folder, so saves and settings stay as they are.
    const home = path.join(work, 'home');
    mkdirSync(home);
    const env = { ...process.env, XDG_DATA_HOME: home, XDG_CONFIG_HOME: home, UISHEET: '1' };
    if (process.platform === 'win32') Object.assign(env, { APPDATA: home, LOCALAPPDATA: home });

    log({ step: 'import' });
    await importProject(godot, version, copy, env, options, abort.signal);

    const inside = path.join(copy, '__uisheet');
    mkdirSync(inside);
    for (const file of ['runner.gd', 'runner.tscn']) copyFileSync(path.join(HERE, 'godot', file), path.join(inside, file));
    appendFileSync(path.join(copy, 'override.cfg'), OVERRIDE.replace('%EXPAND%', String(pseudo.expand)));

    plan.out = shotsDir.replaceAll('\\', '/');
    const renderer = options.renderer ?? config.renderer ?? 'gl_compatibility';
    const args = [
      ...display.prefix, ...display.godotArgs, '--path', copy, '--audio-driver', 'Dummy', '--fixed-fps', '30', '--windowed',
      ...(renderer === 'project' ? [] : ['--rendering-method', renderer]), ...(display.how === 'xvfb' && renderer === 'gl_compatibility' ? ['--rendering-driver', 'opengl3'] : []),
      'res://__uisheet/runner.tscn',
    ];
    const result = await draw({ command: display.command, args, env, plan, inside, shotsDir, options, config, log, signal: abort.signal });

    const { shots, start } = result;
    resolveOutside(shots, sizes);
    const ignored = applyIgnore(shots, config.ignore, scenes, sizes);
    for (const shot of shots) {
      if (!shot.file) continue;
      try {
        shot.image = readFileSync(path.join(shotsDir, shot.file));
      } catch {
        delete shot.file; // a later scene crashed Godot before this one was written
      }
    }
    const hardcoded = findHardcoded(shots, start.translated);
    return {
      project: settings.name, root, godot: start.godot, sizes, locales: start.locales, translated: start.translated, source: start.source,
      scenes: scenes.map((s) => ({ name: s.name, file: s.file })), parts, shots, groups: groupProblems(shots), hardcoded, ignored,
      notes: collectNotes(shots, scenes, settings, preset, asked, version), seconds: (Date.now() - started) / 1000,
      ...(options.keep ? { kept: work } : {}),
    };
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    clean();
  }
}

async function importProject(godot, version, copy, env, options, signal) {
  const lines = [];
  const args = ['--headless', '--path', copy, ...(version.minor >= 3 ? ['--import'] : ['--editor', '--quit'])];
  const { code, timedOut } = await run(godot, args, { env, idleMs: 10 * 60_000, signal, onLine: (l) => (lines.push(l), options.verbose && options.onLog?.(l)) });
  if (timedOut) throw new UserError('Godot did not finish importing the project.');
  if (!existsSync(path.join(copy, '.godot'))) {
    throw new UserError(`Godot could not import the project (exit code ${code}).\n${lines.filter((l) => /ERROR/.test(l)).slice(0, 5).join('\n')}`);
  }
}

/** Runs Godot, and again without the scene that crashed, until all is drawn. */
async function draw({ command, args, env, plan, inside, shotsDir, options, config, log, signal }) {
  const shots = new Map();
  const errors = new Map();
  const failed = new Map();
  const seconds = options.timeout ?? config.timeout ?? 60;
  let start;
  const file = path.join(shotsDir, 'shots.jsonl');
  for (let round = 0; round <= plan.scenes.length; round++) {
    writeFileSync(path.join(inside, 'plan.json'), JSON.stringify(plan));
    let current = -1;
    const lines = [];
    const { timedOut, code } = await run(command, args, {
      // Starting up says nothing about a scene, so that always gets a minute.
      env, signal, idleMs: () => (current < 0 && seconds ? Math.max(60, seconds) : seconds) * 1000,
      onLine: (line) => {
        options.verbose && options.onLog?.(line);
        const mark = /^@@uisheet (\d+)/.exec(line);
        if (mark) {
          current = Number(mark[1]);
          const total = start ? plan.scenes.length * start.locales.length * plan.sizes.length : undefined;
          if (!start && existsSync(file)) start = readLines(file).find((l) => l.type === 'start');
          log({ step: 'draw', done: current, total });
          return undefined;
        }
        if (current < 0) lines.push(line);
        if (/Failed to load script "res:\/\/__uisheet/.test(line)) return 'stop';
        const error = /^(?:SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|ERROR): (.+)/.exec(line);
        if (error && current >= 0 && !NOISE.test(error[1])) {
          if (!errors.has(current)) errors.set(current, new Set());
          if (errors.get(current).size < 500) errors.get(current).add((line.startsWith('SCRIPT') ? 'Script error: ' : '') + error[1]);
        }
        return current < 0 ? undefined : 'idle';
      },
    });
    const events = existsSync(file) ? readLines(file) : [];
    start ??= events.find((l) => l.type === 'start');
    if (!start) {
      const why = lines.filter((l) => /ERROR|error|Unable|unable/.test(l)).slice(0, 6);
      throw new UserError(`Godot ${timedOut ? 'did not get going in time' : `stopped before it drew anything (exit code ${code})`}.\n${(why.length ? why : lines.slice(-6)).join('\n')}`);
    }
    let open;
    for (const event of events) {
      if (event.type === 'begin') {
        open = event;
        shots.set(event.shot, { shot: event.shot, scene: event.scene, locale: event.locale, size: event.size, problems: [], outside: [], texts: [], notes: [], error: 'not drawn' });
      } else if (event.type === 'shot') {
        const { type, ...rest } = event;
        const shot = shots.get(event.shot);
        delete shot.error;
        Object.assign(shot, rest);
        if (open?.shot === event.shot) open = undefined;
      }
    }
    if (events.at(-1)?.type === 'end') break;
    if (!open) {
      // Stopped between two pictures: go on with the next one.
      const next = Math.max(-1, ...shots.keys()) + 1;
      if (next <= plan.skip) break;
      plan.skip = next;
      continue;
    }
    failed.set(open.shot, timedOut ? `Godot hung on this scene for ${seconds} s.` : 'The scene quit the game or crashed Godot.');
    plan.bad.push(open.scene);
    plan.skip = open.shot + 1;
  }
  for (const [index, error] of failed) shots.get(index).error = error;
  for (const [index, list] of errors) if (shots.has(index)) shots.get(index).errors = [...list];
  return { shots: [...shots.values()].sort((a, b) => a.shot - b.shot), start };
}

/** Engine messages that say nothing about the menu. */
const NOISE = /leaked|still in use at exit|resources? still|pseudolocalization|Condition "!?windows\.has|XDG|dbus|ALSA|XRANDR|libpulse|Vulkan|WASAPI|joypad|Unable to open.*udev/i;

function readLines(file) {
  const list = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      list.push(JSON.parse(line));
    } catch {
      // the last line of a crashed run can be half a line
    }
  }
  return list;
}

function collectNotes(shots, scenes, settings, preset, asked, version) {
  const notes = [];
  const empty = [];
  for (let i = 0; i < scenes.length; i++) {
    const own = shots.filter((s) => s.scene === i);
    const scene = scenes[i].name;
    const error = own.find((s) => s.error)?.error;
    if (error) notes.push({ scene, level: 'error', text: error });
    const first = own.find((s) => s.errors?.length);
    if (first) notes.push({ scene, level: 'warn', text: `Godot printed ${first.errors.length === 1 ? 'an error' : `${first.errors.length} errors`} while this scene ran: ${first.errors[0]}` });
    for (const text of new Set(own.flatMap((s) => s.notes ?? []))) notes.push({ scene, level: 'warn', text });
    if (!error && own.length && own.every((s) => s.seen && !s.seen.texts && !s.seen.controls)) empty.push(scene);
  }
  if (empty.length) {
    notes.push({ level: 'warn', empty: empty.length, text: `Nothing to read or press in ${empty.join(', ')}. ${empty.length === 1 ? 'It' : 'They'} may need a "setup", "show" or "press" entry in uisheet.config.json, or "exclude".` });
  }
  if (preset.portraitSkipped && !asked?.length) {
    notes.push({ level: 'info', text: 'Portrait phones are left out, because the project setting for handheld orientation says landscape. Add them with --sizes 720p,phone-portrait.' });
  }
  if (settings.dotnet && !/mono/.test(version.text)) notes.push({ level: 'warn', text: 'This is a C# project and this Godot has no .NET support, so C# scripts did not run.' });
  return notes;
}
