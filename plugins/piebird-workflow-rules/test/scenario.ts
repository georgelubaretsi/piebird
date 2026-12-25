// The scripted session behind piebird-workflow-rules's "what the model sees" page
// (tools/model-page.ts): a session starts, with the plugin installed under a made-up home folder,
// and a call ends beside a running `wait`. omp reads the rules itself (the page's last section);
// Claude Code gets them from the mod.
import type { Scenario, Setup, Step } from "../../../tools/model-page/types";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { register } from "../com.anthropic.claudecode/hooks/register";
import { traceMessages } from "../kit/core/model";
import { endHeldWaits } from "../src/held-waits";

async function setup(home: string): Promise<Setup> {
	const project = join(home, "shop-api");
	const plugin = join(home, "plugins", "piebird-workflow-rules");
	await mkdir(project, { recursive: true });
	await cp(join(import.meta.dir, "..", "rules"), join(plugin, "rules"), { recursive: true });
	const session = (id: string) => ({ id, file: join(home, "sessions", `${id}.jsonl`) });
	return { project, plugin, sessions: { omp: session("omp"), claude: session("claude"), codex: session("codex") } };
}

const STEPS: readonly Step[] = [
	{ kind: "start", title: "The session starts" },
	{ kind: "beside-wait", title: "A `wait` holds back another call's result", tool: "bash" },
];

export const scenario: Scenario = {
	plugin: "piebird-workflow-rules",
	setup,
	steps: STEPS,
	traceMessages,
	shells: { omp: pi => endHeldWaits(pi, 0), claude: register },
};
