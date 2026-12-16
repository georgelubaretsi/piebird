# Changelog

All notable changes to this plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Tern plugin `piebird-tern-ghostty-style` (folder `so.stencil.tern/`), a look: style sheets that draw
  omp's chat in Tern's Reader chat style the way omp looks in Ghostty: one box per tool call
  with its heading (title, intent) inside, eval cells included; thoughts left open under their
  "Thought for Ns" line; bash as `$ command`; diffs with one line-number column; your messages
  as full-width bars, denser replies and text in omp dark-arctic's colours. Outside omp,
  rendered Markdown in file panes gets a column up to 1200px instead of Tern's 832px, so wide
  tables and diagrams aren't cut while the pane stays empty around them. It needs Tern 0.7.1 or
  later.
- omp installs the look: when omp starts as the main agent in a local Tern pane, it installs
  the Tern plugin if Tern lacks it, replaces a copy of another version (after a plugin upgrade),
  and says so in the chat. A linked copy and one turned off in Tern's settings are left alone.
- Supported hosts: omp, and Tern through omp.
- README, with a demo video: the same omp session in Tern's own look, then in this one.
- On Tern's phone apps (iPhone, Android, a browser tab on a phone), omp's Send button and the
  esc button that closes a subagent's transcript show again. Tern's phone layout hides keyboard
  shortcut hints, and these two buttons are drawn as nothing but one: a prompt went only with the
  keyboard's Enter key, and the transcript had no button to close it. Version 0.1.1, so omp
  replaces a look an earlier version installed in Tern (after `omp plugin upgrade`).
- Thoughts can fold: ⌥⌘T, or **Fold thoughts** in Tern's command palette, switches from thoughts
  left open (still the default) to Tern's own fold, where the chevron shows and a click on a
  thought's head folds and opens it; ⌥⌘T again, or **Keep thoughts open**, switches back. Tern
  keeps the choice across restarts, for every window. Phones keep thoughts open, and the web tab
  in a desktop browser folds them as Tern does: neither runs the plugin's code the switch needs.
  Version 0.2.0, so omp replaces 0.1.5 in Tern.

### Changed

- ⌥⌘T now turns Tern's own **Fold thinking** setting (Settings › Agents › Chat) on and off, in
  place of the look's own switch; its palette row is **Toggle Fold thinking**. Fold thinking is
  off unless you turn it on, so thoughts show in full, and on Tern's phone apps too, which the
  old switch never reached. Shown in full, a finished thought has no "Thought for Ns" line: Tern
  leaves it out. A choice to fold made with the old switch isn't carried over: press ⌥⌘T once.
  Version 0.3.0.
- In a pane at least 960px wide, omp's composer bar puts its status items (tokens, cache, plan
  usage, clock, session and the rest of `composer.bar`) on a row of their own under the model,
  folder, branch, cost and Send, with the composer's full width to themselves; what still
  doesn't fit drops as Tern drops it. Before, they shared the one row with those and lost most
  of their room, so long items such as the plan usage dropped first. A narrower pane keeps
  Tern's one row. Version 0.4.0, so omp replaces 0.3.0 in Tern.

### Removed

- The look's own Send and esc buttons on Tern's phone apps: Tern draws Send as a button itself
  (checked in Tern 0.9.57's phone layout), and omp 19.7 draws the esc corner button as a button
  rather than a bare key cap.

### Fixed

- With Tern 0.9.55 and later (checked in 0.9.57), which hangs tool calls off a conversation line:
  tool boxes no longer cut off the first letters of their output and draw no line through it;
  bash boxes lose that line and the coloured line Tern draws for a run's state, keeping its exit
  code. Version 0.3.0, so omp replaces 0.2.1 in Tern.
- Lists in replies show one `-` again, not Tern 0.9.55's dot with the dash under it.
- Diffs keep the thin line between the line numbers and the text.
- Thoughts shown in full read as plain paragraphs again, without the dot and line Tern 0.9.41+
  draws beside each one, and in full even after Fold thinking was turned on and off.
- Bash calls are one box again, with omp 19 and Tern 0.9.32: an outline holding the title, the
  command, its output and the foot, red when the command failed, as Ghostty draws them. omp
  now draws bash inline, without the card the look boxed, and the look took away the command's
  own box too, so bash stood unboxed on the page. Version 0.2.1, so omp replaces 0.2.0 in Tern.
- Your messages are a dark bar again, not a white one you can't read, and tool boxes take omp's
  success, pending and error tints again, with omp 18.13.3 or Tern 0.9.7, which no longer pass
  omp's colours to Tern. The look brings omp dark-arctic's palette itself (`palette.css`).
  Version 0.1.5, so omp replaces 0.1.4 in Tern.
- Bold around inline code stays bold, in a table and out: a reply's bold `after-kagi`, such as
  the default marked among choices, showed as plain code, since Tern gives code a weight of its
  own. Plain bold in table cells was bold already. Version 0.1.4, so omp replaces 0.1.3 in Tern.
- On Tern's phone apps, Send shows an up arrow instead of a hatched box. Its key cap is the
  character ⏎, which the apps' built-in font lacks on Android; the arrow is drawn in CSS, in the
  button's own colour. Version 0.1.2, so omp replaces 0.1.1 in Tern.
- With a full status line, such as omp's `nerd` preset, the composer bar has room for the session
  cost again. Reader capped the composer at 736px, and Tern cut the cost, the thinking level and
  the folder from the bar for lack of room. The composer now grows to 1200px in a wide pane: with
  every item showing, that bar needs about 1,080px (0.1.2 made it 880px, as wide as the
  transcript, which a long session's cost still outgrew). Version 0.1.3. Phones are unchanged.
