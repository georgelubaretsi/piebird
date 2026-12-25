// Generated from model.ftl by `bun run build`; edit model.ftl.
import { Catalog } from "../kit/core/model";

const SOURCE =
	"## In omp, when the setting `tell` is `main`: this session's programs overload the Mac. Only the main agent gets it.\n## It ends its turn to write: words beside a tool call can end up in its thinking, which the user may not see (docs/bench.md, \"The overload suite\").\n\noverloaded = The Mac has been overloaded for { $minutes ->\n        [one] a minute\n       *[other] { $minutes } minutes\n    }. Of all the agent sessions open on it, this one uses the most: { $programs }.\n\n    End your turn now with a message to the user, without calling a tool: what is running, why the work needs it, and what each choice would cost: let it run, do it later, run it somewhere else, or stop it. The user decides. If nothing is running any more, just carry on.\n\n    What you have running goes on, and its results wake you. Then carry on exactly as before, unless the user has answered otherwise: don't stop or slow anything, don't drop or simplify any work or checks, and don't pass this on to subagents.\n\nprocessor = `{ $name }` { $used } of { $all } cores\ngraphics = `{ $name }` { $used }% of the graphics chip\nmemory = `{ $name }` { $used } GB of memory\n";

export type Messages = {
	graphics: {
		name: string | number;
		used: string | number;
	};
	memory: {
		name: string | number;
		used: string | number;
	};
	overloaded: {
		minutes: string | number;
		programs: string | number;
	};
	processor: {
		all: string | number;
		name: string | number;
		used: string | number;
	};
};

export const model = new Catalog<Messages>(SOURCE);
