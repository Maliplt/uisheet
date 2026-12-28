import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, copyFileSync, chmodSync, utimesSync, realpathSync, constants } from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';

const CONTROLS = new Set(
  (
    'Control AspectRatioContainer BaseButton BoxContainer Button CenterContainer CheckBox CheckButton CodeEdit ColorPicker ' +
    'ColorPickerButton ColorRect Container FlowContainer FoldableContainer GraphEdit GraphElement GraphFrame GraphNode GridContainer ' +
    'HBoxContainer HFlowContainer HScrollBar HSeparator HSlider HSplitContainer ItemList Label LineEdit LinkButton MarginContainer ' +
    'MenuBar MenuButton NinePatchRect OptionButton Panel PanelContainer ProgressBar Range ReferenceRect RichTextLabel ScrollBar ' +
    'ScrollContainer Separator Slider SpinBox SplitContainer SubViewportContainer TabBar TabContainer TextEdit TextureButton ' +
    'TextureProgressBar TextureRect Tree VBoxContainer VFlowContainer VScrollBar VSeparator VSlider VSplitContainer VideoStreamPlayer'
  ).split(' '),
);

/** A single one of these is a part of a menu, never a menu. */
const LEAVES = new Set(
  (
    'BaseButton Button CheckBox CheckButton CodeEdit ColorPickerButton HScrollBar HSeparator HSlider ItemList Label LineEdit LinkButton ' +
    'MenuBar MenuButton OptionButton ProgressBar Range RichTextLabel ScrollBar Separator Slider SpinBox TabBar TextEdit TextureButton ' +
    'TextureProgressBar Tree VScrollBar VSeparator VSlider VideoStreamPlayer GraphNode GraphElement GraphFrame'
  ).split(' '),
);

/** Walks up from `start` to the folder with project.godot. */
export function findProject(start) {
  let dir = path.resolve(start);
  if (path.basename(dir) === 'project.godot') dir = path.dirname(dir);
  if (!existsSync(dir)) throw new UserError(`There is no folder ${start}.`);
  for (let at = dir; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, 'project.godot'))) return at;
    if (path.dirname(at) === at) break;
  }
  throw new UserError(`No project.godot in ${dir.replaceAll('\\', '/')} or above it. Run uisheet inside a Godot project, or pass its folder.`);
}

/** The few settings that matter before Godot runs. */
export function readSettings(root) {
  const text = readFileSync(path.join(root, 'project.godot'), 'utf8').replace(/^\uFEFF/, '');
  /** @type {Record<string, string>} */
  const values = {};
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const head = /^\[(.+)\]\s*$/.exec(line);
    if (head) section = head[1];
    const pair = /^([\w/.-]+)=(.*)$/.exec(line);
    if (pair) values[`${section}/${pair[1]}`] = pair[2];
  }
  const text_ = (key) => /^"(.*)"$/.exec(values[key] ?? '')?.[1];
  const number = (key, or) => (Number.isFinite(Number(values[key])) && values[key] !== undefined ? Number(values[key]) : or);
  return {
    name: text_('application/config/name')?.replace(/\\(["\\])/g, '$1') || path.basename(root),
    configVersion: number('/config_version', 5) || 5,
    width: number('display/window/size/viewport_width', 1152),
    height: number('display/window/size/viewport_height', 648),
    orientation: number('display/window/handheld/orientation', 0),
    mainScene: text_('application/run/main_scene')?.replace(/^res:\/\//, ''),
    dotnet: 'dotnet/project/assembly_name' in values,
  };
}

const SKIP_DIRS = new Set(['.git', '.svn', '.hg', 'node_modules', '.godot', '.import', '.vscode', '.idea', '.vs', '__uisheet']);

/** Files of the project as res:// paths without the prefix. */
export function listFiles(root, wanted) {
  const found = [];
  const walk = (rel) => {
    const dir = path.join(root, rel);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.name === '.gdignore') || (rel && entries.some((e) => e.name === 'project.godot'))) return;
    for (const entry of entries) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(next);
      } else if (wanted.test(entry.name)) found.push(next);
    }
  };
  walk('');
  return found.sort();
}

/** Reads what a .tscn says about its root node, without Godot. The line can have lists in it: groups=["menus"]. */
export function readScene(text) {
  const root = /^\[node name="[^"]*"((?:(?!parent=)(?:[^\]\n]|\](?![ \t\r]*$)))*)\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
  if (!root) return undefined;
  const type = /type="(\w+)"/.exec(root[1])?.[1];
  const id = /instance=ExtResource\(\s*"?([^")\s]+)"?\s*\)/.exec(root[1])?.[1];
  let base;
  if (id) {
    for (const [line] of text.matchAll(/^\[ext_resource .*\]\s*$/gm)) {
      if (new RegExp(`[ \\t]id="?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?[ \\]]`).test(line)) base = /path="res:\/\/([^"]+)"/.exec(line)?.[1];
    }
  }
  const body = root[2];
  const one = (key) => new RegExp(`^${key} = 1(\\.0)?\\s*$`, 'm').test(body);
  const fills = /^anchors_preset = 15\s*$/m.test(body) || (one('anchor_right') && one('anchor_bottom'));
  return { type, base, fills, uid: /^\[gd_scene[^\]]*uid="(uid:\/\/[^"]+)"/m.exec(text)?.[1] };
}

export function globToRegExp(glob) {
  let source = '';
  let inBraces = false;
  const g = glob.replaceAll('\\', '/').replace(/^res:\/\//, '').replace(/^\.\//, '');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (g.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (g.startsWith('**', i)) {
      source += '.*';
      i += 1;
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else if (c === '{' && !inBraces && g.includes('}', i)) {
      source += '(?:';
      inBraces = true;
    } else if (c === '}' && inBraces) {
      source += ')';
      inBraces = false;
    } else if (c === ',' && inBraces) source += '|';
    else source += c.replace(/[.+^$(){}|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'u');
}

/**
 * Which scenes are menus. A scene counts when its root is a CanvasLayer or a
 * Control. Parts that other scenes use (a list row, an icon button) are left out
 * unless they fill the screen.
 * @returns {{ menus: string[], parts: string[] }}
 */
export function findMenus(root, mainScene) {
  const files = listFiles(root, /\.(tscn|gd|cs|tres)$/i);
  const texts = new Map();
  for (const file of files) {
    try {
      texts.set(file, readFileSync(path.join(root, file), 'utf8'));
    } catch {
      // unreadable: Godot will complain about it better than we can
    }
  }
  const scenes = new Map();
  for (const [file, text] of texts) {
    if (!file.toLowerCase().endsWith('.tscn')) continue;
    const scene = readScene(text);
    if (scene) scenes.set(file, scene);
  }
  const resolve = (file, depth = 0) => {
    const scene = scenes.get(file);
    if (!scene || depth > 20) return undefined;
    if (scene.type) return { type: scene.type, fills: scene.fills };
    const base = scene.base && resolve(scene.base, depth + 1);
    return base ? { type: base.type, fills: scene.fills || base.fills } : undefined;
  };
  const menus = [];
  const parts = [];
  for (const [file, scene] of scenes) {
    if (file.startsWith('addons/')) continue;
    const kind = resolve(file);
    if (!kind) continue;
    if (kind.type !== 'CanvasLayer' && !CONTROLS.has(kind.type)) continue;
    const base = file.slice(file.lastIndexOf('/') + 1);
    const used = () => {
      for (const [other, text] of texts) {
        if (other === file) continue;
        // also preload("row.tscn") next to it
        for (const needle of [`/${base}"`, `"${base}"`, scene.uid && `"${scene.uid}"`]) {
          for (let at = needle ? text.indexOf(needle) : -1; at >= 0; at = text.indexOf(needle, at + 1)) {
            // change_scene_to_file("res://options.tscn") makes it a screen, not a part
            const line = text.slice(text.lastIndexOf('\n', at) + 1, at);
            if (!/change_scene/i.test(line)) return true;
          }
        }
      }
      return false;
    };
    const part = LEAVES.has(kind.type) || (kind.type !== 'CanvasLayer' && !kind.fills && used());
    if (file === mainScene || (scene.uid && scene.uid === mainScene) || !part) menus.push(file);
    else parts.push(file);
  }
  return menus.length ? { menus, parts } : { menus: parts, parts: [] };
}

const COPY_SKIP = new Set(['.git', '.svn', '.hg', 'node_modules', '.import', '.vscode', '.idea', '.vs']);

/**
 * Copies the project. Godot writes import files and caches next to what it
 * opens, and a game may write anywhere, so the original is only ever read.
 * @returns {{ files: number, bytes: number }}
 */
export function copyProject(from, to) {
  const total = { files: 0, bytes: 0 };
  const walk = (src, dst, top, above) => {
    const real = realpathSync(src);
    if (above.includes(real)) return; // a link to a folder it is in
    const entries = readdirSync(src, { withFileTypes: true });
    if (!top && entries.some((e) => e.name === 'project.godot')) return;
    mkdirSync(dst, { recursive: true });
    for (const entry of entries) {
      if (COPY_SKIP.has(entry.name) || (entry.name === 'shader_cache' && path.basename(src) === '.godot')) continue;
      const a = path.join(src, entry.name);
      const b = path.join(dst, entry.name);
      let info;
      try {
        info = statSync(a);
      } catch {
        continue; // a link to nowhere
      }
      if (info.isDirectory()) walk(a, b, false, [...above, real]);
      else if (info.isFile()) {
        copyFileSync(a, b, constants.COPYFILE_FICLONE);
        // Perforce and the like keep files read-only. The copy has to be writable.
        if (!(info.mode & 0o200)) chmodSync(b, info.mode | 0o200);
        utimesSync(b, info.atime, info.mtime);
        total.files += 1;
        total.bytes += info.size;
      }
    }
  };
  walk(from, to, true, []);
  return total;
}
