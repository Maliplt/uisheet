import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHtml } from '../src/report/html.js';
import { renderTerminal, colours } from '../src/report/terminal.js';

const nasty = '</script><img src=x onerror=alert(1)> /*JS*/ /*IMAGES*/ $& <!--TITLE-->';
const sheet = {
  project: '\u001b]0;owned\u0007Game', godot: '4.5', sizes: [{ name: '720p', width: 1280, height: 720 }], locales: ['en'], scenes: [{ name: 'menu', file: 'menu.tscn' }],
  notes: [{ level: 'warn', text: 'a\u001b[2Jb' }], hardcoded: [], ignored: 0, seconds: 1,
  groups: [{ scene: 0, kind: 'cut', node: 'L\u001b[1A', text: nasty, why: 'w', pseudoOnly: false, locales: ['en'], sizes: [0], shots: [0] }],
  shots: [{ shot: 0, scene: 0, locale: 'en', size: 0, file: '0.webp', image: Buffer.from('x'), problems: [{ kind: 'cut', node: 'L', text: nasty, why: 'w', rect: [0, 0, 1, 1] }] }],
};

test('texts of the game stay data in the page, whatever they look like', () => {
  const html = renderHtml(sheet);
  const blocks = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(blocks.length, 3);
  assert.equal(JSON.parse(blocks[0]).groups[0].text, nasty);
  assert.deepEqual(JSON.parse(blocks[1]), [Buffer.from('x').toString('base64')]);
  assert.match(blocks[2], /^'use strict'/);
  assert.doesNotMatch(html, /<img src=x/);
});

test('control characters of the game do not reach the terminal', () => {
  assert.doesNotMatch(renderTerminal(sheet, colours({ isTTY: false }, {})), /[\u0000-\u0009\u000b-\u001f]/);
});
