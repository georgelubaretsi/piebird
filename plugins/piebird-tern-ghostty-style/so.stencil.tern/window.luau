-- piebird-tern-ghostty-style: the look is the style sheets in plugin.toml's styles. This window half
-- holds one key: ⌥⌘T flips Tern's own Fold thinking setting (Settings › Agents › Chat), so omp's
-- thoughts go from shown in full, as in Ghostty (Tern's default), to folded under "Thought for Ns",
-- and back. The setting is Tern's: it holds for every window of this Tern, and Settings shows it.

local SETTING = "surface_fold_thinking"

tern.command({
	id = "thoughts",
	title = "Toggle Fold thinking",
	icon = "brain",
	keys = { "cmd+alt+t" },
	run = function(cx)
		local folded = cx.settings:set(SETTING, not cx.settings:get(SETTING))
		cx:toast("info", if folded then "Thoughts fold" else "Thoughts show in full")
	end,
})
