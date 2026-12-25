## In omp, when the setting `tell` is `main`: this session's programs overload the Mac. Only the main agent gets it.
## It ends its turn to write: words beside a tool call can end up in its thinking, which the user may not see (docs/bench.md, "The overload suite").

overloaded = The Mac has been overloaded for { $minutes ->
        [one] a minute
       *[other] { $minutes } minutes
    }. Of all the agent sessions open on it, this one uses the most: { $programs }.

    End your turn now with a message to the user, without calling a tool: what is running, why the work needs it, and what each choice would cost: let it run, do it later, run it somewhere else, or stop it. The user decides. If nothing is running any more, just carry on.

    What you have running goes on, and its results wake you. Then carry on exactly as before, unless the user has answered otherwise: don't stop or slow anything, don't drop or simplify any work or checks, and don't pass this on to subagents.

processor = `{ $name }` { $used } of { $all } cores
graphics = `{ $name }` { $used }% of the graphics chip
memory = `{ $name }` { $used } GB of memory
