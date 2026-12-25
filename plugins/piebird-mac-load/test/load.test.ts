// Who loads the Mac (core/load.ts), from output in the form macOS's `ps` and `ioreg` print.
import { describe, expect, test } from "bun:test";
import {
	cpuSeconds,
	gpuUse,
	ownerOf,
	type Process,
	processes,
	type Signals,
	strains,
	tags,
	usage,
	byAgents,
	graphicsSeconds,
	memoryUse,
	withRest,
} from "../core/load";

const calm: Signals = { busy: 3, cores: 16, pressure: 1, swap: 0, gpu: 10 };

describe("when a look is recorded", () => {
	test.each([
		["a calm Mac", {}, []],
		["a big build the Mac copes with", { busy: 13 }, []],
		["a full processor", { busy: 15.5 }, ["processor"]],
		["macOS warning about memory", { pressure: 2 }, ["memory"]],
		["a full graphics chip", { gpu: 95 }, ["graphics"]],
		["a Mac that doesn't tell its graphics use", { gpu: undefined }, []],
		["everything at once", { busy: 16, pressure: 4, gpu: 100 }, ["processor", "memory", "graphics"]],
	] as const)("%s", (_name, change, expected) => {
		expect(strains({ ...calm, ...change })).toEqual([...expected]);
	});
});

describe("ps", () => {
	test.each([
		["0:01.50", 1.5],
		["12:03.25", 723.25],
		["1:02:03.00", 3723],
		["2-01:00:00.00", 176_400],
	])("processor time %s", (time, seconds) => expect(cpuSeconds(time)).toBe(seconds));

	test("a name with spaces is kept whole, its folder and lines that are no process left out", () => {
		const all = processes(
			"  10     1   0:01.00  2048 /Applications/Brave Browser.app/Contents/MacOS/Brave Browser\n\nps: a warning\n",
		);
		expect([...all.values()]).toEqual([
			{ pid: 10, parent: 1, seconds: 1, finished: 0, memory: 2_097_152, graphics: 0, name: "Brave Browser" },
		]);
	});
});

// 100 is omp; 200 its shell, 201 the shell's build; 300 a program whose parent has ended, 301 its child;
// 400 the person's own editor.
const tree = (time: string) =>
	processes(
		[
			`100 1 ${time} 1000 omp`,
			`200 100 ${time} 10 /bin/zsh`,
			`201 200 ${time} 500 /nix/store/x/bin/cargo`,
			`300 1 ${time} 700 node`,
			`301 300 ${time} 50 esbuild`,
			`400 1 ${time} 900 Editor`,
		].join("\n"),
	);
const omps = new Set([100]);

describe("whose a program is", () => {
	const tagged = tags("300 node server.js PATH=/bin OMP_BASH_SESSION=01a2-x@100 HOME=/h\n400 Editor HOME=/h\n");
	test.each([
		["omp itself", 100, { kind: "omp" }],
		["a shell's child", 201, { kind: "agent", omp: 100 }],
		["one whose parent has ended, by its environment", 300, { kind: "agent", omp: 100 }],
		["that one's child", 301, { kind: "agent", omp: 100 }],
		["the person's own", 400, { kind: "other" }],
		["one that has gone", 999, { kind: "other" }],
	] as const)("%s", (_name, pid, owner) => expect(ownerOf(pid, tree("0:00.00"), omps, tagged)).toEqual(owner));

	test("a loop of parents ends", () => {
		expect(ownerOf(1, processes("1 2 0:00.00 1 a\n2 1 0:00.00 1 b"), omps, new Map())).toEqual({ kind: "other" });
	});
});

const owner = (all: ReadonlyMap<number, Process>) => (pid: number) => ownerOf(pid, all, omps, new Map([[300, 100]]));

describe("who used what", () => {
	test("every core used is counted once, under agents, omp or the rest", () => {
		const after = tree("0:10.00");
		const got = usage(tree("0:00.00"), after, 5, owner(after));
		expect(got.cores).toEqual({ agents: 8, omp: 2, other: 2 });
		expect(got.programs.map(p => p.name)).toEqual(["node", "cargo", "esbuild", "zsh"]);
	});

	test("programs of one name in one session are one entry", () => {
		const after = processes("100 1 0:00.00 1 omp\n201 100 0:05.00 10 rustc\n202 100 0:10.00 20 rustc");
		expect(usage(new Map(), after, 5, owner(after)).programs).toEqual([
			{ name: "rustc", omp: 100, cores: 3, graphics: 0, memory: 30_720, count: 2 },
		]);
	});

	test("a number taken over by a new process counts that one's time only", () => {
		const after = processes("100 1 0:00.00 1 omp\n201 100 0:01.00 1 cargo");
		const before = processes("201 1 9:00.00 1 something");
		expect(usage(before, after, 1, owner(after)).programs[0]?.cores).toBe(1);
	});
});

test("the busiest graphics chip counts, and none is no reading", () => {
	expect(gpuUse('"PerformanceStatistics" = {"Device Utilization %"=12,"x"=1}\n{"Device Utilization %"=94}')).toBe(94);
	expect(gpuUse("")).toBeUndefined();
});

describe("whether agents had a part in it", () => {
	const none = { agents: 0, omp: 0, other: 0 };
	const calmUse = { cores: none, graphics: none, memory: none };
	test.each([
		["agents use most of a full processor", ["processor"], { cores: { agents: 12, omp: 1, other: 3 } }, true],
		["the person's own build fills it", ["processor"], { cores: { agents: 1, omp: 1, other: 14 } }, false],
		["exactly a quarter", ["processor"], { cores: { agents: 4, omp: 2, other: 10 } }, true],
		[
			"the person's browser fills the graphics chip",
			["graphics"],
			{ graphics: { agents: 0, omp: 0, other: 90 } },
			false,
		],
		["nothing says who draws", ["graphics"], {}, false],
		[
			"agents fill the processor while the person's browser draws",
			["processor", "graphics"],
			{ cores: { agents: 15, omp: 0, other: 1 }, graphics: { agents: 0, omp: 0, other: 90 } },
			true,
		],
		["memory is short", ["memory"], {}, true],
	] as const)("%s", (_name, short, used, expected) => {
		expect(byAgents(short, { ...calmUse, ...used })).toBe(expected);
	});
});

test("a process's graphics time is summed over its windows, in whatever order ioreg lists them", () => {
	const ioreg = [
		'+-o Client  <class X>\n  "IOUserClientCreator" = "pid 7, Chrome"\n  "AppUsage" = ({"accumulatedGPUTime"=1000000000},{"accumulatedGPUTime"=500000000})',
		'+-o Client  <class X>\n  "AppUsage" = ({"accumulatedGPUTime"=2000000000})\n  "IOUserClientCreator" = "pid 7, Chrome"',
		'+-o Client  <class X>\n  "IOUserClientCreator" = "pid 8, Dock"',
	].join("\n");
	expect([...graphicsSeconds(ioreg)]).toEqual([
		[7, 3.5],
		[8, 0],
	]);
});

test.each([
	[
		"both",
		"2\ntotal = 5120.00M  used = 3586.50M  free = 1533.50M  (encrypted)\n",
		{ pressure: 2, swap: 3_760_717_824 },
	],
	["none used", "1\ntotal = 0.00M  used = 0.00M  free = 0.00M  (encrypted)\n", { pressure: 1, swap: 0 }],
	["sysctl failed", "", { pressure: 1, swap: undefined }],
])("memory pressure and swap: %s", (_name, sysctl, expected) => expect(memoryUse(sysctl)).toEqual(expected));

/**
 * A session's programs coming and going by chance, one second at a time, as macOS counts them: what
 * ends hands its time, and what it was handed, to its parent. `lanes` programs are always busy.
 */
class Workers {
	readonly #running = new Map<number, Process>();
	#next = 1000;
	#state: number;
	constructor(
		readonly lanes: number,
		seed: number,
	) {
		this.#state = seed;
		this.#start(100, 1, "omp");
		this.#start(200, 100, "make");
	}
	#chance(one: number): boolean {
		this.#state = (Math.imul(this.#state, 1664525) + 1013904223) | 0;
		return (this.#state >>> 8) % one === 0;
	}
	#start(pid: number, parent: number, name: string): void {
		this.#running.set(pid, { pid, parent, name, seconds: 0, finished: 0, memory: 0, graphics: 0 });
	}
	#end(pid: number): void {
		for (const p of this.#running.values()) if (p.parent === pid) this.#end(p.pid);
		const p = this.#running.get(pid);
		const parent = this.#running.get(p?.parent ?? 0);
		this.#running.delete(pid);
		if (p === undefined || parent === undefined) return;
		this.#running.set(parent.pid, { ...parent, finished: parent.finished + p.seconds + p.finished });
	}
	/** One second: workers under `make`, under a `cc` of its, or started by omp itself, each on a core of its own. */
	second(): void {
		for (const p of this.#running.values()) if (p.pid >= 1000 && this.#chance(3)) this.#end(p.pid);
		let busy = [...this.#running.values()].filter(p => p.name === "worker");
		while (busy.length < this.lanes) {
			const parent = this.#chance(3) ? 100 : 200;
			const pid = this.#next++;
			if (this.#chance(2)) this.#start(pid, parent, "worker");
			else {
				this.#start(pid, parent, "cc");
				this.#start(this.#next++, pid, "worker");
			}
			busy = [...this.#running.values()].filter(p => p.name === "worker");
		}
		for (const p of busy) this.#running.set(p.pid, { ...p, seconds: p.seconds + 1 });
	}
	look(): ReadonlyMap<number, Process> {
		return new Map(this.#running);
	}
}

test("every second of workers that come and go is counted once, whoever they end up with", () => {
	for (let seed = 1; seed <= 50; seed++) {
		const workers = new Workers(6, seed);
		let before = workers.look();
		for (let look = 0; look < 20; look++) {
			for (let s = 0; s < 5; s++) workers.second();
			const after = workers.look();
			const { cores, programs } = usage(before, after, 5, pid => ownerOf(pid, after, omps, new Map()));
			expect(cores.agents).toBeCloseTo(6);
			expect(cores.omp).toBe(0);
			expect(programs.reduce((sum, p) => sum + p.cores, 0)).toBeCloseTo(6);
			before = after;
		}
	}
});

test("cores nothing accounts for are everything else's, not the agents'", () => {
	const after = processes("100 1 0:00.00 1 omp\n201 100 0:20.00 1 cargo\n400 1 0:05.00 1 Editor");
	const used = usage(new Map(), after, 5, owner(after));
	expect(withRest(used, 15).cores).toEqual({ agents: 4, omp: 0, other: 11 });
	expect(withRest(used, 4).cores).toEqual({ agents: 4, omp: 0, other: 1 });
});
