# Contributing

The most useful report is a small `.tscn` that gets a wrong red box, or that should get one and doesn't.

- `npm test` runs everything. There are no dependencies to install. The tests in `test/godot.test.js` need a Godot 4: set `GODOT` to it. On Linux without a display they also need `xvfb-run`. Without Godot they are skipped.
- `src/godot/runner.gd` runs inside Godot: it draws, measures and writes one line of JSON per picture. The rest is Node.
- `runner.gd` has to work from Godot 4.2 on. Newer methods go through `call()` or `get()`.
- `test/fixtures/demo` is a small game with known mistakes. The test expects exactly those, so a new rule needs both a mistake that it finds and a control that it leaves alone.
- A wrong red box costs more trust than a missed one. If a rule can't tell, it should stay quiet.
- `scripts/sheet-image.mjs` makes the picture in the README out of a real page.
