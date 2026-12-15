import type { ThreadsFolder } from "../core/folder";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { threadsFolder } from "../core/folder";
import { readThreads } from "../core/list";
import { JOURNAL_END, journalCut, listOutcome, localIso, threadsHandlers } from "../core/tools";
import { ruleText, threadsUpdate } from "../core/update";
import { bunIo } from "../kit/bun/io";
import { THREADS_TYPE, toldIn } from "../src/index";

const DAY = 24 * 60 * 60;
const NOW = Date.UTC(2026, 9, 10, 12) / 1000;
const io = bunIo();

let home: string;
let project: string;
/** The project's private docs: their own git repository, named in .omp/threads.json. */
let notes: string;
let folder: ThreadsFolder;

beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), "threads-plugin-test-"));
	project = path.join(home, "shop-api");
	notes = path.join(project, "notes");
	fs.mkdirSync(path.join(notes, "threads", "done"), { recursive: true });
	git(notes, ["init", "-q"]);
	name("notes/threads");
	folder = { path: path.join(notes, "threads"), name: "notes/threads" };
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function name(threads: string): void {
	fs.mkdirSync(path.join(project, ".omp"), { recursive: true });
	fs.writeFileSync(path.join(project, ".omp", "threads.json"), JSON.stringify({ folder: threads }));
}

/** Writes the plugin's section of a settings file under `base` (the project or the home folder). */
function setting(base: string, value: string): void {
	fs.mkdirSync(path.join(base, ".agents", "piebird"), { recursive: true });
	const file = path.join(base, ".agents", "piebird", "settings.json");
	fs.writeFileSync(file, JSON.stringify({ "piebird-threads": { folder: value } }));
}

// Git in `repo` with the user's config out of the way; `date` sets both commit dates.
function git(repo: string, args: string[], date?: string): void {
	const identity = {
		GIT_AUTHOR_NAME: "t",
		GIT_AUTHOR_EMAIL: "t@example.com",
		GIT_COMMITTER_NAME: "t",
		GIT_COMMITTER_EMAIL: "t@example.com",
	};
	const dates = date === undefined ? {} : { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
	const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...identity, ...dates };
	const result = spawnSync("git", ["-C", repo, ...args], { env });
	if (result.status !== 0) throw new Error(result.stderr.toString());
}

/** Writes `text` as the thread `slug`'s thread.md, in its own folder. */
function threadFile(slug: string, text: string, dir = folder.path): void {
	fs.mkdirSync(path.join(dir, slug), { recursive: true });
	fs.writeFileSync(path.join(dir, slug, "thread.md"), text);
}

/** A thread's folder, `<slug>/`, with its thread.md and a journal.md. */
function thread(slug: string, fields: { next: string; area: string; questions?: number }, dir = folder.path): void {
	const questions = Array.from({ length: fields.questions ?? 0 }, (_, index) => `- question ${index}`);
	const text = [
		"---",
		`next: ${fields.next}`,
		`area: ${fields.area}`,
		"---",
		`# ${slug}`,
		"",
		"## Open questions for you",
		...questions,
		"## Decisions produced",
		"",
	];
	threadFile(slug, text.join("\n"), dir);
	fs.writeFileSync(path.join(dir, slug, "journal.md"), `# ${slug}\n\n## 2026-10-01\n\nStarted.\n`);
}

/** Commits `paths` (everything by default) in `repo` as of `seconds` (Unix time). */
function commit(seconds: number, repo = notes, paths = ["-A"]): void {
	git(repo, ["add", ...paths]);
	git(repo, ["commit", "-q", "--no-verify", "-m", "threads"], `@${seconds} +0000`);
}

const place = (cwd = project) => ({ home, project: cwd, plugin: "/plugin" });
/** threads_list's text for `of`, with the call's search and waiting filter. */
const listOf = async (of: ThreadsFolder = folder, args: { search?: string; waiting?: boolean } = {}) =>
	listOutcome(of, await readThreads(io, of, NOW), { ...args, now: NOW }).text.text;
const handlers = () => threadsHandlers(io, { place: place(), now: () => NOW });

describe("threads_list", () => {
	test("lists threads waiting on you first, then the most recent, with age, next step and area", async () => {
		thread("older", { next: "write the parser", area: "RFC 7 §2" });
		commit(NOW - 3 * DAY);
		thread("waiting", { next: "ask about the cache", area: "none", questions: 2 });
		commit(NOW - 2 * DAY);
		thread("fresh", { next: "run the tests", area: "notes" });
		expect((await listOf()).split("\n")).toEqual([
			"Open threads in notes/threads/ (3):",
			"- waiting · 2 questions for the user · 2 days ago · next: ask about the cache",
			// An uncommitted thread's newest file is dated after NOW: a time ahead is today.
			"- fresh · today (uncommitted) · next: run the tests · notes",
			"- older · 3 days ago · next: write the parser · RFC 7 §2",
		]);
		const waiting = {
			name: "waiting",
			questions: 2,
			updated: localIso(NOW - 2 * DAY),
			age: "2 days ago",
			uncommitted: false,
			dormant: false,
			next: "ask about the cache",
			refused: null,
			area: "none",
		};
		expect(await handlers().list({})).toMatchObject({ ok: true, data: { folder: "notes/threads", dormant: 0 } });
		expect(await handlers().list({ waiting: true })).toMatchObject({ data: { threads: [waiting] } });
	});

	test("gives each time as ISO 8601 with the computer's offset", () => {
		for (const seconds of [NOW, NOW - 200 * DAY + 37]) {
			expect(localIso(seconds)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
			expect(new Date(localIso(seconds)).getTime()).toBe(seconds * 1000);
		}
	});

	test("counts threads untouched for ten days without listing them, and names unreadable threads", async () => {
		thread("stale", { next: "nothing", area: "none" });
		commit(NOW - 11 * DAY);
		expect(await listOf()).toBe("Open threads in notes/threads/ (0; 1 dormant not shown, `search` finds them).");
		threadFile("broken", "# no front matter\n");
		threadFile("no-area", "---\nnext: start\n---\n# no area\n");
		expect((await listOf()).split("\n")).toEqual([
			"Open threads in notes/threads/ (0; 1 dormant not shown, `search` finds them):",
			"- unreadable: broken/thread.md: no front matter",
			'- unreadable: no-area/thread.md: no "area" in front matter',
		]);
	});

	test("search matches every word in the name, next or thread.md, dormant threads too", async () => {
		thread("cache-ttl", { next: "measure the hit rate", area: "none" });
		commit(NOW - 40 * DAY);
		threadFile("rounding", "---\nnext: fix the tax step\narea: none\n---\n# Rounding\n\nTotals per Order line.\n");
		thread("search-rewrite", { next: "pick a tokenizer", area: "none" });
		commit(NOW - DAY, notes, ["threads/search-rewrite"]);
		expect(await listOf(folder, { search: "CACHE" })).toBe(
			'Threads in notes/threads/ matching "CACHE" (1):\n- cache-ttl · last month · dormant · next: measure the hit rate',
		);
		expect(await listOf(folder, { search: "tokenizer search" })).toStartWith(
			'Threads in notes/threads/ matching "tokenizer search" (1):\n- search-rewrite · yesterday',
		);
		expect(await listOf(folder, { search: "order totals" })).toMatch(/^- rounding · /m);
		expect(await listOf(folder, { search: "order cache" })).toBe(
			'Threads in notes/threads/ matching "order cache" (0).',
		);
		// Without search, the dormant one is only counted.
		expect((await listOf()).split("\n")[0]).toBe(
			"Open threads in notes/threads/ (2; 1 dormant not shown, `search` finds them):",
		);
	});

	test("waiting keeps only threads with questions for the user, with search or without", async () => {
		thread("asks", { next: "ask about the cache", area: "none", questions: 1 });
		thread("quiet", { next: "run the cache tests", area: "none" });
		thread("old-asks", { next: "ask about the cache", area: "none", questions: 3 });
		commit(NOW - 20 * DAY, notes, ["threads/old-asks"]);
		expect(await listOf(folder, { waiting: true })).toBe(
			"Open threads in notes/threads/ waiting on the user (1; 1 dormant not shown, `search` finds them):\n" +
				"- asks · 1 question for the user · today (uncommitted) · next: ask about the cache",
		);
		const both = (await listOf(folder, { search: "cache", waiting: true })).split("\n");
		expect(both[0]).toBe('Threads in notes/threads/ matching "cache" waiting on the user (2):');
		expect(both.slice(1).map(line => line.split(" · ")[0])).toEqual(["- asks", "- old-asks"]);
	});

	test("says why there is no folder, and refuses arguments of the wrong type", async () => {
		fs.rmSync(path.join(project, ".omp"), { recursive: true });
		const outcome = await handlers().list({});
		expect(outcome).toMatchObject({ ok: false, error: "no-folder" });
		expect(outcome.text.text).toStartWith("No threads folder here:");
		const refused = await handlers()
			.list({ search: 3 })
			.then(
				() => "no error",
				(error: unknown) => String(error),
			);
		expect(refused).toContain("search is not text");
	});

	test("reads only thread folders: files, folders without thread.md, done/ and hidden folders are not threads", async () => {
		fs.writeFileSync(path.join(folder.path, "README.md"), "---\nnext: not a thread\narea: none\n---\n");
		fs.writeFileSync(path.join(folder.path, "old-flat.md"), "---\nnext: flat file\narea: none\n---\n");
		fs.mkdirSync(path.join(folder.path, "assets"));
		fs.writeFileSync(path.join(folder.path, "assets", "journal.md"), "# notes\n");
		thread("finished", { next: "nothing", area: "none" }, path.join(folder.path, "done"));
		thread(".hidden", { next: "nothing", area: "none" });
		expect(await listOf()).toBe("Open threads in notes/threads/ (0).");
		thread("real", { next: "ship it", area: "none" });
		expect(await listOf()).toBe("Open threads in notes/threads/ (1):\n- real · today (uncommitted) · next: ship it");
	});

	test("dates a thread by the newest commit touching its folder, its journal's included", async () => {
		thread("journaled", { next: "ship it", area: "none" });
		commit(NOW - 20 * DAY);
		fs.appendFileSync(path.join(folder.path, "journaled", "journal.md"), "\n## 2026-10-08\n\nLanded.\n");
		commit(NOW - 2 * DAY);
		expect(await listOf()).toBe("Open threads in notes/threads/ (1):\n- journaled · 2 days ago · next: ship it");
	});

	test("shows a short next as it is, and refuses a long or multi-sentence one, saying why", async () => {
		const limit = `${"a".repeat(99)}.`;
		const cases: [string, string][] = [
			[`next: ${limit}`, `next: ${limit}`],
			["next: ship v1.2 of the parser (see docs/parser.md)", "next: ship v1.2 of the parser (see docs/parser.md)"],
			[`next: ${"b".repeat(101)}`, "next refused: it is 101 characters"],
			["next: ship it. Then tell the owner", "next refused: it holds more than one sentence"],
			["next: ready? Ask the owner", "next refused: it holds more than one sentence"],
			["next: ship it\n  and then more", "next refused: it holds a line break"],
			["next: |\n  ship it", "next refused: it holds a line break"],
			['next: "ship it\\nthen more"', "next refused: it holds a line break"],
		];
		for (const [index, [field]] of cases.entries()) threadFile(`t${index}`, `---\n${field}\narea: none\n---\n`);
		const lines = (await listOf()).split("\n").slice(1);
		for (const [index, [, shown]] of cases.entries()) {
			const line = lines.find(l => l.startsWith(`- t${index} `)) ?? "";
			expect(`t${index}: ${line.split(" · ")[2]?.split(";")[0]}`).toBe(`t${index}: ${shown}`);
		}
		expect(lines.find(l => l.startsWith("- t3 "))).toEndWith(
			"next refused: it holds more than one sentence; keep it to one phrase of at most 100 characters, " +
				"the next milestone or what the work waits on, and move the detail to t3/journal.md",
		);
	});

	test("reads quoted front matter values, and none when there are no threads or no folder yet", async () => {
		expect(await listOf()).toBe("Open threads in notes/threads/ (0).");
		expect(await listOf({ path: path.join(project, "missing"), name: "missing" })).toBe(
			"Open threads in missing/ (0).",
		);
		threadFile("quoted", "---\nnext: \"decide: A or B\"\narea: 'RFC 3 ''Layout'''\n---\n# q\n");
		expect(await listOf()).toMatch(/· next: decide: A or B · RFC 3 'Layout'$/);
	});

	test("works for a folder inside the project's own repository, dating each thread by git", async () => {
		git(project, ["init", "-q"]);
		const docs = path.join(project, "docs", "threads");
		fs.mkdirSync(docs, { recursive: true });
		thread("committed", { next: "ship it", area: "none" }, docs);
		commit(NOW - DAY, project, ["docs"]);
		thread("edited", { next: "review it", area: "none" }, docs);
		expect((await listOf({ path: docs, name: "docs/threads" })).split("\n")).toEqual([
			"Open threads in docs/threads/ (2):",
			"- edited · today (uncommitted) · next: review it",
			"- committed · yesterday · next: ship it",
		]);
	});

	test("marks renamed and oddly named threads uncommitted, and reads CRLF files", async () => {
		thread("old", { next: "rename me", area: "none" });
		commit(NOW - DAY);
		git(notes, ["mv", "threads/old", "threads/renamed"]);
		threadFile("with space", "---\nnext: a\narea: none\n---\n");
		threadFile("crlf", "---\r\nnext: b\r\narea: none\r\n---\r\n# c\r\n");
		const [header, ...threads] = (await listOf()).split("\n");
		expect(header).toBe("Open threads in notes/threads/ (3):");
		expect(threads.toSorted()).toEqual([
			"- crlf · today (uncommitted) · next: b",
			"- renamed · today (uncommitted) · next: rename me",
			"- with space · today (uncommitted) · next: a",
		]);
	});

	test("keeps listing a thread with uncommitted changes, however old, so unsaved work stays in sight", async () => {
		thread("unsaved", { next: "commit me", area: "none" });
		commit(NOW - 30 * DAY);
		thread("unsaved", { next: "commit me now", area: "none" });
		const old = new Date((NOW - 20 * DAY) * 1000);
		for (const file of ["thread.md", "journal.md"]) fs.utimesSync(path.join(folder.path, "unsaved", file), old, old);
		expect(await listOf()).toBe(
			"Open threads in notes/threads/ (1):\n- unsaved · 2 weeks ago (uncommitted) · next: commit me now",
		);
	});
});

describe("threads_show", () => {
	test("gives thread.md whole, then the journal's end from an entry's start, saying how much is left out", async () => {
		thread("long", { next: "ship it", area: "none", questions: 1 });
		const entries = Array.from({ length: 80 }, (_, day) => `## 2026-08-${day}\n\n${"Ran the checks. ".repeat(4)}\n`);
		const journal = `# long\n\n${entries.join("\n")}`;
		fs.writeFileSync(path.join(folder.path, "long", "journal.md"), journal);
		commit(NOW - 8 * DAY);
		const outcome = await handlers().show({ name: "long" });
		const written = fs.readFileSync(path.join(folder.path, "long", "thread.md"), "utf8");
		const earlier = journalCut(journal);
		expect(earlier).toBeGreaterThan(0);
		expect(journal.slice(earlier)).toStartWith("## 2026-08-");
		expect(journal.length - earlier).toBeLessThanOrEqual(JOURNAL_END);
		expect(outcome).toMatchObject({
			ok: true,
			data: { thread: written, age: "last week", journal: { text: journal.slice(earlier), earlier } },
		});
		const [first, ...rest] = outcome.text.text.split("\n");
		expect(first).toBe(`${folder.path}/long/thread.md, changed last week:`);
		expect(rest.join("\n")).toStartWith(written.trimEnd());
		expect(outcome.text.text).toContain(
			`${folder.path}/long/journal.md, its end (${earlier} earlier characters left out; read the file for them):\n## 2026-08-`,
		);
	});

	test("cuts a journal at a line start, gives a short one whole, and says when there is none", async () => {
		expect(journalCut("short\n")).toBe(0);
		const plain = "words without entries\n".repeat(400);
		const cut = journalCut(plain);
		expect(cut).toBeGreaterThanOrEqual(plain.length - JOURNAL_END);
		expect(plain[cut - 1]).toBe("\n");
		threadFile("bare", "---\nnext: a\narea: none\n---\n");
		const bare = await handlers().show({ name: "bare" });
		expect(bare.ok && bare.text.text).toEndWith(`No ${folder.path}/bare/journal.md.`);
		thread("small", { next: "a", area: "none" });
		const small = await handlers().show({ name: "small" });
		expect(small.ok && small.text.text).toContain(`${folder.path}/small/journal.md, whole:\n# small`);
	});

	test("names each entry's session from the commit that added it, or says it is not committed", async () => {
		thread("traced", { next: "a", area: "none" });
		const journal = path.join(folder.path, "traced", "journal.md");
		git(notes, ["add", "-A"]);
		git(notes, ["commit", "-q", "--no-verify", "-m", "start"], `@${NOW - DAY} +0000`);
		fs.appendFileSync(journal, "\n## 2026-10-02\n\nRan the checks.\n");
		git(notes, ["add", "-A"]);
		const trailer = "Agent-Session: omp:11111111-aaaa";
		git(notes, ["commit", "-q", "--no-verify", "-m", `checks\n\n${trailer}`], `@${NOW} +0000`);
		// An amend in another session adds a second line.
		git(notes, [
			"commit",
			"-q",
			"--amend",
			"--no-verify",
			"-m",
			`checks\n\n${trailer}\nAgent-Session: omp:22222222-bbbb`,
		]);
		fs.appendFileSync(journal, "\n2026-10-03 still open\n\n# 2026-10-04\n\nA dated heading at the title's level.\n");
		const outcome = await handlers().show({ name: "traced" });
		const short = (rev: string) => {
			const run = spawnSync("git", ["-C", notes, "rev-parse", "--short", rev]);
			return run.stdout.toString().trim();
		};
		const full = (rev: string) => spawnSync("git", ["-C", notes, "rev-parse", rev]).stdout.toString().trim();
		expect(outcome).toMatchObject({
			ok: true,
			data: {
				journal: {
					text: fs.readFileSync(journal, "utf8"),
					unknown: null,
					entries: [
						{ heading: "## 2026-10-01", line: 3, commit: full("HEAD~1"), sessions: [] },
						{
							heading: "## 2026-10-02",
							line: 7,
							commit: full("HEAD"),
							sessions: ["omp:11111111-aaaa", "omp:22222222-bbbb"],
						},
						{ heading: "2026-10-03 still open", line: 11, commit: null, sessions: [] },
						{ heading: "# 2026-10-04", line: 13, commit: null, sessions: [] },
					],
				},
			},
		});
		expect(outcome.text.text).toEndWith(
			[
				"A dated heading at the title's level.",
				"",
				"Sessions of the journal's entries, from the commits that added them:",
				`- ## 2026-10-01 · ${short("HEAD~1")}`,
				`- ## 2026-10-02 · omp:11111111-aaaa, omp:22222222-bbbb · ${short("HEAD")}`,
				"- 2026-10-03 still open · not committed yet",
				"- # 2026-10-04 · not committed yet",
			].join("\n"),
		);
	});

	test("says every entry is not committed while git doesn't track the journal", async () => {
		thread("fresh", { next: "a", area: "none" });
		const outcome = await handlers().show({ name: "fresh" });
		expect(outcome).toMatchObject({
			data: { journal: { unknown: null, entries: [{ commit: null }] } },
		});
		expect(outcome.text.text).toEndWith("- ## 2026-10-01 · not committed yet");
	});

	test("gives the journal with one line saying why when it lies outside git", async () => {
		const outside = path.join(home, "loose");
		name("../loose");
		thread("loose", { next: "a", area: "none" }, outside);
		const outcome = await handlers().show({ name: "loose" });
		expect(outcome).toMatchObject({ ok: true, data: { journal: { entries: null } } });
		expect(outcome.text.text).toContain("Started.");
		const last = outcome.text.text.split("\n").at(-1) ?? "";
		expect(last).toStartWith("No sessions for the journal's entries: ");
		expect(last).toContain("git");
	});

	test("refuses a name that is no thread, pointing to threads_list's search", async () => {
		thread("real", { next: "a", area: "none" });
		for (const asked of ["missing", "../threads/real", "done", ".git", ""]) {
			const outcome = await handlers().show({ name: asked });
			expect(outcome).toMatchObject({ ok: false, error: "unknown-thread" });
			expect(outcome.text.text).toContain("`threads_list` with `search`");
		}
	});
});

describe("the threads folder", () => {
	test("is the one .omp/threads.json names, found from the project or any folder below it", async () => {
		fs.mkdirSync(path.join(project, "src", "deep"), { recursive: true });
		expect(await threadsFolder(io, place(path.join(project, "src", "deep")), undefined)).toEqual(folder);
		name("notes/threads/");
		expect(await threadsFolder(io, place(), undefined)).toEqual(folder);
	});

	test("is the folder setting's when one is set: the project's, the person's over it, the agent's over both", async () => {
		setting(project, "docs/threads");
		expect(await threadsFolder(io, place(), undefined)).toEqual({
			path: path.join(project, "docs", "threads"),
			name: "docs/threads",
		});
		// omp's choice kept in the project: over the project's file, relative to the project.
		expect(await threadsFolder(io, place(), { project: "repo/threads" })).toEqual({
			path: path.join(project, "repo", "threads"),
			name: "repo/threads",
		});
		setting(home, "threads/shop-api");
		const persons = { path: path.join(home, "threads", "shop-api"), name: "threads/shop-api" };
		expect(await threadsFolder(io, place(), undefined)).toEqual(persons);
		// A repo can't override the person.
		expect(await threadsFolder(io, place(), { project: "repo/threads" })).toEqual(persons);
		expect(await threadsFolder(io, place(), { person: "notes/threads" })).toEqual(folder);
		expect(await threadsFolder(io, place(), { person: "shared" })).toMatchObject({ name: "threads/shop-api" });
	});

	test("is never guessed: without either a project has none, and a .omp/threads.json naming none fails", async () => {
		fs.rmSync(path.join(project, ".omp"), { recursive: true });
		fs.mkdirSync(path.join(project, "library", "threads"), { recursive: true });
		expect(await threadsFolder(io, place(), undefined)).toBeUndefined();
		fs.mkdirSync(path.join(project, ".omp"));
		fs.writeFileSync(path.join(project, ".omp", "threads.json"), "{}");
		const failed = await threadsFolder(io, place(), undefined).then(
			() => "no error",
			(error: unknown) => String(error),
		);
		expect(failed).toContain('names no "folder"');
	});
});

const sent = (content: string) => ({ type: "custom_message", customType: THREADS_TYPE, content });
const compaction = { type: "compaction" };
const update = async (branch: { type: string; customType?: string; content?: unknown }[] = []) =>
	(await threadsUpdate(io, place(), { choice: undefined, told: toldIn(branch), now: NOW }))?.text;

describe("what the agent is told", () => {
	test("is the card at the start and once after each compaction, never because a thread changed", async () => {
		thread("waits", { next: "ask", area: "none", questions: 2 });
		commit(NOW - 3 * DAY);
		thread("stale", { next: "nothing", area: "none" });
		commit(NOW - 12 * DAY, notes, ["threads/stale"]);
		const card = await update();
		expect(card).toBe(
			"Threads in notes/threads/ keep work in progress across sessions: 1 open, 1 waiting on the user, 1 dormant, " +
				"the latest changed 3 days ago. When the user asks what is going on or what needs them, start with " +
				"`threads_list`. Before you start work, check whether a thread already covers it (`threads_list` with " +
				"`search`) and continue that thread rather than open a second one; `threads_show` reads one.",
		);
		thread("fresh", { next: "start", area: "none" });
		expect(await update([sent(card ?? "")])).toBeUndefined();
		const again = await update([sent(card ?? ""), compaction]);
		expect(again).toStartWith("Threads in notes/threads/ keep work in progress across sessions: 2 open,");
		expect(again).toContain("the latest changed today.");
		expect(await update([sent(card ?? ""), compaction, sent(again ?? "")])).toBeUndefined();
	});

	test("counts unreadable threads, pointing to threads_list for why", async () => {
		threadFile("broken", "# no front matter\n");
		expect(await update()).toStartWith(
			"Threads in notes/threads/ keep work in progress across sessions: 0 open, 0 waiting on the user, " +
				"1 unreadable (`threads_list` says why). When",
		);
	});

	test("says there are no open threads, once per compaction", async () => {
		const none = "No open threads in notes/threads/.";
		expect(await update()).toBe(none);
		expect(await update([sent(none)])).toBeUndefined();
		expect(await update([sent(none), compaction])).toBe(none);
		thread("stale", { next: "nothing", area: "none" });
		commit(NOW - 12 * DAY);
		expect(await update()).toBe(
			"No open threads in notes/threads/ (1 dormant: `threads_list` with `search` finds them).",
		);
	});

	test("says once that earlier cards no longer apply when nothing names a threads folder any more", async () => {
		fs.rmSync(path.join(project, ".omp"), { recursive: true });
		const card = "Threads in notes/threads/ keep work in progress across sessions: 1 open";
		const gone = await update([sent(card), compaction]);
		expect(gone).toStartWith("No threads folder here:");
		expect(await update([sent(card), compaction, sent(gone ?? "")])).toBeUndefined();
		expect(await update([sent(card), compaction, sent(gone ?? ""), compaction])).toBeUndefined();
		expect(await update([sent(card)])).toBeUndefined();
		expect(await update()).toBeUndefined();
	});

	test("an agent without rules gets the rule's body, front matter left out", () => {
		const rule = "---\ndescription: Threads\nalwaysApply: true\n---\n# Threads\n\nRead the skill.\n";
		expect(ruleText(rule).text).toBe("# Threads\n\nRead the skill.");
	});
});
