// When an overload is told, to whom and in which words (core/overload.ts).
import { describe, expect, test } from "bun:test";
import type { Share, Strain } from "../core/load";
import { type Notice, Overload, type Strained, told } from "../core/overload";

const share = (omp: number, name: string, use: Partial<Share>): Share => ({
	omp,
	name,
	cores: 0,
	graphics: 0,
	memory: 0,
	count: 1,
	...use,
});

/** A look at `at` seconds on 16 cores: agents' `programs`, and the person's own use. */
function look(
	at: number,
	programs: readonly Share[],
	{ strains = ["processor"], other = {} }: { strains?: readonly Strain[]; other?: Partial<Share> } = {},
): Strained {
	const split = (of: "cores" | "graphics" | "memory") => ({
		agents: programs.reduce((sum, p) => sum + p[of], 0),
		omp: 0,
		other: other[of] ?? 0,
	});
	const usage = { programs, cores: split("cores"), graphics: split("graphics"), memory: split("memory") };
	return { at: at * 1000, seconds: 5, strains, cores: 16, usage };
}

/** The first notice in looks 5 seconds apart, and the second it came at. */
function first(
	until: number,
	at: (second: number) => Strained | undefined,
): { second: number; notice: Notice } | undefined {
	const overload = new Overload();
	for (let second = 5; second <= until; second += 5) {
		const next = at(second);
		const notice = next === undefined ? undefined : overload.add(next);
		if (notice !== undefined) return { second, notice };
	}
	return undefined;
}

const build = [share(100, "cargo", { cores: 13 }), share(100, "zsh", { cores: 0.1 })];

describe("when", () => {
	test("after two minutes, not before", () => {
		expect(first(600, s => look(s, build))?.second).toBe(120);
	});

	test("a build shorter than that is never told", () => {
		expect(first(600, s => (s % 200 < 110 ? look(s, build) : undefined))).toBeUndefined();
	});

	test("one look that copes in between doesn't start it anew", () => {
		expect(first(600, s => (s === 60 ? undefined : look(s, build)))?.second).toBe(120);
	});

	test("never when the person's own programs use most of it", () => {
		expect(first(600, s => look(s, [share(100, "cargo", { cores: 6 })], { other: { cores: 9 } }))).toBeUndefined();
	});

	test("never for a full graphics chip on which agents draw nothing, whatever else they run", () => {
		const other = { graphics: 90 };
		expect(
			first(600, s => look(s, [share(100, "node", { cores: 1 })], { strains: ["graphics"], other })),
		).toBeUndefined();
	});
});

describe("who", () => {
	test("the session that uses the most in all, not the one with the biggest program", () => {
		const programs = [
			share(100, "cargo", { cores: 6 }),
			share(200, "rustc", { cores: 4 }),
			share(200, "ld", { cores: 4 }),
		];
		expect(first(120, s => look(s, programs))?.notice).toMatchObject({ omp: 200, seconds: 120, cores: 16 });
	});

	test("the one that used most over the two minutes, not in the last look", () => {
		expect(first(120, s => look(s, s < 115 ? build : [share(200, "node", { cores: 16 })]))?.notice.omp).toBe(100);
	});

	test("only what is short counts: memory a session holds isn't held against it when the processor is full", () => {
		const programs = [share(100, "cargo", { cores: 13 }), share(200, "java", { cores: 1, memory: 60e9 })];
		expect(first(120, s => look(s, programs))?.notice.omp).toBe(100);
	});
});

const notice = (parts: Notice["parts"], seconds = 130): Notice => ({ omp: 1, at: 0, seconds, cores: 16, parts });

describe("the words", () => {
	test.each([
		[
			"a build, its shell too small to name",
			[
				{ name: "cargo", strain: "processor", used: 13.2 },
				{ name: "zsh", strain: "processor", used: 0.1 },
			],
			"this one uses the most: `cargo` 13 of 16 cores.",
		],
		[
			"a small first program is still named",
			[{ name: "node", strain: "processor", used: 0.3 }],
			"`node` 1 of 16 cores.",
		],
		[
			"the graphics chip",
			[{ name: "Chromium Helper", strain: "graphics", used: 71.6 }],
			"`Chromium Helper` 72% of the graphics chip.",
		],
		["memory", [{ name: "java", strain: "memory", used: 41.4e9 }], "`java` 41 GB of memory."],
		[
			"two kinds at once",
			[
				{ name: "cargo", strain: "processor", used: 12 },
				{ name: "node", strain: "memory", used: 30e9 },
			],
			"`cargo` 12 of 16 cores, `node` 30 GB of memory.",
		],
	] as const)("%s", (_name, parts, words) => expect(told(notice(parts))).toContain(words));

	test.each([
		[120, "for 2 minutes."],
		[119, "for a minute."],
		[3700, "for 61 minutes."],
	])("after %i seconds", (seconds, words) => {
		expect(told(notice([{ name: "x", strain: "processor", used: 9 }], seconds))).toContain(words);
	});
});
