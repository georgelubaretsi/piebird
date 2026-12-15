// git/prepare-commit-msg.sh as git runs it: a config-based hook (git 2.54) named in a throwaway
// global config, in throwaway repositories, with real commits.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dir, "../git/prepare-commit-msg.sh");
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "agent-session-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const global = join(tmp, "gitconfig");
writeFileSync(
	global,
	`[hook "piebird-agent-session"]\n\tevent = prepare-commit-msg\n\tcommand = ${script}\n[init]\n\tdefaultBranch = main\n`,
);
const ID = "01a12345-6789-7abc-8def-0123456789ab";
const OTHER = "01a00000-1111-7222-8333-444455556666";

let repo = "";
let n = 0;
beforeEach(() => {
	repo = join(tmp, `repo-${++n}`);
	mkdirSync(repo);
	git(undefined, "init", "-q");
});

/** git in the current repo; `session` is PI_SESSION_ID, unset when undefined. */
function git(session: string | undefined, ...args: string[]): { code: number; out: string } {
	const ran = Bun.spawnSync({
		cmd: ["git", ...args],
		cwd: repo,
		env: {
			PATH: process.env.PATH,
			HOME: tmp,
			GIT_CONFIG_GLOBAL: global,
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_AUTHOR_NAME: "Ada",
			GIT_AUTHOR_EMAIL: "ada@example.invalid",
			GIT_COMMITTER_NAME: "Ada",
			GIT_COMMITTER_EMAIL: "ada@example.invalid",
			...(session === undefined ? {} : { PI_SESSION_ID: session }),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	return { code: ran.exitCode ?? 128, out: ran.stdout.toString() + ran.stderr.toString() };
}

function commit(session: string | undefined, ...args: string[]): void {
	expect(git(session, "commit", "-q", "--allow-empty", ...args).code).toBe(0);
}

/** The Agent-Session trailers of HEAD. */
const trailers = () =>
	git(undefined, "log", "-1", "--format=%(trailers:key=Agent-Session,valueonly)")
		.out.trim()
		.split("\n")
		.filter(Boolean);

test("a commit in a session gets the line; one without gets none", () => {
	commit(ID, "-m", "agent work");
	expect(trailers()).toEqual([`omp:${ID}`]);
	commit(undefined, "-m", "own work");
	expect(trailers()).toEqual([]);
});

test("an amend in the same session adds nothing; in another, a second line", () => {
	commit(ID, "-m", "work");
	commit(ID, "--amend", "--no-edit");
	expect(trailers()).toEqual([`omp:${ID}`]);
	commit(OTHER, "--amend", "--no-edit");
	expect(trailers()).toEqual([`omp:${ID}`, `omp:${OTHER}`]);
});

test("a malformed id adds nothing and the commit succeeds", () => {
	for (const bad of ["x\nInjected: yes", "a b", "omp:x", "../x", "$(id)"]) {
		commit(bad, "-m", "work");
		expect(trailers()).toEqual([]);
		expect(git(undefined, "log", "-1", "--format=%B").out).not.toContain("Injected");
	}
});

test("a repo's own core.hooksPath commit-msg hook still runs", () => {
	const hooks = join(repo, "my-hooks");
	mkdirSync(hooks);
	writeFileSync(join(hooks, "commit-msg"), `#!/bin/sh\necho "Checked: yes" >> "$1"\n`);
	chmodSync(join(hooks, "commit-msg"), 0o755);
	git(undefined, "config", "core.hooksPath", hooks);
	commit(ID, "-m", "work");
	const body = git(undefined, "log", "-1", "--format=%B").out;
	expect(body).toContain("Checked: yes");
	expect(trailers()).toEqual([`omp:${ID}`]);
});

test("a merge commit gets the line", () => {
	commit(undefined, "-m", "base");
	git(undefined, "checkout", "-q", "-b", "side");
	commit(undefined, "-m", "side");
	git(undefined, "checkout", "-q", "main");
	commit(undefined, "-m", "main");
	expect(git(ID, "merge", "--no-ff", "--no-edit", "side").code).toBe(0);
	expect(git(undefined, "rev-list", "--parents", "-1", "HEAD").out.trim().split(" ")).toHaveLength(3);
	expect(trailers()).toEqual([`omp:${ID}`]);
});
