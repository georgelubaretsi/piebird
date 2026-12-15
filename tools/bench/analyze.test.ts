import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ask, analyze, DEFAULT_MODEL, parseOptions, usage } from "./analyze";
import { BenchError } from "./suite";

describe("parseOptions", () => {
	test("defaults and lists", () => {
		expect(parseOptions(["--only", "a.t.1,a.t.2", "--", "out"])).toEqual({
			out: "out",
			model: DEFAULT_MODEL,
			only: ["a.t.1", "a.t.2"],
			jobs: 4,
			help: false,
		});
	});
	test.each([[[]], [["a", "b"]], [["--jobs", "0", "out"]], [["--only", "a,", "out"]], [["--bogus", "out"]]])(
		"refuses %p",
		argv => {
			expect(() => parseOptions(argv)).toThrow(BenchError);
		},
	);
});

const line = (role: string, input: number) =>
	JSON.stringify({
		type: "message",
		message: { role, usage: { input, output: 2, cacheRead: 3, cacheWrite: 4, cost: { total: 0.5 } } },
	});

test("usage sums assistant messages only", () => {
	const journal = [line("assistant", 1), line("user", 100), "not json", line("assistant", 10), ""].join("\n");
	expect(usage(journal)).toEqual({ input: 11, output: 4, cacheRead: 6, cacheWrite: 8, cost: 1 });
});

test("analyze runs the pass with the model call replaced", async () => {
	const out = await mkdtemp(join(tmpdir(), "analyze-"));
	for (const id of ["a.t.1", "a.t.2"]) {
		const dir = join(out, "runs", id);
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, "meta.json"), JSON.stringify({ id, variant: "a", task: "t" }));
		await writeFile(join(dir, "prompt.txt"), "The linter is not installed here.");
	}
	const asked: string[] = [];
	const ask: Ask = async (prompt, model) => {
		asked.push(model);
		if (asked.length === 2) throw new Error("no broker");
		expect(prompt).toContain("TRAJECTORY:");
		const answer = {
			confusions: [
				{ what: "linter missing", cause: "project", evidence: "linter is not installed", where: "s1", cost: 1 },
			],
		};
		const journal = JSON.stringify({
			type: "message",
			message: { role: "assistant", usage: { input: 5, cost: { total: 0.1 } } },
		});
		return { answer: JSON.stringify(answer), journal, exitCode: 0, seconds: 1 };
	};
	const summary = await analyze({ out, model: "m", jobs: 1, help: false }, ask);
	expect(summary.runs).toBe(2);
	expect(summary.failed).toEqual(["a.t.2"]);
	expect(summary.usage.input).toBe(5);
	const first: unknown = JSON.parse(await readFile(join(out, "runs", "a.t.1", "analysis.json"), "utf8"));
	expect(first).toMatchObject({ analyzed: true, model: "m", droppedUnquoted: 0 });
	const second: unknown = JSON.parse(await readFile(join(out, "runs", "a.t.2", "analysis.json"), "utf8"));
	expect(second).toMatchObject({ analyzed: false, reason: "model call failed: no broker" });
	expect(await readFile(join(out, "confusions.md"), "utf8")).toContain("linter missing");
}, 60_000);
