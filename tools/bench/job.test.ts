import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { concatJournals, runSteps } from "./job";
import type { Suite } from "./suite";

const roots: string[] = [];
afterEach(async () => {
	await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function tree(files: Record<string, string>): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "bench-journal-"));
	roots.push(root);
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	}
	return root;
}

test("joins every journal under the folder, subagents' included, in path order", async () => {
	const root = await tree({
		"b-project/2.jsonl": "b2\n",
		"a-project/1.jsonl": "a1\n",
		"a-project/1/sub/agent.jsonl": "sub\n",
		"a-project/notes.txt": "not a journal\n",
		"A-upper/0.jsonl": "upper\n",
	});
	expect(await concatJournals(root)).toBe("upper\na1\nsub\nb2\n");
});

test("ends a journal's last line so the next journal's first line stays apart", async () => {
	const root = await tree({ "p/1.jsonl": '{"a":1}', "p/2.jsonl": '{"b":2}\n', "p/3.jsonl": "" });
	expect(await concatJournals(root)).toBe('{"a":1}\n{"b":2}\n');
});

test("leaves out the journals asked to skip: those an earlier step wrote", async () => {
	const root = await tree({ "p/1.jsonl": "first\n", "p/2.jsonl": "second\n", "p/2/sub/a.jsonl": "sub\n" });
	expect(await concatJournals(root, new Set(["p/1.jsonl"]))).toBe("second\nsub\n");
});

test("no sessions folder, no journal", async () => {
	expect(await concatJournals(join(tmpdir(), "bench-journal-missing", "sessions"))).toBe("");
});

// A stand-in for `omp -p`: writes a session journal naming its prompt (the last argument),
// prints the prompt back as its answer, and fails when the prompt says "fail".
const FAKE_OMP = `#!/bin/sh
for a; do last="$a"; done
dir="$HOME/.omp/agent/sessions/p"
mkdir -p "$dir"
n=$(ls "$dir" | wc -l | tr -d ' ')
printf '{"type":"message","message":{"role":"user","content":"%s"}}\\n' "$last" > "$dir/$n.jsonl"
echo "answer: $last"
case "$last" in *fail*) exit 1 ;; esac
`;

async function steps(prompts: string[]) {
	const root = await tree({ "bin/omp": FAKE_OMP, "home/.keep": "", "project/.keep": "", "run/.keep": "" });
	await Bun.$`chmod +x ${join(root, "bin/omp")}`;
	const env = { PATH: `${join(root, "bin")}:${process.env.PATH ?? ""}`, HOME: join(root, "home") };
	const suite: Suite = {
		description: "steps",
		plugin: "demo",
		project: { module: "demo.ts", export: "files", name: "demo", commit: "Demo" },
		agent: "omp",
		model: "m",
		thinking: "low",
		repeats: 1,
		concurrency: 1,
		timeoutMinutes: 1,
		guide: "rules/x.md",
		variants: {},
		tasks: {},
	};
	const places = { cwd: join(root, "project"), dir: join(root, "run"), home: join(root, "home") };
	const outcome = await runSteps(suite, prompts, env, places);
	const read = (path: string) => readFile(join(places.dir, path), "utf8");
	return { outcome, read, dir: places.dir };
}

test("each step gets its own prompt, journal and answer; the run gets the last answer and every journal", async () => {
	const { outcome, read } = await steps(["first task", "second task"]);
	expect(outcome.exitCode).toBe(0);
	expect(await read("steps/1/prompt.txt")).toBe("first task");
	expect(await read("steps/2/prompt.txt")).toBe("second task");
	expect(await read("steps/1/journal.jsonl")).toContain("first task");
	expect(await read("steps/2/journal.jsonl")).not.toContain("first task");
	expect(await read("steps/2/final.txt")).toBe("answer: second task\n");
	expect(await read("final.txt")).toBe("answer: second task\n");
	const journal = await read("journal.jsonl");
	expect(journal.indexOf("first task")).toBeLessThan(journal.indexOf("second task"));
});

test("a failing step ends the run there", async () => {
	const { outcome, read, dir } = await steps(["please fail", "never run"]);
	expect(outcome.exitCode).toBe(1);
	expect(await read("final.txt")).toBe("answer: please fail\n");
	expect(await stat(join(dir, "steps/2")).catch(() => undefined)).toBeUndefined();
});
