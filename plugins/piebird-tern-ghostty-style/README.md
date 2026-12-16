# piebird-tern-ghostty-style

omp in [Tern](https://docs.stencil.so/tern/), drawn the way omp looks in Ghostty: one box per
tool call that Ghostty boxes (bash with its title, command, output and foot), thoughts in full as
plain paragraphs (or folded, at a keystroke), bash as `$ command` where omp shows the plain
command (your own `!` runs, or with omp's Shell Visualization off), compact diffs and replies, and
a composer wide enough that a full composer bar has room for the session cost, its status items
on a row of their own in a wide pane.
Rendered Markdown files get room for wide tables. Made for Tern 0.9.57.

[![The same omp session in Tern's own look, then in the Ghostty style](../../demos/piebird-tern-ghostty-style/demo.webp)](../../demos/piebird-tern-ghostty-style/demo.mp4)

## Install

    omp plugin marketplace add georgelubaretsi/piebird
    omp plugin install piebird-tern-ghostty-style@piebird

The look is a Tern plugin (`so.stencil.tern/`: style sheets, and the thoughts key below); omp
brings it along. The next time omp starts in a Tern pane, it installs the look into Tern and says
so in the chat; after `omp plugin upgrade` it updates it the same way; turned off in Tern's
settings, it is left alone. To go back to Tern's own look, uninstall this plugin first
(`omp plugin uninstall piebird-tern-ghostty-style`), then remove the look from Tern
(`tern plugin remove piebird-tern-ghostty-style`); the other way round, omp installs it again.

The agent gets nothing from this plugin.

## Thoughts: in full or folded

Thoughts show in full, as in Ghostty: Tern's own **Fold thinking** setting (Settings › Agents ›
Chat) is off unless you turn it on, and the look sets each thought as plain paragraphs, without
the dots and rule Tern draws beside them. To fold them as Tern does, press ⌥⌘T or run **Toggle Fold
thinking** from the command palette (group "Tern Ghostty style"): it turns Fold thinking on, so
finished thoughts fold under "Thought for Ns", and ⌥⌘T again turns it off. It is Tern's setting:
every window follows it, and Settings and Tern's own **Fold thinking** palette row show it. Tern's
phone apps have their own, off unless you turn it on there.

The chord runs the action `plugin.piebird-tern-ghostty-style.thoughts`: bind that to other keys
in Tern's `keybinds` setting, or set `"alt+cmd+t": "unbind"` there to free ⌥⌘T.
