// The scripted session behind piebird-mac-load's "what the model sees" page (tools/model-page.ts):
// the message a main agent gets when its session's programs overload the Mac.
import type { Scenario, Setup } from "../../../tools/model-page/types";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { type Notice, told } from "../core/overload";
import { traceMessages } from "../kit/core/model";
import { tellMain } from "../src/tell";

const NOTICE: Notice = {
	omp: 4242,
	at: 0,
	seconds: 125,
	cores: 16,
	parts: [
		{ name: "cargo", strain: "processor", used: 13 },
		{ name: "node", strain: "processor", used: 1 },
	],
};

async function setup(home: string): Promise<Setup> {
	const project = join(home, "shop-api");
	await mkdir(project, { recursive: true });
	const session = { id: "omp", file: join(home, "sessions", "omp.jsonl") };
	return { project, sessions: { omp: session, claude: session, codex: session } };
}

let send = (): void => {
	throw new Error(`the plugin isn't loaded; it would send: ${told(NOTICE)}`);
};

export const scenario: Scenario = {
	plugin: "piebird-mac-load",
	setup,
	steps: [
		{
			kind: "sent",
			title: "The Mac has been overloaded for two minutes",
			when: "This session's programs use the most, and the setting `tell` is `main`. The main agent gets this once an hour at most; subagents never do.",
			send: () => send(),
		},
	],
	traceMessages,
	shells: {
		omp: pi => {
			send = () => tellMain(pi, NOTICE);
		},
	},
};
