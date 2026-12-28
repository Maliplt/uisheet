export interface Size {
  name: string;
  width: number;
  height: number;
}

export type Kind = 'cut' | 'spill' | 'offscreen' | 'overlap' | 'glyph' | 'untranslated';

export interface SheetOptions {
  /** Folder of the Godot project, or one inside it. Default: the current folder. */
  project?: string;
  godot?: string;
  /** Globs relative to the project. Default: the scenes in the config, or all menus found. */
  scenes?: string[];
  exclude?: string[];
  /** "1280x720", "tv=3840x2160" or a preset name. */
  sizes?: (string | Size)[];
  locales?: string[];
  /** Add the test language with longer text. Default true. */
  pseudo?: boolean;
  accents?: boolean;
  /** Milliseconds of game time before the picture. */
  wait?: number;
  /** Seconds without a sign of life before a scene counts as hung. */
  timeout?: number;
  /** Path of a config file. Default: uisheet.config.json in the project. */
  config?: string;
  renderer?: 'gl_compatibility' | 'mobile' | 'forward_plus' | 'project';
  maxImage?: number;
  /** 1 to 100 */
  quality?: number;
  onProgress?: (event: { step: 'copy' | 'copied' | 'import' | 'draw'; done?: number; total?: number }) => void;
}

export interface Problem {
  kind: Kind;
  node: string;
  type: string;
  text: string;
  why: string;
  /** x, y, width, height in pixels of the screen. */
  rect: [number, number, number, number];
}

export interface Shot {
  shot: number;
  /** Index into `scenes`. */
  scene: number;
  /** Index into `sizes`. */
  size: number;
  locale: string;
  /** WebP */
  image?: Uint8Array;
  error?: string;
  problems: Problem[];
}

export interface Sheet {
  project: string;
  godot: string;
  sizes: Size[];
  locales: string[];
  scenes: { name: string; file: string }[];
  shots: Shot[];
  notes: { scene?: string; level: 'error' | 'warn' | 'info'; text: string }[];
  seconds: number;
}

/** Draws every menu in every size and language. */
export function makeSheet(options?: SheetOptions): Promise<Sheet>;
/** The page, as one HTML file. */
export function renderHtml(sheet: Sheet): string;
/** What `--json` prints. */
export function toJson(sheet: Sheet): Record<string, unknown>;
/** A mistake the user can fix. Its message is meant to be shown. */
export class UserError extends Error {}
