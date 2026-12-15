// The scripted session behind piebird-threads's "what the model sees" page (tools/model-page.ts):
// a project whose settings name its threads folder in its own repository, with a thread waiting on
// the user (its latest journal entry committed in an agent's session), one whose journal changed last, one with unsaved changes whose `next` runs to two
// sentences, a dormant one, and a file beside them that is no thread, at a fixed time. The agent
// gets the card, lists the threads and reads the one waiting on the user.
import type { Scenario, Setup, Step } from "../../../tools/model-page/types";
import { spawnSync } from "node:child_process";
import { appendFile, mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import threads from "../src/index";
import { register } from "../com.anthropic.claudecode/hooks/register";
import { operations } from "../core/operations.gen";
import { traceMessages } from "../kit/core/model";

const NOW = "2026-10-12T09:00:00Z";

function git(repo: string, args: string[], date?: string): void {
	const identity = { GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com" };
	const committer = { GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
	const dates = date === undefined ? {} : { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
	const run = spawnSync("git", ["-C", repo, ...args], {
		// Without the person's git config: a global commit hook would add lines to the commits.
		env: {
			...process.env,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
			...identity,
			...committer,
			...dates,
		},
	});
	if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
}

/** A thread's folder: its thread.md, and a journal.md starting with a dated first entry. */
async function thread(folder: string, slug: string, front: { next: string; area: string }, questions: string[] = []) {
	const lines = ["---", `next: ${front.next}`, `area: ${front.area}`, "---", `# ${slug}`, ""];
	const asked = questions.length === 0 ? [] : ["## Open questions for you", ...questions.map(q => `- ${q}`), ""];
	await mkdir(join(folder, slug), { recursive: true });
	await writeFile(join(folder, slug, "thread.md"), [...lines, ...asked].join("\n"));
	await writeFile(join(folder, slug, "journal.md"), `# ${slug}\n\n## 2026-09-20\n\nStarted.\n`);
}

async function setup(home: string): Promise<Setup> {
	const project = join(home, "shop-api");
	const folder = join(project, "docs", "threads");
	await mkdir(join(project, ".agents", "piebird"), { recursive: true });
	await mkdir(join(folder, "done"), { recursive: true });
	const settings = { "piebird-threads": { folder: "docs/threads" } };
	await writeFile(join(project, ".agents", "piebird", "settings.json"), JSON.stringify(settings));
	git(project, ["init", "-q"]);
	const commit = (date: string) => {
		git(project, ["add", "-A"]);
		git(project, ["commit", "-q", "--no-verify", "-m", "threads"], date);
	};
	await writeFile(join(folder, "README.md"), "# Threads\n\nOne folder per open thread.\n");
	await thread(folder, "search-rewrite", { next: "pick a tokenizer", area: "none" });
	commit("2026-09-20T10:00:00Z");
	await thread(folder, "cache-ttl", { next: "measure the hit rate with a 5-minute TTL", area: "none" });
	commit("2026-10-02T16:20:00Z");
	await appendFile(join(folder, "cache-ttl", "journal.md"), "\n## 2026-10-09\n\nStaging runs a 5-minute TTL.\n");
	commit("2026-10-09T16:20:00Z");
	const asked = ["Round tax per line or per order?"];
	await thread(
		folder,
		"checkout-totals",
		{ next: "fix rounding in the tax step", area: "docs/design/checkout.md" },
		asked,
	);
	commit("2026-10-11T09:12:00Z");
	await appendFile(join(folder, "checkout-totals", "journal.md"), "\n## 2026-10-11\n\nTax rounds per line for now.\n");
	git(project, ["add", "-A"]);
	const message = "checkout-totals: rounding\n\nAgent-Session: omp:0b9e4c1a-7d2f-4e58-9a61-3c5f2d8e7b40";
	git(project, ["commit", "-q", "--no-verify", "-m", message], "2026-10-11T09:40:00Z");
	const next = "write the limiter's tests. Then ask whether bursts may pass the limit for a second";
	await thread(folder, "rate-limits", { next, area: "none" });
	const edited = new Date("2026-10-12T08:30:00Z");
	for (const file of ["thread.md", "journal.md"]) await utimes(join(folder, "rate-limits", file), edited, edited);
	const session = (id: string) => ({ id, file: join(home, "sessions", `${id}.jsonl`) });
	return { project, now: NOW, sessions: { omp: session("omp"), claude: session("claude"), codex: session("codex") } };
}

const STEPS: readonly Step[] = [
	{ kind: "start", title: "The session starts" },
	{ kind: "call", title: "The open threads", tool: "threads_list", input: {} },
	{ kind: "call", title: "One thread", tool: "threads_show", input: { name: "checkout-totals" } },
];

export const scenario: Scenario = {
	plugin: "piebird-threads",
	setup,
	steps: STEPS,
	operations,
	traceMessages,
	shells: { omp: threads, claude: register },
};
