extends Control


func _ready() -> void:
	$SaveSlot/Percent.text = Save.slot
	$Menu/NewGame.grab_focus()
