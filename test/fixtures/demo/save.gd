extends Node
# An autoload that writes on start, like many games do. uisheet must not let
# it touch the real save files or the project.

var slot := "42 %"


func _ready() -> void:
	var f := FileAccess.open("user://save.json", FileAccess.WRITE)
	f.store_string("{}")
	var g := FileAccess.open("res://written_by_the_game.txt", FileAccess.WRITE)
	if g:
		g.store_string("oops")
