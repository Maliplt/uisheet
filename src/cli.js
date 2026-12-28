import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, statSync, lstatSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { UserError } from './errors.js';
import { parseArgs, parseFailOn, readConfig } from './options.js';
import { findProject } from './project.js';
import { makeSheet } from './sheet.js';
import { renderHtml } from './report/html.js';
import { toJson } from './report/json.js';
import { renderTerminal, colours, plural, printable } from './report/terminal.js';

const HELP = `uisheet: every menu x every screen size x every language of your Godot game,
on one page, with cut-off text marked.

Usage
  uisheet [project]            draw all menus, print what is wrong, write the page

  The project is only read. Godot runs on a temporary copy, with an empty
  user:// folder, so your files, caches and save games stay as they are.

What to draw
  -s, --scenes <globs>         default: scenes with a Control or CanvasLayer root
      --exclude <globs>
      --sizes <list>           720p, 1080p, ultrawide, steamdeck, phone,
                               phone-portrait, 1600x900, tv=3840x2160
  -l, --locales <list>         default: all translations of the project
      --no-pseudo              leave out the test language (longer text, accents)
      --no-accents             test language with longer text only
      --wait <ms>              game time before the picture, for intros (1000)
      --list                   show what would be drawn, draw nothing

Output
  -o, --out <file.html>        where to write the page (default: temp folder)
      --open                   open the page in the browser
      --json[=file]            the findings as JSON
      --max-image <px>         longest side of a picture in the page (1600)
      --quality <1-100>        picture quality (85)

For CI
      --fail-on <list>         exit code 1 on: any, or cut, spill, offscreen,
                               overlap, glyph, untranslated, error (scene crashed).
                               Add "pseudo" to count the test language too.

Godot
      --godot <path>           default: $GODOT, then PATH, then the usual folders
      --renderer <method>      gl_compatibility (default), mobile, forward_plus,
                               or project
      --timeout <seconds>      give up on a scene that hangs (60)
      --config <file>          default: uisheet.config.json in the project
      --keep, --verbose        keep the temporary copy, show what Godot prints

Examples
  uisheet --open
  uisheet --scenes "ui/**/*.tscn" --locales de,tr --sizes 720p,steamdeck
  uisheet --out sheet.html --fail-on cut,offscreen,glyph

Exit codes: 0 fine, 1 --fail-on matched, 2 wrong usage or Godot did not run.
`;

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  const c = colours(stdout, env);
  const e = colours(stderr, env);
  try {
    const args = parseArgs(argv);
    if (args.help) return stdout.write(HELP), 0;
    if (args.version) {
      stdout.write(`${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}\n`);
      return 0;
    }
    return await draw(args, { stdout, stderr, c, e, env });
  } catch (error) {
    if (error instanceof UserError) stderr.write(`${e.red('uisheet:')} ${printable(error.message)}\n`);
    else stderr.write(`${e.red('uisheet:')} unexpected error. Please report it.\n${error?.stack ?? error}\n`);
    return 2;
  }
}

async function draw(args, { stdout, stderr, c, e }) {
  const root = findProject(args._[0] ?? '.');
  const config = readConfig(root, args.config);
  const failOn = parseFailOn(args.failOn ?? config.failOn);
  checkTarget(args.out ?? config.out, '--out', /\.html?$/i);
  if (typeof args.json === 'string') checkTarget(args.json, '--json', /\.json$/i);
  const tty = stderr.isTTY;
  let warned = false;
  const say = (text) => tty && stderr.write(`\r\u001b[K${text}`);
  const options = {
    project: root,
    configData: config,
    scenes: args.scenes,
    exclude: args.exclude,
    sizes: args.sizes,
    locales: args.locales,
    godot: args.godot,
    wait: args.wait,
    timeout: args.timeout,
    maxImage: args.maxImage,
    quality: args.quality,
    renderer: args.renderer,
    keep: args.keep,
    verbose: args.verbose,
    dryRun: args.list,
    pseudo: args.noPseudo ? false : undefined,
    accents: args.noAccents ? false : undefined,
    onLog: (line) => stderr.write(`${e.dim(printable(line))}\n`),
    onProgress: (p) => {
      if (p.step === 'copy') say('  copying the project…');
      if (p.step === 'import') say('  Godot is importing the copy…');
      if (p.step === 'draw' && p.total > 600 && !warned) {
        warned = true;
        say('');
        stderr.write(`  That makes ${p.total} pictures, which takes a while. --sizes, --locales and --scenes draw fewer.\n`);
      }
      if (p.step === 'draw') say(`  drawing ${p.done + 1}${p.total ? ` of ${p.total}` : ''}`);
    },
  };
  const sheet = await makeSheet(options).finally(() => say(''));

  if (args.list) {
    if (args.json) return stdout.write(`${JSON.stringify({ scenes: sheet.scenes.map((s) => s.file), parts: sheet.parts, sizes: sheet.sizes }, null, 2)}\n`), 0;
    stdout.write(`\n  ${plural(sheet.scenes.length, 'menu')}\n${sheet.scenes.map((s) => `    ${printable(s.file)}${s.name !== path.posix.basename(s.file, '.tscn') ? c.dim(`  ${printable(s.name)}`) : ''}`).join('\n')}\n`);
    if (sheet.parts.length) stdout.write(`\n  ${c.dim(`left out, because they are parts of other scenes or a single control (--scenes adds them)`)}\n${sheet.parts.map((s) => `    ${c.dim(printable(s))}`).join('\n')}\n`);
    stdout.write(`\n  ${plural(sheet.sizes.length, 'size')}\n${sheet.sizes.map((s) => `    ${s.width}x${s.height}  ${c.dim(s.name)}`).join('\n')}\n\n`);
    return 0;
  }

  const out = path.resolve(args.out ?? config.out ?? path.join(ownTempFolder(), `${sheet.project.replace(/[^\p{L}\p{N}._-]+/gu, '-')}.html`));
  const html = renderHtml(sheet);
  save(out, html);
  const jsonOnStdout = args.json === true;
  if (args.json) {
    const text = `${JSON.stringify(toJson(sheet), null, 2)}\n`;
    if (jsonOnStdout) stdout.write(text);
    else save(path.resolve(args.json), text);
  }
  const target = jsonOnStdout ? stderr : stdout;
  target.write(`${renderTerminal(sheet, jsonOnStdout ? e : c)}\n`);
  target.write(`  ${(jsonOnStdout ? e : c).bold(pathToFileURL(out).href)}  ${c.dim(`${(html.length / 1e6).toFixed(1)} MB`)}\n`);
  if (sheet.kept) target.write(`  kept: ${sheet.kept.replaceAll('\\', '/')}\n`);
  if (sheet.parts.length) target.write(`  ${c.dim(`${plural(sheet.parts.length, 'scene')} left out as parts, see --list`)}\n`);
  target.write('\n');
  if (args.open) openFile(out);

  const hit = sheet.shots.some((s) => (failOn.error && s.error) || ((s.locale !== 'pseudo' || failOn.pseudo) && s.problems.some((p) => failOn.kinds.has(p.kind))));
  return hit ? 1 : 0;
}

/** Before minutes of drawing: can the result go there? Never over a file that is something else. */
function checkTarget(file, option, wanted) {
  if (!file || !existsSync(file)) return;
  if (statSync(file).isDirectory()) throw new UserError(`${option} needs a file name, and ${file} is a folder.`);
  if (!wanted.test(file)) throw new UserError(`${option}: ${file} exists and does not look like an earlier result, so it stays. Choose another name.`);
}

function save(file, text) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  } catch (error) {
    throw new UserError(`Can't write ${file}: ${error.message}`);
  }
}

/** The temp folder is shared on Linux: don't write into a folder that somebody else has put there. */
function ownTempFolder() {
  const dir = path.join(tmpdir(), 'uisheet');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const info = lstatSync(dir);
    if (info.isDirectory() && (!process.getuid || info.uid === process.getuid())) return dir;
  } catch {
    // a file or a broken link of that name
  }
  return mkdtempSync(path.join(tmpdir(), 'uisheet-page-'));
}

function openFile(file) {
  const [command, args] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', file]] : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}
