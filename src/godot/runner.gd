# Runs inside a temporary copy of the project. Never part of your game.
# Reads plan.json, renders every shot into a SubViewport, writes shots.jsonl.
extends Node

const DIR := "res://__uisheet/"
const EPS := 1.5
const ACCENTED := "áéíóúñçåøß"

var plan: Dictionary = {}
var out: FileAccess
var vp: SubViewport
var stub: Node
var tasks: Array = []
var known: Dictionary = {} # locale -> Array[Translation]
var accents_ok: Dictionary = {} # scene index -> bool


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_main.call_deferred()


func _main() -> void:
	plan = JSON.parse_string(FileAccess.get_file_as_string(DIR + "plan.json"))
	out = FileAccess.open(plan.out + "/shots.jsonl", FileAccess.READ_WRITE)
	if out == null:
		out = FileAccess.open(plan.out + "/shots.jsonl", FileAccess.WRITE)
	out.seek_end()

	var tree := get_tree()
	_stand_in()
	tree.auto_accept_quit = false

	_read_translations()
	var locales: Array = plan.locales
	if locales.is_empty():
		for l in known:
			locales.append(l)
		if locales.is_empty():
			locales.append(TranslationServer.get_locale())
		locales.sort_custom(func(a, b): return str(a) < str(b))
		var source := _source_locale()
		if locales.has(source): # the language the menus were drawn in comes first
			locales.erase(source)
			locales.push_front(source)
		if plan.pseudo.enabled:
			locales.append("pseudo")
	_emit({"type": "start", "locales": locales, "translated": known.keys(), "godot": Engine.get_version_info().string,
		"source": _source_locale()})

	var index := 0
	for s in plan.scenes.size():
		for l in locales.size():
			for z in plan.sizes.size():
				if index >= int(plan.skip) and not plan.bad.has(s as float):
					await _shot(index, s, plan.scenes[s], locales[l], z, plan.sizes[z])
				index += 1
	for task in tasks:
		WorkerThreadPool.wait_for_task_completion(task)
	_emit({"type": "end"})
	out.close()
	get_tree().quit()


# A menu may call change_scene_to_file(). That frees the current scene, so
# give it a stand-in and keep this node out of reach.
func _stand_in() -> void:
	stub = Node.new()
	stub.name = "UisheetStub"
	get_tree().root.add_child(stub)
	get_tree().current_scene = stub


func _emit(d: Dictionary) -> void:
	out.store_line(JSON.stringify(d))
	out.flush()


func _source_locale() -> String:
	return str(ProjectSettings.get_setting("internationalization/locale/fallback", "en"))


func _read_translations() -> void:
	for path in ProjectSettings.get_setting("internationalization/locale/translations", PackedStringArray()):
		if not ResourceLoader.exists(path):
			continue
		var t = load(path)
		if t is Translation:
			if not known.has(t.locale):
				known[t.locale] = []
			known[t.locale].append(t)
	# Some games add translations in an autoload instead.
	for l in TranslationServer.get_loaded_locales():
		if not known.has(l) and TranslationServer.get_translation_object(l) != null:
			known[l] = [TranslationServer.get_translation_object(l)]


# --- one picture ---------------------------------------------------------

func _set_locale(locale: String) -> void:
	var pseudo := locale == "pseudo"
	var want := _source_locale() if pseudo else locale
	if TranslationServer.pseudolocalization_enabled != pseudo:
		TranslationServer.pseudolocalization_enabled = pseudo
	if TranslationServer.get_locale() != TranslationServer.standardize_locale(want):
		TranslationServer.set_locale(want)


func _set_accents(on: bool) -> void:
	var key := "internationalization/pseudolocalization/replace_with_accents"
	if ProjectSettings.get_setting(key, true) != on:
		ProjectSettings.set_setting(key, on)
		TranslationServer.reload_pseudolocalization()


func _shot(index: int, scene_index: int, scene: Dictionary, locale: String, size_index: int, size: Dictionary, retry := false) -> void:
	var note: Array = []
	_emit({"type": "begin", "shot": index, "scene": scene_index, "locale": locale, "size": size_index})
	printerr("@@uisheet ", index)

	var tree := get_tree()
	if locale == "pseudo":
		_set_accents(plan.pseudo.accents and accents_ok.get(scene_index, true))
	_set_locale(locale)

	var layout := _stretch(Vector2(size.width, size.height))
	# Up to 4.4 letters are drawn for the scale of the main window. That one is tiny.
	tree.root.content_scale_mode = Window.CONTENT_SCALE_MODE_DISABLED
	var text_server := TextServerManager.get_primary_interface()
	if text_server.has_method("font_set_global_oversampling"):
		text_server.call("font_set_global_oversampling", float(layout.render.x) / layout.canvas.x)
	vp = SubViewport.new()
	vp.name = "UisheetScreen"
	vp.disable_3d = false
	vp.gui_embed_subwindows = true
	vp.size = layout.render
	vp.size_2d_override = layout.canvas
	vp.size_2d_override_stretch = true
	vp.render_target_update_mode = SubViewport.UPDATE_DISABLED
	vp.canvas_item_default_texture_filter = ProjectSettings.get_setting("rendering/textures/canvas_textures/default_texture_filter", 1)
	vp.snap_2d_transforms_to_pixel = ProjectSettings.get_setting("rendering/2d/snap/snap_2d_transforms_to_pixel", false)
	vp.snap_2d_vertices_to_pixel = ProjectSettings.get_setting("rendering/2d/snap/snap_2d_vertices_to_pixel", false)
	tree.root.add_child(vp)

	var packed = load(scene.path)
	if not (packed is PackedScene) or not packed.can_instantiate():
		_emit({"type": "shot", "shot": index, "error": "Godot could not load this scene."})
		vp.free()
		return
	var root: Node = packed.instantiate()
	var before := {}
	for c in tree.root.get_children():
		before[c] = true

	var hook: Object = null
	if scene.get("setup", "") != "":
		var script = load(scene.setup)
		if script is GDScript and script.can_instantiate():
			hook = script.new()
		else:
			note.append("The setup script %s could not be loaded." % scene.setup)
	var ctx := {"locale": locale, "size": Vector2i(size.width, size.height), "scene": scene.path, "name": scene.name}
	if hook != null and hook.has_method("before_ready"):
		await hook.before_ready(root, ctx)

	if locale == "pseudo":
		_spare_tags(root)
	vp.add_child(root)
	_set_locale(locale) # a menu may load the player's saved language in _ready
	if hook != null and hook.has_method("setup"):
		await hook.setup(root, ctx)
	if is_instance_valid(root):
		_apply(root, scene, note)

	await _settle(int(scene.get("wait", plan.wait)))
	_set_locale(locale)
	if not is_instance_valid(root) or not root.is_inside_tree():
		note.append("The scene removed itself, so the picture is empty.")

	# Fonts without accented letters would turn the test language into boxes.
	if locale == "pseudo" and plan.pseudo.accents and not retry and not accents_ok.has(scene_index):
		accents_ok[scene_index] = _fonts_have(vp, ACCENTED)
		if not accents_ok[scene_index]:
			_cleanup(before, hook)
			await tree.process_frame
			await _shot(index, scene_index, scene, locale, size_index, size, true)
			return

	vp.render_target_update_mode = SubViewport.UPDATE_ONCE
	await tree.process_frame
	await RenderingServer.frame_post_draw
	var img: Image = null
	if vp.get_texture() != null:
		img = vp.get_texture().get_image()
	var file := ""
	if img != null and not img.is_empty():
		file = "%d.webp" % index
		# Packing a picture takes longer than drawing it, so other threads do that.
		if tasks.size() >= 8:
			WorkerThreadPool.wait_for_task_completion(tasks.pop_front())
		tasks.append(WorkerThreadPool.add_task(_save.bind(img, layout, Vector2i(size.width, size.height), plan.out + "/" + file)))

	if not is_instance_valid(stub) or tree.current_scene != stub:
		note.append("The scene switched to another scene by itself.")
		if tree.current_scene != null:
			tree.current_scene.queue_free()
		_stand_in()

	# canvas units -> picture units
	var scale: Vector2 = Vector2(layout.screen) / Vector2(layout.canvas)
	var offset: Vector2 = (Vector2(size.width, size.height) - Vector2(layout.screen)) / 2.0
	var found := _inspect(vp, locale, Rect2(Vector2.ZERO, Vector2(layout.canvas)))
	for p in found.problems + found.outside:
		p.rect = _pack(Rect2(p.rect.position * scale + offset, p.rect.size * scale))
	_emit({"type": "shot", "shot": index, "file": file, "problems": found.problems, "outside": found.outside,
		"texts": found.texts, "seen": found.seen, "notes": note})
	_cleanup(before, hook)
	await tree.process_frame


# The test language would break [b] and [url] tags, so those texts stay as they are.
func _spare_tags(n: Node) -> void:
	if n is RichTextLabel and n.bbcode_enabled:
		TranslationServer.pseudolocalization_enabled = false
		var text: String = n.tr(n.text)
		if "auto_translate_mode" in n:
			n.set("auto_translate_mode", 2)
		else:
			n.set("auto_translate", false)
		n.text = text
		TranslationServer.pseudolocalization_enabled = true
	for c in n.get_children():
		_spare_tags(c)


func _save(img: Image, layout: Dictionary, size: Vector2i, path: String) -> void:
	img.convert(Image.FORMAT_RGB8)
	if layout.screen != size or layout.render != layout.screen:
		var full := Image.create(size.x, size.y, false, Image.FORMAT_RGB8)
		if layout.render != layout.screen:
			img.resize(layout.screen.x, layout.screen.y, Image.INTERPOLATE_NEAREST)
		full.blit_rect(img, Rect2i(Vector2i.ZERO, layout.screen), (size - layout.screen) / 2)
		img = full
	var longest: int = max(img.get_width(), img.get_height())
	if longest > int(plan.maxImage):
		var k: float = float(plan.maxImage) / longest
		img.resize(int(img.get_width() * k), int(img.get_height() * k), Image.INTERPOLATE_LANCZOS)
	img.save_webp(path, true, plan.quality)


func _cleanup(before: Dictionary, hook: Object) -> void:
	var tree := get_tree()
	vp.queue_free()
	for c in tree.root.get_children():
		if not before.has(c) and c != vp and c != self and c != stub:
			c.queue_free()
	if hook != null and not (hook is RefCounted):
		hook.free()
	tree.paused = false
	Engine.time_scale = 1.0
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE


func _settle(ms: int) -> void:
	# The game runs at a fixed 30 steps per second, however slow the machine is.
	for i in max(3, int(ceil(ms / 1000.0 * 30.0))):
		await get_tree().process_frame


func _apply(root: Node, scene: Dictionary, note: Array) -> void:
	for pair in [["show", true], ["hide", false]]:
		for path in scene.get(pair[0], []):
			var n := _node(root, path, note)
			if n != null and "visible" in n:
				n.visible = pair[1]
	var values: Dictionary = scene.get("set", {})
	for key in values:
		var cut: int = key.rfind(":")
		var n := _node(root, key.substr(0, cut), note) if cut > 0 else null
		if n != null:
			n.set(key.substr(cut + 1), values[key])
	for path in scene.get("press", []):
		var n := _node(root, path, note)
		if n is BaseButton:
			n.pressed.emit()


func _node(root: Node, path: String, note: Array) -> Node:
	var n := root.get_node_or_null(path)
	if n == null:
		note.append("No node at \"%s\"." % path)
	return n


func _max(a: Vector2, b: Vector2) -> Vector2: # Vector2.max() is new in 4.3
	return Vector2(max(a.x, b.x), max(a.y, b.y))


# The same arithmetic as Window._update_viewport_size() in the engine.
func _stretch(screen: Vector2) -> Dictionary:
	var base := Vector2(ProjectSettings.get_setting("display/window/size/viewport_width", 1152),
		ProjectSettings.get_setting("display/window/size/viewport_height", 648))
	var mode := str(ProjectSettings.get_setting("display/window/stretch/mode", "disabled"))
	var aspect := str(ProjectSettings.get_setting("display/window/stretch/aspect", "keep"))
	var factor: float = max(0.01, float(ProjectSettings.get_setting("display/window/stretch/scale", 1.0)))
	var integer := str(ProjectSettings.get_setting("display/window/stretch/scale_mode", "fractional")) == "integer"
	if mode == "disabled" or base.x <= 0 or base.y <= 0:
		return {"render": Vector2i(screen), "canvas": Vector2i((screen / factor).round()), "screen": Vector2i(screen)}
	var canvas := base
	var shown := screen
	var want := base.x / base.y
	var have := screen.x / screen.y
	if aspect != "ignore" and not is_equal_approx(want, have):
		if have < want:
			if aspect == "keep_width" or aspect == "expand":
				canvas.y = base.x / have
			else:
				shown.y = screen.x / want
		else:
			if aspect == "keep_height" or aspect == "expand":
				canvas.x = base.y * have
			else:
				shown.x = screen.y * want
	if integer and aspect != "ignore":
		var k: float = max(1.0, floor(min(screen.x / base.x, screen.y / base.y)))
		if aspect == "expand":
			canvas = _max((screen / k).floor(), base) if screen.x / k >= base.x and screen.y / k >= base.y else canvas
			shown = screen
		else:
			shown = -_max(-canvas * k, -screen)
	canvas = (canvas / factor).round()
	shown = shown.floor()
	var render := canvas * factor if mode == "viewport" else shown
	return {"render": Vector2i(render.round()), "canvas": Vector2i(canvas), "screen": Vector2i(shown)}


# --- looking for problems --------------------------------------------------

func _inspect(top: Node, locale: String, screen: Rect2) -> Dictionary:
	var items: Array = []
	_collect(top, top, Rect2(-1e6, -1e6, 2e6, 2e6), false, 0, false, items)
	var res := {"problems": [], "outside": [], "texts": [], "seen": {"texts": 0, "controls": 0}}
	for it in items:
		it.text_rect = it.rect
		if it.text != "":
			res.seen.texts += 1
			_check_text(it, locale, res)
			if locale != "pseudo":
				res.texts.append([it.path, it.text, it.shown])
		if it.interactive:
			res.seen.controls += 1
	for it in items:
		_check_grown(it, items, screen, res)
		_check_screen(it, screen, res)
	_check_overlaps(items, screen, res)
	return res


func _collect(n: Node, top: Node, clip: Rect2, scrolled: bool, layer: int, disabled: bool, items: Array) -> void:
	if n is Window and n != top:
		if not n.visible:
			return
		return # native-looking dialogs lay themselves out
	if n is CanvasLayer:
		if not n.visible:
			return
		layer = n.layer
		clip = Rect2(-1e6, -1e6, 2e6, 2e6)
		scrolled = false
	elif n is CanvasItem:
		if not n.visible or n.modulate.a < 0.05 or n.self_modulate.a < 0.0:
			return
		if n.top_level:
			clip = Rect2(-1e6, -1e6, 2e6, 2e6)
			scrolled = false
	elif n is SubViewport and n != top:
		return
	if n is Control:
		var rect := _screen_rect(n, Rect2(Vector2.ZERO, n.size))
		var it := {
			"node": n, "path": _path(top.get_child(0), n), "rect": rect, "clip": clip, "scrolled": scrolled,
			"layer": layer, "order": items.size(), "text": "", "shown": "",
			"interactive": _is_interactive(n), "grown": Vector2.ZERO, "flagged": false,
		}
		if n.self_modulate.a >= 0.05 and n.size.x > 0 and n.size.y > 0:
			_read_text(n, it)
		items.append(it)
		if n is ScrollContainer or n is GraphEdit:
			scrolled = true
			clip = clip.intersection(rect)
		elif n.clip_contents:
			clip = clip.intersection(rect)
	for c in n.get_children():
		_collect(c, top, clip, scrolled, layer, disabled, items)


# Nodes made by scripts have names like @HBoxContainer@27, new in every run.
func _path(root: Node, n: Node) -> String:
	var names: PackedStringArray = []
	while n != root and n != null:
		var text := str(n.name)
		names.append("%s#%d" % [n.get_class(), n.get_index()] if text.begins_with("@") else text)
		n = n.get_parent()
	names.reverse()
	return "." if names.is_empty() else "/".join(names)


func _screen_rect(c: Control, local: Rect2) -> Rect2:
	return c.get_global_transform_with_canvas() * local


func _is_interactive(n: Control) -> bool:
	if n.mouse_filter == Control.MOUSE_FILTER_IGNORE or n.size.x < 2 or n.size.y < 2:
		return false
	if n is ScrollBar:
		return false
	return n is BaseButton or n is LineEdit or n is TextEdit or n is Slider or n is SpinBox or n is ItemList or n is TabBar


func _read_text(n: Control, it: Dictionary) -> void:
	if n is Label or n is Button or n is LinkButton:
		it.text = n.text
	elif n is RichTextLabel:
		it.text = n.get_parsed_text()
		it.shown = it.text
		return
	elif n is LineEdit and n.text == "":
		it.text = n.placeholder_text
	else:
		return
	it.shown = _tr(n, it.text)
	if it.text.strip_edges() == "":
		it.text = ""


func _tr(n: Node, text: String) -> String:
	if n is OptionButton:
		return text
	if "auto_translate_mode" in n:
		return n.call("atr", text)
	return n.tr(text) if n.get("auto_translate") else text # Godot 4.2


func _short(s: String) -> String:
	s = s.replace("\n", " ").strip_edges()
	return s if s.length() <= 60 else s.substr(0, 57) + "..."


func _add(res: Dictionary, it: Dictionary, kind: String, why: String, rect: Rect2, extra := {}) -> void:
	it.flagged = true
	var p := {"kind": kind, "node": it.path, "type": it.node.get_class(), "text": _short(it.shown), "why": why, "rect": rect}
	p.merge(extra)
	res.problems.append(p)


func _box(n: Control, names: Array) -> StyleBox:
	for s in names:
		if n.has_theme_stylebox(s):
			return n.get_theme_stylebox(s)
	return null


# Where the letters really are, in screen units. The box can be much bigger.
func _ink(n: Control, need: Vector2, box: StyleBox) -> Rect2:
	var pad_l := box.get_margin(SIDE_LEFT) if box != null else 0.0
	var pad_t := box.get_margin(SIDE_TOP) if box != null else 0.0
	var pad := box.get_minimum_size() if box != null else Vector2.ZERO
	var room := n.size - pad
	var w: float = min(need.x, room.x)
	var h: float = min(need.y, room.y)
	var x := pad_l
	var y := pad_t
	var align := HORIZONTAL_ALIGNMENT_LEFT
	var valign := VERTICAL_ALIGNMENT_CENTER
	if n is Label:
		align = n.horizontal_alignment
		valign = n.vertical_alignment
	elif n is Button:
		align = n.alignment
	if n.is_layout_rtl() and align != HORIZONTAL_ALIGNMENT_CENTER:
		align = HORIZONTAL_ALIGNMENT_RIGHT if align == HORIZONTAL_ALIGNMENT_LEFT else HORIZONTAL_ALIGNMENT_LEFT
	if align == HORIZONTAL_ALIGNMENT_CENTER:
		x += (room.x - w) / 2.0
	elif align == HORIZONTAL_ALIGNMENT_RIGHT:
		x += room.x - w
	if valign == VERTICAL_ALIGNMENT_CENTER:
		y += (room.y - h) / 2.0
	elif valign == VERTICAL_ALIGNMENT_BOTTOM:
		y += room.y - h
	return _screen_rect(n, Rect2(x, y, w, h))


func _check_text(it: Dictionary, locale: String, res: Dictionary) -> void:
	var n: Control = it.node
	if locale == "pseudo" and it.text.contains("\n") and n.get("autowrap_mode") == TextServer.AUTOWRAP_OFF:
		it.text = "" # Godot puts all of the extra length into the first and the last line
		return
	if n is Label:
		_check_label(it, res)
	elif n is Button:
		_check_button(it, res)
	elif n is RichTextLabel:
		if locale == "pseudo" and n.bbcode_enabled:
			it.text = "" # see _spare_tags
			return
		_check_rich(it, res)
	elif n is LineEdit:
		var box := _box(n, ["normal"])
		var room: float = n.size.x - (box.get_minimum_size().x if box != null else 0.0)
		if n.right_icon != null:
			room -= n.right_icon.get_width()
		var need: float = n.get_theme_font("font").get_string_size(it.shown, HORIZONTAL_ALIGNMENT_LEFT, -1, n.get_theme_font_size("font_size")).x
		if need > room + EPS:
			_add(res, it, "cut", "placeholder needs %d px, the field has %d" % [ceil(need), floor(room)], it.rect)
	_check_clip(it, res)
	if locale != "pseudo":
		_check_glyphs(it, res)
		_check_key(it, locale, res)


func _check_label(it: Dictionary, res: Dictionary) -> void:
	var n: Label = it.node
	var box := _box(n, ["normal"])
	var pad := box.get_minimum_size() if box != null else Vector2.ZERO
	var clip := n.clip_text
	var overrun := n.text_overrun_behavior
	var lines := n.get_line_count()
	var visible_lines := n.get_visible_line_count()
	var typing := n.visible_ratio < 1.0 or n.lines_skipped > 0
	if n.autowrap_mode == TextServer.AUTOWRAP_OFF:
		var need := Vector2.ZERO
		if clip or overrun != TextServer.OVERRUN_NO_TRIMMING:
			need = _natural_size(n) - pad
			var room: float = n.size.x - pad.x
			if need.x > room + EPS and not typing:
				_add(res, it, "cut", "needs %d px, has %d%s" % [ceil(need.x), floor(room), ", ends in an ellipsis" if overrun >= TextServer.OVERRUN_TRIM_ELLIPSIS else ""], it.rect)
		else:
			need = n.get_minimum_size() - pad
		it.text_rect = _ink(n, need, box)
	else:
		var tallest := 0.0
		for i in lines:
			tallest += n.get_line_height(i)
		tallest += max(0, lines - 1) * n.get_theme_constant("line_spacing")
		it.text_rect = _ink(n, Vector2(n.size.x, tallest), box)
	if visible_lines < lines and not typing and not it.flagged:
		_add(res, it, "cut", "%d of %d lines fit" % [visible_lines, lines], it.rect)


# The size a Label or Button would take if it did not cut its text.
func _natural_size(n: Control) -> Vector2:
	var clip: bool = n.clip_text
	var overrun: int = n.text_overrun_behavior
	n.clip_text = false
	n.text_overrun_behavior = TextServer.OVERRUN_NO_TRIMMING
	var fit = null
	if n is OptionButton:
		fit = n.fit_to_longest_item
		n.fit_to_longest_item = false
	var need := n.get_minimum_size()
	if fit != null:
		n.fit_to_longest_item = fit
	n.clip_text = clip
	n.text_overrun_behavior = overrun
	return need


func _check_button(it: Dictionary, res: Dictionary) -> void:
	var n: Button = it.node
	var box := _box(n, ["normal"])
	var pad := box.get_minimum_size() if box != null else Vector2.ZERO
	if "autowrap_mode" in n and n.get("autowrap_mode") != TextServer.AUTOWRAP_OFF:
		var tall := n.get_minimum_size().y
		if n.clip_text and tall > n.size.y + EPS:
			_add(res, it, "cut", "needs %d px in height, has %d" % [ceil(tall), floor(n.size.y)], it.rect)
		return
	var need := n.get_minimum_size()
	if n.clip_text or n.text_overrun_behavior != TextServer.OVERRUN_NO_TRIMMING:
		need = _natural_size(n)
		if need.x > n.size.x + EPS:
			_add(res, it, "cut", "needs %d px, has %d%s" % [ceil(need.x), floor(n.size.x), ", ends in an ellipsis" if n.text_overrun_behavior >= TextServer.OVERRUN_TRIM_ELLIPSIS else ""], it.rect)
	it.text_rect = _ink(n, need - pad, box)


func _check_rich(it: Dictionary, res: Dictionary) -> void:
	var n: RichTextLabel = it.node
	var box := _box(n, ["normal"])
	var pad := box.get_minimum_size() if box != null else Vector2.ZERO
	var room := n.size - pad
	var content := Vector2(n.get_content_width(), n.get_content_height())
	it.text_rect = _screen_rect(n, Rect2(pad / 2.0, Vector2(n.size.x - pad.x, min(content.y, room.y))))
	if n.visible_ratio < 1.0 or n.scroll_active or it.scrolled:
		return
	if content.y > room.y + EPS:
		_add(res, it, "cut", "text is %d px high, the box %d, and it does not scroll" % [ceil(content.y), floor(room.y)], it.rect)
	elif n.autowrap_mode == TextServer.AUTOWRAP_OFF and content.x > room.x + EPS:
		_add(res, it, "cut", "needs %d px, has %d" % [ceil(content.x), floor(room.x)], it.rect)


# Cut by a parent with clip_contents. Fully hidden is taken as meant.
func _check_clip(it: Dictionary, res: Dictionary) -> void:
	if it.scrolled or it.flagged:
		return
	var seen: Rect2 = it.text_rect.intersection(it.clip)
	if seen.size.x < 1 or seen.size.y < 1:
		return
	var lost: Vector2 = it.text_rect.size - seen.size
	if lost.x > 2.0 or lost.y > it.text_rect.size.y * 0.25:
		_add(res, it, "cut", "a parent with clip_contents hides %d px of it" % ceil(max(lost.x, lost.y)), it.text_rect)


func _fonts_have(top: Node, chars: String) -> bool:
	var items: Array = []
	_collect(top, top, Rect2(-1e6, -1e6, 2e6, 2e6), false, 0, false, items)
	for it in items:
		if it.text == "":
			continue
		var f := _font(it.node)
		for ch in chars:
			if f != null and not f.has_char(ch.unicode_at(0)):
				return false
	return true


func _font(n: Control) -> Font:
	if n is Label and n.label_settings != null and n.label_settings.font != null:
		return n.label_settings.font
	return n.get_theme_font("normal_font" if n is RichTextLabel else "font")


func _check_glyphs(it: Dictionary, res: Dictionary) -> void:
	var n: Control = it.node
	if n is RichTextLabel and n.bbcode_enabled and n.text.contains("[font"):
		return
	var font := _font(n)
	if font == null:
		return
	var text: String = it.shown
	if "uppercase" in n and n.uppercase:
		text = text.to_upper()
	var missing := {}
	for ch in text:
		var c := ch.unicode_at(0)
		if c <= 32 or c == 0xA0 or c == 0xAD or (c >= 0x2000 and c <= 0x200F) or (c >= 0x2028 and c <= 0x202F) or c == 0x3000 or c == 0xFEFF or c == 0xFFFC or (c >= 0xFE00 and c <= 0xFE0F) or (c >= 0xE000 and c <= 0xF8FF):
			continue
		if not font.has_char(c):
			missing[ch] = true
	if missing.is_empty():
		return
	var list: Array = missing.keys()
	var why := "%s has no %s" % [_font_name(font), " ".join(PackedStringArray(list.slice(0, 8)))]
	if list.size() > 8:
		why += " and %d more" % (list.size() - 8)
	if _system_fallback(font):
		why += "; a font of the player's system may fill in, or not"
	_add(res, it, "glyph", why, it.text_rect, {"missing": "".join(PackedStringArray(list)), "font": _font_name(font), "system": _system_fallback(font)})


func _font_name(f: Font) -> String:
	if f is FontVariation and f.resource_path.get_extension() != "tres":
		return _font_name(f.base_font) if f.base_font != null else "the default font"
	if f == null or f == ThemeDB.fallback_font or f.resource_path == "":
		return "the default font"
	return f.resource_path.get_file()


func _system_fallback(f: Font) -> bool:
	if f is FontVariation:
		return f.base_font == null or _system_fallback(f.base_font)
	return f != null and "allow_system_fallback" in f and f.allow_system_fallback


func _has_key(locale: String, key: String) -> bool:
	for t in known.get(locale, []):
		if t.get_message(key) != &"":
			return true
	return false


func _check_key(it: Dictionary, locale: String, res: Dictionary) -> void:
	if known.is_empty() or it.node is RichTextLabel:
		return
	var key: String = it.text
	var by_name := RegEx.create_from_string("^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$").search(key) != null
	if locale.get_slice("_", 0) == _source_locale().get_slice("_", 0) and not by_name:
		return # the text in the scene is the text of this language
	if known.has(locale) and it.shown == key and not _has_key(locale, key):
		for other in known:
			if other != locale and _has_key(other, key):
				_add(res, it, "untranslated", "translated in %s, but not here" % other, it.text_rect)
				return
	elif known.has(locale) and it.shown != key and not _has_key(locale, key) and not _has_key(locale.get_slice("_", 0), key):
		_add(res, it, "untranslated", "no translation, so the player sees the %s text" % _source_locale(), it.text_rect)
		return
	if it.shown == key and by_name:
		_add(res, it, "untranslated", "the player sees the key itself", it.text_rect)


# A control that is not in a container keeps the place it was drawn at, but
# grows when its text needs more room. Trouble starts when it leaves its parent.
func _check_grown(it: Dictionary, items: Array, _screen: Rect2, res: Dictionary) -> void:
	var n: Control = it.node
	var p := n.get_parent()
	if not (p is Control) or p is Container or it.scrolled:
		return
	var planned := Vector2((n.anchor_right - n.anchor_left) * p.size.x + n.offset_right - n.offset_left,
		(n.anchor_bottom - n.anchor_top) * p.size.y + n.offset_bottom - n.offset_top)
	it.grown = _max(n.size - planned, Vector2.ZERO)
	if it.grown.x <= EPS and it.grown.y <= EPS:
		return
	if not (p is Panel or p is ColorRect or p is TextureRect or p is NinePatchRect or p is BaseButton):
		return
	var parent_rect := _screen_rect(p, Rect2(Vector2.ZERO, p.size))
	var drawn := Rect2(Vector2(n.anchor_left * p.size.x + n.offset_left, n.anchor_top * p.size.y + n.offset_top), planned)
	if not Rect2(Vector2.ZERO, p.size).grow(EPS).encloses(drawn):
		return # it was never meant to stay inside
	# Blame the text that sticks out, or the control itself.
	var who := it
	var worst := 0.0
	for other in items:
		if (other == it or n.is_ancestor_of(other.node)) and other.text != "" and not other.flagged:
			var o := _overhang(other.text_rect, parent_rect)
			if o > worst:
				worst = o
				who = other
	if worst > EPS:
		_add(res, who, "spill", "sticks out of %s by %d px" % [p.name, ceil(worst)], who.text_rect)


func _overhang(r: Rect2, box: Rect2) -> float:
	return max(box.position.x - r.position.x, r.end.x - box.end.x, box.position.y - r.position.y, r.end.y - box.end.y)


func _check_screen(it: Dictionary, screen: Rect2, res: Dictionary) -> void:
	if it.scrolled or (it.text == "" and not it.interactive):
		return
	var r: Rect2 = it.rect if it.interactive else it.text_rect
	if r.size.x < 1 or r.size.y < 1 or r.intersection(it.clip).get_area() < 1:
		return
	var o := _overhang(r, screen)
	if o <= EPS:
		return
	if not r.intersects(screen):
		# Often on purpose (panels that slide in). The report compares sizes.
		res.outside.append({"kind": "offscreen", "node": it.path, "type": it.node.get_class(), "text": _short(it.shown), "why": "", "rect": r})
		return
	_add(res, it, "offscreen", "%d px of it are outside the screen" % ceil(o), r)


func _check_overlaps(items: Array, screen: Rect2, res: Dictionary) -> void:
	var list: Array = []
	for it in items:
		if it.interactive or it.text != "":
			var r: Rect2 = (it.rect if it.interactive else it.text_rect).intersection(it.clip).intersection(screen)
			if r.size.x >= 3 and r.size.y >= 3:
				list.append([it, r])
	for i in list.size():
		for j in range(i + 1, list.size()):
			var a: Dictionary = list[i][0]
			var b: Dictionary = list[j][0]
			var hit: Rect2 = list[i][1].intersection(list[j][1])
			if hit.size.x < 4 or hit.size.y < 4:
				continue
			if a.node.is_ancestor_of(b.node) or b.node.is_ancestor_of(a.node):
				continue
			var small: float = min(list[i][1].get_area(), list[j][1].get_area())
			if a.interactive and b.interactive:
				# A small button drawn on top of a big one (delete on a save slot).
				if hit.get_area() > small * 0.95 and small < 0.5 * max(list[i][1].get_area(), list[j][1].get_area()):
					continue
			elif a.interactive or b.interactive:
				# Text over a button: only when it reaches the button's own text.
				if a.text != "" and b.text != "":
					hit = _tight(a).intersection(_tight(b))
				else:
					# Or when it runs into a slider or a field from outside.
					var words := a if b.interactive else b
					var other := b if b.interactive else a
					hit = _tight(words).intersection(other.rect)
					if other.rect.grow(EPS).encloses(_tight(words)) or _tight(words).grow(EPS).encloses(other.rect):
						continue
				if hit.size.x < 4 or hit.size.y < 4:
					continue
			else:
				if a.shown == b.shown:
					continue # a drop shadow made with a second label
				hit = _tight(a).intersection(_tight(b))
				if hit.size.x < 4 or hit.size.y < 3:
					continue
			if _covered(a, b, hit, items):
				continue
			var name_b: String = "\"%s\"" % _short(b.shown) if b.shown != "" else b.path.get_slice("/", b.path.get_slice_count("/") - 1)
			_add(res, a, "overlap", "overlaps %s by %d x %d px" % [name_b, ceil(hit.size.x), ceil(hit.size.y)], a.rect if a.interactive else a.text_rect, {"other": b.path})


# Line boxes have empty space above and below the letters.
func _tight(it: Dictionary) -> Rect2:
	var r: Rect2 = it.text_rect
	var trim: float = min(r.size.y * 0.2, 0.3 * it.node.get_theme_font_size("font_size"))
	return Rect2(r.position + Vector2(0, trim), r.size - Vector2(0, trim * 2))


func _z(n: Node) -> int:
	var z := 0
	while n is CanvasItem:
		z += n.z_index
		if not n.z_as_relative:
			break
		n = n.get_parent()
	return z


# Something solid is drawn between the two, like a dialog over a menu.
func _covered(a: Dictionary, b: Dictionary, hit: Rect2, items: Array) -> bool:
	var ka := [a.layer, _z(a.node), a.order]
	var kb := [b.layer, _z(b.node), b.order]
	if kb < ka:
		var t := ka
		ka = kb
		kb = t
	var under: Dictionary = a if ka == [a.layer, _z(a.node), a.order] else b
	for c in items:
		var n: Control = c.node
		if not (n is Panel or n is PanelContainer or n is ColorRect or n is TextureRect or n is NinePatchRect):
			continue
		if n.is_ancestor_of(under.node) or n.mouse_filter == Control.MOUSE_FILTER_IGNORE:
			continue
		if n is ColorRect and n.color.a < 0.2:
			continue
		var kc := [c.layer, _z(n), c.order]
		if kc > ka and kc < kb and c.rect.grow(1).encloses(hit):
			return true
	return false


func _pack(r: Rect2) -> Array:
	return [snappedf(r.position.x, 0.1), snappedf(r.position.y, 0.1), snappedf(r.size.x, 0.1), snappedf(r.size.y, 0.1)]
