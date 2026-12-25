# piebird-mac-load

Many agents on one Mac can slow it down, and it is hard to tell which one did. This plugin keeps a
record: when the Mac struggles, which programs that agents started used the most, from which
session, how much and for how long.

It ends nothing and slows nothing. By default it only records; if you turn it on, the main agent of
the session that overloads the Mac tells you and asks what to do.

## Install

In omp, on a Mac:

    omp plugin marketplace add georgelubaretsi/piebird
    omp plugin install piebird-mac-load@piebird

Restart the sessions that are already open: one that hasn't been shows in the record by its omp
process's number only. On other systems the plugin does nothing.

## The record

`~/.local/state/piebird/mac-load/record.jsonl`, one JSON object per line, each covering about five
seconds in which

- 85% or more of the processor was in use,
- macOS warned that memory is short, or
- 80% or more of the graphics chip was in use,

and, for the processor and the graphics chip, agents' programs used at least a quarter of it. When
your own programs fill them, nothing is recorded.

| Field           | What it says                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `at`, `seconds` | when, and how long a time the line covers                                                              |
| `strains`       | what was short: `processor`, `memory`, `graphics`                                                      |
| `busy`, `cores` | cores in use, and how many there are                                                                   |
| `pressure`      | macOS's memory pressure: 1 normal, 2 warning, 4 critical                                               |
| `swap`          | memory moved out to the disk, in bytes                                                                 |
| `gpu`           | the graphics chip's use in percent                                                                     |
| `used`          | cores, graphics (percent) and memory (bytes) of agents' programs, of omp itself and of everything else |
| `programs`      | the agents' programs that used most: name, session, cores, graphics, memory, how many of them          |

A program is written down by its name, never with its arguments or environment, which can hold
secrets. Everything stays on your Mac. At 25 MB the record starts anew, and the one before is kept
as `record.1.jsonl`.

## Have the agent ask you

Off by default. Set `tell` to `main`, in omp's plugin settings or in `~/.agents/piebird/settings.json`:

```json
{ "piebird-mac-load": { "tell": "main" } }
```

Then, when agents' programs have used at least half of what is short for two minutes, the main agent
of the session that uses the most gets a message. It is to tell you what is running, why the work
needs it and what each choice costs, and to leave the work as it is until you answer. You get a
macOS notification naming the session. A session hears this at most once an hour; subagents never
hear it. The message reaches an agent between two of its steps, so during a long command it comes
later.

[What the model sees](../../docs/model/piebird-mac-load.md): the message, word for word.

## What it can't tell

- Local Nix builds run under the system's own user, so they count as everything else.
- Commands you type yourself in omp with `!` count as the session's.
- Programs an agent starts through macOS (`open`, launchd), in another terminal pane or in a
  virtual machine count as everything else.
- Programs that omp started itself and that ended between two looks appear together, as
  `short commands`. A finished program's time otherwise counts for the one that started it.
- A strain shorter than about ten seconds may leave no line.
