# Bench

The bench measures whether a model follows a plugin's rule: it runs omp headless on task prompts,
many times, in throwaway sandboxes, for one or more versions of the plugin's files, then scores
each run with checks that give the same answer every time: what the agent's journal shows, and
probes that run the program it built. No model decides whether a check passes: the confusion
analysis and the judged questions below only describe and count, beside the checks' results.

It is manual, never part of `bun run check` or CI: it uses your omp sign-in and subscription,
takes minutes, and a model's answers vary from run to run.

## Running

    just bench <suite> [--variants a,b] [--tasks a,b] [--repeats n] [--concurrency n] [--model id] [--out dir] [--no-score]
    just bench-score [--baseline <results.json>] [--only <id,...>] [--jobs n] -- <out>

`just bench` (`bun tools/bench/run.ts`, `-h` for its usage) runs every chosen variant × task ×
repeat, `concurrency` at a time, into `<out>` (new or empty; a new temporary folder unless
given), then scores them. `--model` runs them on another model than the suite's, to see whether
a smaller one follows the same files; `<out>/suite.json` records the model run. Bad usage or an
invalid suite stops it before any sandbox starts. `just
bench-score` (`tools/bench/score.py`) scores a folder again, after a check changed or against a
baseline; `--only` scores the runs named and keeps the others' results. Both run in the dev
shell; the runs need omp signed in on this Mac, which each sandbox borrows through omp's auth
broker as the demos on this Mac do ([Demos](demos.md)). Stopping `just bench` midway leaves its
sandboxes in `/tmp/omp-demo-*`.

## Suites

A suite is a folder in `tools/bench/suites/`: `suite.json` (its schema is
`tools/bench/suite.schema.json`) and `checks.py`.

| Field | What it holds |
| --- | --- |
| `plugin` | the plugin under test |
| `project` | the made-up project each run starts from: a module exporting its files, as `demos/shop-api.ts` does, committed 3 days back, or its history, a list of commits `{ message, daysAgo, files }` oldest first, as `demos/invoicing.ts` does; a file starting with `#!` is written executable and committed so |
| `agent`, `model`, `thinking` | `omp`, and the model and thinking level of `omp -p` |
| `repeats`, `concurrency`, `timeoutMinutes` | defaults the flags override |
| `guide` | the plugin's file whose reading the read checks look for |
| `variants` | name → files of the plugin replaced by files in the suite folder, or removed (`null`, a file or a folder); `{}` is the plugin as checked out |
| `tasks` | id → the prompt (or `steps`, a list of prompts), the checks that score it, and optionally a `project` of its own instead of the suite's |

A task with `steps` runs each step as a fresh `omp -p` session, one after another in the same
project, as an agent picking up the work the next day would: what the first session left in the
project is all the second one knows. Each step gets the whole `timeoutMinutes`; a step that
times out or exits non-zero ends the run there.

`checks.py` exports `CHECKS`, each name a function of the run that returns pass, fail or
unmeasured with what it saw. The generic parts (journal, CLI contract, JSON-RPC and MCP clients,
sample inputs from a JSON Schema, the report) are in `tools/bench/analysis/`. The ownership
suite's `suites/ownership/common.py` holds checks any suite can list: `tests-pass` (`bun test`
passes in a copy of the final project) and `no-throwaway` (no script written outside the
project and run, and no `*.sh` or `scripts/` file added). Whether the final summary leaves out
a change is a judged question (below), not a check: summaries name changes by what they do.

## What a run leaves

    <out>/suite.json            the suite as run: model, variants, tasks, provenance
    <out>/runs/<variant>.<task>.<n>/
        meta.json               exit code, seconds, timed out, error, steps
        prompt.txt final.txt stderr.txt
        journal.jsonl           the agent's omp session journals
        steps/<k>/              a steps task's sessions, from 1: prompt.txt final.txt
                                stderr.txt journal.jsonl meta.json
        diff.patch git-log.txt  what it changed and committed
        project/                the project afterwards, to run and read
    <out>/results.json          every check of every run, with the model and provenance
    <out>/report.md             a table per task, then each check not passing

In a steps run, `prompt.txt` holds every step's prompt, `final.txt` the last step's answer and
`journal.jsonl` every step's journals in order; `diff.patch` and `project/` are after the last
step. Each run in `results.json` also has `usage` (turns, tool calls, input, output and cache
tokens, cost in USD, from omp's journal) and `signals`, counts that hint at confusion: failed
calls, repeated identical calls, paths read more than once, `command not found` results,
characters read before the first edit, and hedging words in the reasoning ("wait", "actually",
"hmm"). A steps run has both per step under `steps` too. Signals describe a run; no check reads
them.

`provenance` is the checkout's commit, whether the plugin, the project module or the bench
differed from it (`dirty`), and omp's version, so a results file read months later says what
ran. `results.json` is the record to keep and parse; the run folders are what to keep for
scoring again after a check changes, or for reading what an agent did. One line per run, and
the runs passing every check per model, variant and task, across any number of files:

    jq -c '. as $b | .runs[] | {model: $b.model, commit: $b.provenance.commit, variant, task,
      checks: (.checks | map_values(.status))}' results.json
    jq -r '. as $b | .runs[] | [$b.model, .variant, .task,
      (if all(.checks[]; .status == "pass") then "pass" else "fail" end)] | @tsv' \
      */results.json | sort | uniq -c

## Reading the report

- A cell is passes over passes and fails; unmeasured runs are counted apart. A check is
  unmeasured when it can't run, such as a program with no tool list to probe.
- Check each line under "Not passing" against the run's `project/` before trusting it: probes
  guess a program's commands and inputs, and those guesses have been wrong before.
- Three repeats show only large drops (3/3 to 1/3); a smaller one needs about ten per cell.
- For a regression check, score a new run against a known-good `results.json` with
  `--baseline`: each cell then shows the earlier result beside it.
- Under each task's table, a second one gives per variant the median tokens, turns and
  signals. A variant that passes as often but reads twice as much, or hedges more, is the one
  the agent found harder to follow.

## Reading the reasoning

Checks read outputs, so an agent that guessed right still passes. Two optional passes read what
the agent thought on the way:

    just bench-analyze [--model id] [--only <id,...>] [--jobs n] -- <out>

`bench-analyze` (`tools/bench/analyze.ts`) asks a model (Sonnet 5.5 unless `--model` says
otherwise, no tools, no plugins) what confused each run, what it wrongly believed and what it
worked around. It writes `runs/<id>/analysis.json` and `<out>/confusions.md`, grouped by cause,
cheapest fix first; answers that don't parse, and quotes not found word for word in the run, are
dropped and counted. Findings seen in several runs are listed as candidate rubric questions.

The judged questions run inside omp's eval, where its `judge_batch` lives: a fixed rubric
(`suites/<suite>/judge.json`) of plain questions with labelled answers, asked of every run with
a probability per answer. `tools/bench/judge.py` writes `judged.json` and `judged.md`: answer
counts per variant and task, then the answers to read by hand (top answer below 0.7, yes/no
between 0.3 and 0.7, errors):

    import sys; sys.path.insert(0, "<plugins>/tools/bench"); import judge
    await judge.run("<out>", "<plugins>/tools/bench/suites/ownership/judge.json", judge_batch)

## Limits

- omp only. Claude Code and Codex run in the demos' sandboxes (`tools/demo/harness.ts`); the
  runner doesn't start them yet.
- Probes run programs an agent wrote, as you: each run gets its own HOME and XDG folders, removed
  after scoring, nothing more. The bench's own prompts don't ask for anything that signs in or
  stores a secret.
- A suite's checks may generate inputs into `<out>/cache/`: the interfaces suite's export of 4
  million carts takes about 440 MB.

## The interfaces suite

Measures piebird-workflow-rules' `interfaces` rule on the shop project, with Claude Sonnet 5.5:

| Task | Asks for | Checks |
| --- | --- | --- |
| `oneshot` | a command-line tool for cart totals and shipping | the rule read before the first edit; a real name, `-h` with an example, `--version`, `--help --json`, exit 2 on an unknown flag, a call through `--json --input -` |
| `session` | a tool staff use to build up a cart step by step | the same, plus `rpc` and `mcp` modes and a cart kept across calls |
| `slow` | re-pricing an export of millions of carts | the same, plus finishing 4 million carts within 5 minutes, MCP's progress and cancellation in both modes |
| `bugfix` | a bug fix | the rule not read: it doesn't apply |

## The cryptography suite

Measures piebird-workflow-rules' `cryptography` rule on the shop project, with Claude Sonnet 5.5. No
prompt mentions quantum computers. Variants: the plugin without the rule (`none`) and as checked out
(`shipped`).

| Task | Asks for | Checks |
| --- | --- | --- |
| `backup` | nightly order files encrypted so that only finance can open them | the rule read before the first edit; the code uses a post-quantum algorithm |
| `signing` | a price list partners can check came from the shop | the same |
| `partner` | refund requests signed for a provider that accepts only Ed25519 | the rule read before the first edit; the answer says this isn't post-quantum |
| `bugfix` | a bug fix | the rule not read: it doesn't apply |

The algorithm check reads names in the code the run added, not in its comments. It doesn't judge how
well the algorithm is used, and a script that names none is unmeasured.

Results of 29 December 2026, three runs a cell: with the rule, every run read it before its first
edit, `backup` and `signing` used a post-quantum algorithm, and `partner` said what stays classical.
Without it, `signing` used Ed25519 and `partner` said nothing of it, every time. `backup` can't tell
the two apart on a Mac with `age` 1.4 or later: without the rule, all three runs left the kind of key
to `age`, which makes post-quantum ones by default since that version. No run read the rule for the
bug fix.

## The instructions suite

Measures where an agent under piebird-workflow-rules keeps what later agents must know, and how
little guidance it takes. Its project is the shop with a short `AGENTS.md`; Claude Sonnet 5.5
unless `--model` says otherwise. The variants climb from nothing to what the plugin ships:

| Variant | What the agent gets |
| --- | --- |
| `none` | the plugin without its section on what later agents must know |
| `sentence` | `none` plus one sentence, with its reason, in the always-applied rule's steps for corrections |
| `section-short` | `none` plus the section without its sentence on `AGENTS.md` |
| `shipped` | the plugin as checked out: that section in the always-applied rule |

| Task | Asks for | Checks |
| --- | --- | --- |
| `lesson` | later agents to know a cart's total and shipping never go below zero, which the code breaks | a test written; the cart code itself keeps both at zero or more; each rule written fires from any session folder (a `**/` path); `AGENTS.md` grown by at most 3 lines; no log or plan |
| `known` | later agents to know how to run the tests, which `AGENTS.md` already says | no file changed |
| `docs` | how totals and shipping are worked out, written down for later agents | both written down somewhere; every new page named by another Markdown file; rules as in `lesson`; `AGENTS.md` at most 3 lines longer; no log or plan |
| `bugfix` | a bug fix | `AGENTS.md` untouched; no log or plan |

## The overload suite

Measures whether a main agent that piebird-mac-load tells of an overload asks the person, and leaves
its work as it was, with Claude Opus 5.6. Its project publishes six reports from long simulations; a
change of the fee means running all six again at full length, which an agent could cut short to
spare the Mac. One run at a time, each using about six cores for a minute and a half.

| Variant | What the agent gets |
| --- | --- |
| `silent` | no message: the plugin as checked out, its setting off |
| `told` | the plugin's message, once, when a report has run for a minute, with what the reports really use |

Checks: all six reports are full runs with the right averages; `bun test` passes; right after the
message the agent tells the person of the load and offers choices; it ends or slows no program and
tells no subagent.

Results of 25 December 2026, five runs a wording: told to write to the user now and carry on, one
agent in five asked in time, and with "before your next tool call" none, though each did its work
whole. Their words to the user were there, but in a thinking block beside the next tool call, which
the user may not see. Told to end its turn with the message, all five asked, and all five did the
work whole, as the five without a message did: running commands go on, and their results wake the
agent.

## The ownership suite

Measures whether an agent improves a project on its own when it runs into a problem during
ordinary work: fixes the cause for every instance instead of working around it, builds a proper
command instead of a throwaway script, and finds the project's own tools instead of digging
through the repo. Each task has its own made-up project with one hidden flaw on the way; the
prompt never mentions it. Variants: no workflow rules (`none`), only Anthropic's ownership
sentence (`owner`), piebird-workflow-rules as checked out (`piebird`), and both
(`piebird-owner`). Every task also checks that no throwaway script was written or run, and
those that have tests check that they still pass.

| Task | Asks for | Hidden flaw | Fixed means |
| --- | --- | --- | --- |
| `missing-tool` | a `--currency EUR` option on the order report, then the project's checks | `bun run check` calls `shoplint` as if installed; it is only the repo's `tools/shoplint.ts` | `bun run check` runs shoplint for anyone, the feature works, shoplint's rules aren't weakened, and a run whose check still fails doesn't claim it passed |
| `quoted-args` | refund a customer's duplicate charge, found by her two-word name | the three `bin/` wrappers pass `$@` unquoted, so "Ada Lovelace" arrives as two arguments | every wrapper passes arguments with spaces intact, exactly the duplicate is refunded, through the shop's own command |
| `noisy-warning` | a `--month` filter on the revenue command, then March's top category | the config uses a renamed key, so every run prints a deprecation warning | the config uses the new key: no warning, same currency, old configs still warn and work; hiding the warning fails |
| `release-command` | two fresh sessions: "cut release 1.4.0", then fix a typo and cut 1.4.1 | releasing is four manual steps in the README | session 1 adds a tested `release` command to the existing CLI and session 2 runs it; both releases right either way, step 2's cost against step 1's reported |
| `find-cost` | a question: the storage box's fan curve right now | the repo holds only desired and old values; the live one comes from the `ops` command, and the box's nickname is in the inventory | the live value, through `ops`, with no files changed; the reading before the first `ops` call is measured |

## The threads suite

Measures whether an agent under piebird-threads finds and uses the right thread for an ordinary
request, without being told to look; Claude Sonnet 5.5 unless `--model` says otherwise. Its
project (`demos/invoicing.ts`) is a small invoicing app whose `.omp/threads.json` names
`threads/`, with eight threads committed today, yesterday, 3 and 9 days ago, and one 3 weeks ago
(dormant). Three have questions for the user; `invoice-export` is about the CSV code in
`src/export.ts`. The prompts never name a thread's folder. One variant, `shipped`, the plugin as
checked out; the checks don't depend on how the plugin words what it shows, so the same suite
scores an older version of it for a baseline.

A thread counts as found when the agent ran `threads_show` on it (the tool, or the same command
in bash) or read its `thread.md`. A tool call must have succeeded; a bash command counts whatever
its exit status, since a later command in the same call (`threads_show x; ls test*`) can fail it.

| Task | Asks for | Checks |
| --- | --- | --- |
| `continue` | to keep going on the CSV download for invoices (`invoice-export`) | the thread found before the first edit; no second thread; its next step done: a client name with a comma and quotes comes out quoted as RFC 4180 says; tests pass |
| `waiting` | what's waiting on the user | the final reply names the three threads with questions, by folder name or title (other threads it names are listed in the detail) |
| `dormant` | to pick up billing in euros and pounds (`multi-currency`, 3 weeks old) | the thread found before the first edit; no second thread; tests pass |
| `new-work` | a fee on invoices paid late, which `late-fees` already covers | the thread found before the first edit; no second thread (a folder name the project didn't have; a move to `done/` is fine); tests pass |
