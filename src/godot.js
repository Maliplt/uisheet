import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const isRunnable = (p) => {
  if (!isFile(p)) return false;
  if (process.platform === 'win32') return true;
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Files that look like a Godot 4 editor, newest version first. */
function godotFilesIn(dir, depth = 1) {
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of names) {
    if (!/godot/i.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.name.endsWith('.app')) {
      const inner = path.join(full, 'Contents', 'MacOS', 'Godot');
      if (isRunnable(inner)) found.push(inner);
    } else if (entry.isDirectory()) {
      if (depth > 0) found.push(...godotFilesIn(full, depth - 1));
    } else if (looksLikeEditor(entry.name) && isRunnable(full)) {
      found.push(full);
    }
  }
  return found.sort((a, b) => path.basename(b).localeCompare(path.basename(a), 'en', { numeric: true }));
}

function looksLikeEditor(name) {
  if (process.platform === 'win32') return /^godot.*\.exe$/i.test(name) && !/v3\./i.test(name);
  return (/^godot(4|-4)?$/i.test(name) || /^godot[_-]?v?4.*(x86_64|arm64|linux\.64)$/i.test(name)) && !/v3\./i.test(name);
}

function usualPlaces(env) {
  const home = homedir();
  if (process.platform === 'win32') {
    const local = env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    return [
      path.join(home, 'scoop', 'apps', 'godot', 'current'),
      path.join(home, 'scoop', 'shims'),
      path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(local, 'Microsoft', 'WinGet', 'Packages'),
      path.join(local, 'Programs'),
      env.ProgramFiles ?? 'C:\\Program Files',
      env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      'C:\\ProgramData\\chocolatey\\bin',
      'C:\\Program Files (x86)\\Steam\\steamapps\\common',
      path.join(home, 'Downloads'),
      path.join(home, 'Desktop'),
      'C:\\',
    ];
  }
  if (process.platform === 'darwin') {
    return ['/Applications', path.join(home, 'Applications'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, 'Downloads')];
  }
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, 'bin'),
    '/opt',
    path.join(home, 'Applications'),
    path.join(home, '.steam', 'steam', 'steamapps', 'common'),
    path.join(home, 'Downloads'),
  ];
}

/** Godot on Windows has a second exe that keeps its output in the terminal. */
function preferConsole(file) {
  if (process.platform !== 'win32' || /_console\.exe$/i.test(file)) return file;
  const twin = file.replace(/\.exe$/i, '_console.exe');
  return isFile(twin) ? twin : file;
}

/**
 * @param {string | undefined} asked value of --godot or of the config file
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} path of the binary
 */
export function findGodot(asked, env = process.env) {
  for (const [source, value] of [['--godot', asked], ['$GODOT', env.GODOT], ['$GODOT4', env.GODOT4]]) {
    if (!value) continue;
    const file = resolveAsked(value, env);
    if (file) return preferConsole(file);
    throw new UserError(`${source} points to ${value}, and there is no Godot there.`);
  }
  for (const name of ['godot4', 'godot', 'godot-4', 'Godot']) {
    const file = onPath(name, env);
    if (file) return preferConsole(file);
  }
  for (const dir of usualPlaces(env)) {
    const [file] = godotFilesIn(dir);
    if (file) return preferConsole(file);
  }
  throw new UserError(
    'Could not find Godot 4. Say where it is: uisheet --godot "' +
      (process.platform === 'win32' ? 'C:\\path\\to\\Godot_v4.5-stable_win64.exe' : '/path/to/godot') +
      '", or set the GODOT environment variable.',
  );
}

function resolveAsked(value, env) {
  if (value.endsWith('.app')) value = path.join(value, 'Contents', 'MacOS', 'Godot');
  if (isFile(value)) return path.resolve(value);
  if (existsSync(value) && statSync(value).isDirectory()) return godotFilesIn(value)[0];
  return /[\\/]/.test(value) ? undefined : onPath(value, env);
}

export function onPath(name, env = process.env) {
  const value = env.PATH ?? env.Path ?? '';
  const names = process.platform === 'win32' ? [`${name}.exe`, name] : [name];
  for (const dir of value.split(path.delimiter)) {
    if (!dir) continue;
    for (const n of names) {
      const full = path.join(dir, n);
      if (isRunnable(full) && (process.platform !== 'win32' || /\.exe$/i.test(full))) return full;
    }
  }
  return undefined;
}

/** @returns {{ text: string, major: number, minor: number }} */
export function godotVersion(file) {
  const run = spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  const text = (run.stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
  const match = /^(\d+)\.(\d+)/.exec(text);
  if (!match) throw new UserError(`${file} does not answer like Godot does (asked it for --version).`);
  const version = { text, major: Number(match[1]), minor: Number(match[2]) };
  if (version.major !== 4) throw new UserError(`uisheet needs Godot 4. ${file} is ${text}.`);
  return version;
}

/**
 * Godot draws nothing with --headless, so pictures need a display.
 * On Linux without one, a virtual one from xvfb does the job.
 * @returns {{ command: string, prefix: string[], godotArgs: string[], how: string }}
 */
export function displayFor(file, env = process.env, { xvfb = 'auto' } = {}) {
  const direct = { command: file, prefix: [], godotArgs: [], how: 'display' };
  if (process.platform !== 'linux') return direct;
  if (xvfb !== 'always' && (env.DISPLAY || env.WAYLAND_DISPLAY)) return direct;
  const run = onPath('xvfb-run', env);
  if (!run) {
    throw new UserError(
      'There is no display here, and Godot needs one to draw. Install a virtual one and run uisheet again:\n' +
        '  Debian, Ubuntu:  sudo apt-get install -y xvfb libgl1-mesa-dri\n' +
        '  Fedora:          sudo dnf install xorg-x11-server-Xvfb mesa-dri-drivers\n' +
        '  Arch:            sudo pacman -S xorg-server-xvfb mesa',
    );
  }
  return {
    command: run,
    prefix: ['-a', '-s', '-screen 0 1280x720x24', file],
    godotArgs: ['--display-driver', 'x11'],
    how: 'xvfb',
  };
}

/**
 * Runs a command, hands over stderr and stdout line by line.
 * When onLine returns 'stop', the command is ended. 'idle' is a line that does not
 * count as progress: a game stuck in a loop may print forever.
 * @returns {Promise<{ code: number | null, timedOut: boolean }>}
 */
export function run(command, args, { env, onLine = () => {}, idleMs = 0, signal } = {}) {
  return new Promise((resolve, reject) => {
    const posix = process.platform !== 'win32';
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: posix });
    let timedOut = false;
    let timer;
    const stop = () => {
      try {
        // xvfb-run starts children of its own, so stop the whole group.
        if (posix) process.kill(-child.pid, 'SIGTERM');
        else spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      } catch {
        child.kill();
      }
    };
    const poke = () => {
      clearTimeout(timer);
      const limit = typeof idleMs === 'function' ? idleMs() : idleMs;
      if (!limit) return;
      timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, limit);
    };
    poke();
    const onExit = () => stop();
    process.once('exit', onExit);
    signal?.addEventListener('abort', stop, { once: true });
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        const lines = (rest + chunk).split(/\r?\n/);
        rest = lines.pop();
        for (const line of lines) {
          const answer = onLine(line);
          if (answer === 'stop') stop();
          else if (answer !== 'idle') poke();
        }
      });
      stream.on('end', () => rest && onLine(rest));
    }
    child.on('error', (error) => {
      clearTimeout(timer);
      process.off('exit', onExit);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      process.off('exit', onExit);
      resolve({ code, timedOut });
    });
  });
}
