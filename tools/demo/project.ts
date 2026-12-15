// The made-up project a demo works in: files written into the sandbox's project folder, committed
// to a fresh git repository by a demo author when asked (dated a few days back, so the work looks
// lived in), or written as a history of dated commits.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const AUTHOR = ["-c", "user.name=Demo", "-c", "user.email=demo@example.com"];
const DAY_MS = 86_400_000;
/** How far back a project given as files is committed. */
const FILES_DAYS_AGO = 3;

/** One commit of a project's history: the files it adds or replaces, made `daysAgo` days before it is written. */
export interface ProjectCommit {
	message: string;
	daysAgo: number;
	files: Record<string, string>;
}

/** A project: its files (path → text), or its history, oldest commit first. */
export type ProjectFiles = Record<string, string> | ProjectCommit[];

async function git(cwd: string, daysAgo: number, ...args: string[]): Promise<void> {
	// Your global git config (signing, hooks, templates) stays out of the demo's repository.
	const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
	const date = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
	const dated = { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
	const proc = Bun.spawn(["git", ...AUTHOR, ...args], { cwd, env: dated, stdout: "ignore", stderr: "pipe" });
	const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
	if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${err.trim()}`);
}

async function writeFiles(dir: string, files: Record<string, string>): Promise<void> {
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(dir, path)), { recursive: true });
		await writeFile(join(dir, path), text, { mode: text.startsWith("#!") ? 0o755 : 0o644 });
	}
}

/**
 * Writes `project` under `dir`, a file starting with `#!` executable (so `./bin/x` runs, and git
 * records the mode). Files are committed as one commit with the message `commit`, when given;
 * a history is always committed, each commit with its own message and date.
 */
export async function writeProject(dir: string, project: ProjectFiles, commit?: string): Promise<void> {
	const history = Array.isArray(project)
		? project
		: [{ message: commit ?? "", daysAgo: FILES_DAYS_AGO, files: project }];
	let repository = false;
	for (const { message, daysAgo, files } of history) {
		await writeFiles(dir, files);
		if (!message) continue;
		if (!repository) {
			await git(dir, daysAgo, "init", "--quiet", "--initial-branch=main");
			// Commits the agent makes in the demo carry the demo author too.
			await git(dir, daysAgo, "config", "user.name", "Demo");
			await git(dir, daysAgo, "config", "user.email", "demo@example.com");
			repository = true;
		}
		await git(dir, daysAgo, "add", "--all");
		await git(dir, daysAgo, "commit", "--quiet", "--message", message);
	}
}
