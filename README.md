# uisheet

**Every menu x every screen size x every language of your Godot game, on one page, with cut-off text marked.**

```
npx uisheet --open
```

> Not on npm yet. Until then, run it from GitHub: `npx github:Maliplt/uisheet --open`.

![Three menus in English, German and Turkish. Red boxes mark cut buttons, a missing letter, an untranslated text, a label that runs into a slider and a button off the screen.](assets/sheet.png)

Run it in a Godot 4 project. It finds your menus and your translations by itself, opens every menu in the real engine, takes the pictures and measures the text. Your project is only read.

```
  Night Harbour  3 menus x 5 sizes x 4 languages + pseudo = 75 pictures  108.4 s, Godot 4.5

  fonts
    missing glyph        title.fnt
                         no ı, needed by 1 text in 1 menu  tr · every size

  main_menu ui/main_menu.tscn
    cut text             "Neues Spiel beginnen"  Menu/NewGame
                         needs 260 px, has 180  de · every size
    untranslated         "Report a bug"  Menu/Report
                         no translation, so the player sees the en text  de, ja, tr · every size
    untranslated         "The fog comes in at ten."  Tagline
                         no translation, so the player sees the en text  ja · every size

  pause ui/pause.tscn
    cut text             "Der gesamte Fortschritt seit dem letzten Le…"  Center/Box/Rows/Warning
                         2 of 3 lines fit  de · every size

  settings ui/settings.tscn
    off screen           "Slot 1"  Bug
                         outside the screen here, visible at 2560x1080  every language · 720p, 1080p, steamdeck
    overlap              "Gesamtlautstärke"  Card/VolumeLabel
                         overlaps Volume by 50 x 19 px  de · every size

  1 place with no room for longer text (fine today, breaks in the test language, which is a third longer)
    settings         text leaves its box  Card/Badge/BadgeText

  1 text the same in every language: "Early build 0.3" (fine for names)

  Portrait phones are left out, because the project setting for handheld orientation says landscape. Add them with --sizes 720p,phone-portrait.

  7 things to fix in 3 menus
  file:///tmp/uisheet/Night-Harbour.html  2.2 MB
  1 scene left out as parts, see --list
```

That is the real output for the [demo game in this repo](test/fixtures/demo), which has these mistakes planted in it. The picture above shows a part of the same page. (The time is from a very busy machine without a graphics card. It took about 35 seconds of processor time.)

## Why

You test your menu in your language on your monitor. Then the German text arrives, and "New game" becomes "Neues Spiel b". Or your title font has no `ğ`, `ş` and `ı`, and Turkish players see boxes. Checking that by hand means menus x sizes x languages: 3 menus, 5 sizes and 4 languages are already 60 screens to look at, after every change.

## What it marks

| | |
|---|---|
| **cut text** | Label, Button, RichTextLabel or placeholder that needs more room than it has. It knows about autowrap, `clip_text`, ellipsis, fit content and scroll bars. |
| **text leaves its box** | A label that grew out of the panel it was placed in. |
| **off screen** | Text or a button partly outside the screen. One that is fully outside counts only when another size shows it, because panels that slide in are parked there on purpose. |
| **overlap** | Two buttons on the same spot, or text that runs into other text, a slider or a field. A dialog over a menu is fine, and so is a small delete button on a big save slot. |
| **missing glyph** | Letters that neither the font nor its fallbacks have. |
| **untranslated** | The text has a key, and this language has no entry for it. |

The page also lists texts that are the same in every language, like a "Loading" that never went through a translation.

**pseudo** is a made-up language that is your own text with accents, about 35% longer. It shows where the next translation will not fit, before you have it. It is counted apart from the real languages. If one of your fonts has no accents, that menu gets longer text only.

## Your project stays as it is

Godot writes import files next to what it opens, and a game may write anywhere. So uisheet copies the project to a temporary folder, runs Godot there with an empty `user://` folder, and deletes the copy afterwards. No files, no `.godot` cache and no save games of yours change. There is a test for that. The page goes to your temp folder, unless you say `--out`.

## Options

| Option | |
|---|---|
| `-s, --scenes "ui/**/*.tscn"` | Default: scenes with a Control or CanvasLayer root. Small parts that other scenes use are left out. `--list` shows the choice. |
| `--exclude <globs>` | |
| `--sizes 720p,tv=3840x2160` | Default: 1280x720, 1920x1080, 2560x1080, Steam Deck, phone. A phone held upright is added when your project's orientation setting allows it. |
| `-l, --locales de,tr` | Default: every translation in the project, and `pseudo`. |
| `--no-pseudo`, `--no-accents` | |
| `--wait 1000` | Milliseconds of game time before the picture, for menus that fade in. |
| `-o, --out sheet.html`, `--open` | |
| `--json`, `--json=file` | |
| `--fail-on cut,glyph` | Exit code 1 on these. `any` is all of them plus scenes that crash. |
| `--godot <path>` | Default: `$GODOT`, then `PATH`, then the usual folders on Windows, macOS and Linux. |
| `--renderer project` | Use your project's renderer instead of `gl_compatibility`. |

The stretch settings of your project (mode, aspect, scale) are applied to every size, the way Godot's own window does it.

## Hidden pages and menus that need the game

Many menus keep their pages in one scene, or need a player to exist. Put a `uisheet.config.json` next to `project.godot`:

```json
{
  "sizes": ["720p", "steamdeck", "tv=3840x2160"],
  "scenes": [
    "ui/main_menu.tscn",
    { "scene": "ui/main_menu.tscn", "name": "options page", "press": "Menu/Options" },
    { "scene": "ui/shop.tscn", "show": "SoldOut", "set": { "Tabs:current_tab": 2 } },
    { "scene": "ui/hud.tscn", "setup": "tools/fake_player.gd" }
  ],
  "ignore": [{ "scene": "ui/hud.tscn", "node": "Score", "kind": "cut" }],
  "failOn": ["cut", "offscreen", "glyph"]
}
```

`press` emits `pressed` on a button. `show`, `hide` and `set` change nodes. For anything else there is a setup script. Both functions are optional and may use `await`:

```gdscript
extends RefCounted

func before_ready(root: Node, ctx: Dictionary) -> void:
	pass # the scene exists, but is not in the tree yet

func setup(root: Node, ctx: Dictionary) -> void:
	root.show_items(["Lantern", "Rope"]) # ctx has locale, size, scene and name
```

Other keys: `locales`, `exclude`, `wait`, `timeout`, `godot`, `renderer`, `out`, and `pseudo` (`false`, or `{ "expand": 0.5, "accents": false }`).

## In CI

Godot draws nothing with `--headless`. On Linux without a display uisheet starts `xvfb-run` by itself, so a CI machine needs that and Mesa:

```yaml
- run: sudo apt-get update && sudo apt-get install -y xvfb libgl1-mesa-dri
- run: npx uisheet --godot ./godot --out sheet.html --fail-on cut,offscreen,glyph
- uses: actions/upload-artifact@v4
  if: always()
  with: { name: ui-sheet, path: sheet.html }
```

Exit codes: 0 fine, 1 `--fail-on` matched, 2 wrong usage or Godot did not run.

## Tried on real projects

- [Lorien](https://github.com/mbrlabs/Lorien), 13 languages: found four settings that eight or more translations do not have yet.
- [Pixelorama](https://github.com/Orama-Interactive/Pixelorama): at 1280x720 the palette list cuts "DawnBringer 32", and in the timeline a folder button sits partly on top of its neighbour.
- [Godot Game Template](https://github.com/Maaack/Godot-Game-Template): its Chinese texts rely on the player's system having a font for them.
- Its limits showed on [Godot Open RPG](https://github.com/gdquest-demos/godot-open-rpg): the combat screens are empty without a fight, so there was nothing to check. That is what `setup` is for.

## Limits

- It checks what is visible after `--wait`. Hover states, tooltips, open popup menus and dialogs that are Windows are not measured. Dialogs do show up in the picture.
- A menu runs inside a SubViewport. `get_viewport_rect()` gives the right size there, but a script that asks `DisplayServer` or `get_window()` for the size gets the wrong one, and one that expects a certain parent prints an error. The report says so.
- Item lists, trees and tab titles are drawn, but not measured.
- C# projects need the .NET Godot and built assemblies. Not tested.
- Big projects take a moment to copy and, the first time, to import. Open them once in the editor before, so that the `.godot` folder is there.
- Tested with Godot 4.2, 4.4, 4.5, 4.7 and 4.8 on Linux. The Windows Godot 4.5 was run under Wine, not on real Windows. macOS is not tested at all. Godot 3 does not work.

## How is this different from

- [GDSnap](https://github.com/Nokorpo/GDSnap) and [godot-vrt](https://github.com/KantaiMishima/godot-vrt) take screenshots that you compare with earlier ones. They tell you that something changed. uisheet needs no earlier picture and tells you what does not fit. If you want to guard a finished look, use them.
- [LocaQA](https://github.com/fanisisfanis/locaq) reads the project files without running the game. It finds missing translations and missing glyphs too, and things that uisheet doesn't, like wrong placeholders. It can't see whether a text fits its button.
- [godot-mobile-ui-doctor](https://pypi.org/project/godot-mobile-ui-doctor/) checks touch target and overflow rules on layout data that you export yourself, and does not need Godot.
- Godot's own editor can preview a translation and has pseudolocalization built in (uisheet uses that). It shows one menu, one size and one language at a time, and you do the looking.

## License

MIT
