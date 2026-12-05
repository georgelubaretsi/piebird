// piebird-threads: two threads, one last touched twelve days ago. The list in front of omp leaves
// the old one out: a thread untouched for 10 days drops out until it changes.
import type { Scenario } from "../../../tools/demo/record";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeProject } from "../../../tools/demo/project";
import { intro, outro } from "../../feature";
import { shopApi } from "../../shop-api";

const REFUNDS = `---
next: write the refund endpoint
area: src/server.ts
---
# Refunds

Gift card first, then the card, never more than was paid.
`;

const SEARCH = `---
next: pick a search engine for products
area: none
---
# Product search

Postgres full-text or Meilisearch; nobody has looked yet.
`;

/** Commits `path` as if twelve days ago. */
function commitOld(project: string, path: string): void {
	const old = new Date(Date.now() - 12 * 24 * 3600 * 1000).toISOString();
	const env = { ...process.env, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old };
	Bun.spawnSync(["git", "add", path], { cwd: project });
	Bun.spawnSync(["git", "commit", "-qm", "Product search thread"], { cwd: project, env });
}

/** A thread's folder: its thread.md and a journal.md with a first entry. */
async function thread(project: string, name: string, text: string): Promise<void> {
	await mkdir(join(project, "threads", name), { recursive: true });
	await writeFile(join(project, "threads", name, "thread.md"), text);
	await writeFile(join(project, "threads", name, "journal.md"), `# ${name}\n\n## 2026-10-01\n\nStarted.\n`);
}

export default {
	plugins: ["piebird-threads"],
	projectName: "shop-api",
	async setup(s) {
		await writeProject(
			s.project,
			{ ...shopApi, ".omp/threads.json": '{ "folder": "threads" }\n' },
			"Cart and shipping",
		);
		await thread(s.project, "product-search", SEARCH);
		commitOld(s.project, "threads/product-search");
		await thread(s.project, "refunds", REFUNDS);
		Bun.spawnSync(["git", "add", "threads/refunds"], { cwd: s.project });
		Bun.spawnSync(["git", "commit", "-qm", "Refunds thread"], { cwd: s.project });
	},
	async run(d) {
		await intro(d, "piebird-threads", "only the threads still moving");
		await d.prompt("Which threads are open?");
		d.caption("Refunds, touched today, is listed", "product search, untouched for 12 days, is left out");
		await d.wait(5000);
		d.caption("Edit it, and it's back on the list");
		await d.wait(3000);
		await outro(d, "piebird-threads");
	},
} satisfies Scenario;
