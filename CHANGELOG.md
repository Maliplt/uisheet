# Changelog

## 0.1.0

First release.

- Draws every menu scene of a Godot 4 project in every screen size and language, on a temporary copy of the project.
- Marks cut text, text that leaves its box, controls off the screen, overlaps, letters the font does not have and missing translations.
- A test language with longer text and accents shows where the next translation will not fit.
- One HTML page with everything in it, `--json`, and `--fail-on` for CI.
- `uisheet.config.json`: sizes, languages, hidden pages (`show`, `press`, `set`), setup scripts and `ignore` rules.
