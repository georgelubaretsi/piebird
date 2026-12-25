// What ends up in the record (src/recorder.ts), on a Mac whose load the test sets.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { post } from "../src/notices";
import { type Entry, type Mac, RECORD_BYTES, Recorder, type Session } from "../src/recorder";

const SECRET = "token-in-an-argument";
let folder: string;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "mac-load-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const session = (pid: number): Session => ({ pid, session: `s${pid}`, title: `Work ${pid}` });

/**
 * A Mac of 10 cores on which session 100's `cargo` uses `busy` of them and the process `drawing`
 * uses `gpu` percent of the graphics chip, and which counts the tools run on it.
 */
class FakeMac implements Mac {
	busy = 1;
	gpu = 5;
	drawing = 400;
	broken = false;
	ran: string[] = [];
	#time = Date.now();
	#used = 0;
	#all = 0;
	#drawn = 0;
	step(): void {
		this.#time += 5_000;
		this.#all += 50;
		this.#used += this.busy * 5;
		this.#drawn += (this.gpu / 100) * 5e9;
	}
	cpu(): { busy: number; all: number; cores: number } {
		return { busy: this.#used, all: this.#all, cores: 10 };
	}
	counted(): undefined {
		return undefined;
	}
	now(): number {
		return this.#time;
	}
	async run(argv: readonly string[]): Promise<string | undefined> {
		this.ran.push(argv.join(" "));
		if (this.broken) return undefined;
		if (argv[0]?.endsWith("sysctl")) return "1\ntotal = 5120.00M  used = 3586.50M  free = 1533.50M  (encrypted)\n";
		if (argv.includes("AGXDeviceUserClient"))
			return `+-o Client\n  "IOUserClientCreator" = "pid ${this.drawing}, x"\n  "AppUsage" = ({"accumulatedGPUTime"=${this.#drawn}})\n`;
		if (argv[0]?.endsWith("ioreg")) return `"Device Utilization %"=${this.gpu}`;
		if (argv[1] === "-Eww") return `300 node --key ${SECRET} OMP_BASH_SESSION=x@100`;
		const time = `${Math.floor(this.#used / 60)}:${(this.#used % 60).toFixed(2)}`;
		return `100 1 0:01.00 10 omp\n201 100 ${time} 2048 /x/cargo\n300 1 0:00.00 1 node\n400 1 0:00.00 1 Editor`;
	}
}

/** Lets time pass and has each session look, `times` times. */
async function looks(mac: FakeMac, times: number, ...recorders: [Recorder, Session][]): Promise<void> {
	for (let i = 0; i < times; i++) {
		mac.step();
		for (const [recorder, me] of recorders) await recorder.look(me);
	}
}

const entries = async (): Promise<Entry[]> =>
	existsSync(join(folder, "record.jsonl"))
		? (await readFile(join(folder, "record.jsonl"), "utf8"))
				.trim()
				.split("\n")
				.map((line): unknown => JSON.parse(line))
				.filter(isEntry)
		: [];

function isEntry(value: unknown): value is Entry {
	return typeof value === "object" && value !== null && "programs" in value;
}

describe("the record", () => {
	test("a Mac that copes leaves none, and its processes are never listed", async () => {
		const mac = new FakeMac();
		await looks(mac, 5, [new Recorder(folder, mac), session(100)]);
		expect(await entries()).toEqual([]);
		expect(mac.ran.filter(c => c.startsWith("/bin/ps"))).toEqual([]);
	});

	test("the person's own program filling the graphics chip leaves none", async () => {
		const mac = new FakeMac();
		mac.gpu = 95;
		await looks(mac, 5, [new Recorder(folder, mac), session(100)]);
		expect(await entries()).toEqual([]);
	});

	test("an agent's program filling the graphics chip is named first, though its parent has ended", async () => {
		const mac = new FakeMac();
		mac.gpu = 90;
		mac.drawing = 300;
		await looks(mac, 4, [new Recorder(folder, mac), session(100)]);
		const [entry] = await entries();
		expect(entry).toMatchObject({ strains: ["graphics"], gpu: 90 });
		expect(entry?.programs[0]).toMatchObject({ name: "node", session: "s100" });
		expect(entry?.programs[0]?.graphics).toBeCloseTo(90);
	});

	test("a full processor names the program, its session and how much it used", async () => {
		const mac = new FakeMac();
		const one: [Recorder, Session] = [new Recorder(folder, mac), session(100)];
		await looks(mac, 1, one);
		mac.busy = 10;
		await looks(mac, 3, one);
		const got = await entries();
		expect(got).toHaveLength(2);
		expect(got[0]).toMatchObject({ seconds: 5, strains: ["processor"], busy: 10, cores: 10 });
		expect(got[0]?.programs[0]).toMatchObject({ name: "cargo", session: "s100", title: "Work 100", cores: 10 });
	});

	test("no argument or environment gets into it", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		await looks(mac, 4, [new Recorder(folder, mac), session(100)]);
		expect(mac.ran.some(c => c.includes("-Eww"))).toBe(true);
		expect(await readFile(join(folder, "record.jsonl"), "utf8")).not.toContain(SECRET);
	});

	test("macOS's tools failing leaves no entry and no error", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		mac.broken = true;
		await looks(mac, 3, [new Recorder(folder, mac), session(100)]);
		expect(await entries()).toEqual([]);
	});

	test("past its size it starts anew and keeps the one before", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		await writeFile(join(folder, "record.jsonl"), "x".repeat(RECORD_BYTES + 1));
		await looks(mac, 3, [new Recorder(folder, mac), session(100)]);
		expect((await entries()).length).toBe(1);
		expect((await readFile(join(folder, "record.1.jsonl"), "utf8")).length).toBe(RECORD_BYTES + 1);
	});
});

describe("which session watches", () => {
	test("one of several, and the next one once it has left", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		const first: [Recorder, Session] = [new Recorder(folder, mac), session(100)];
		const second: [Recorder, Session] = [new Recorder(folder, mac), session(150)];
		await looks(mac, 4, first, second);
		const together = (await entries()).length;
		expect(together).toBe(2);
		await first[0].leave(100);
		await looks(mac, 3, second);
		expect((await entries()).length).toBeGreaterThan(together);
	});

	test("one that crashed without leaving is passed over", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		await looks(mac, 1, [new Recorder(folder, mac), session(100)]);
		await looks(mac, 16, [new Recorder(folder, mac), session(150)]);
		expect((await entries()).length).toBeGreaterThan(0);
		expect(await readdir(join(folder, "sessions"))).toEqual(["150.json"]);
	});
});

describe("an overload that lasts", () => {
	test("is told to the session whose programs cause it, by the one that watches, and to no other", async () => {
		const mac = new FakeMac();
		mac.busy = 10;
		const watching = new Recorder(folder, mac);
		const building = new Recorder(folder, mac);
		const heard: string[] = [];
		for (let i = 0; i < 30; i++) {
			mac.step();
			if ((await watching.look(session(90))) !== undefined) heard.push("watching");
			const notice = await building.look(session(100));
			if (notice !== undefined) heard.push(`${notice.parts[0]?.name} after ${notice.seconds}`);
		}
		expect(new Set(heard.map(h => h.split(" ")[0]))).toEqual(new Set(["cargo"]));
		expect(heard[0]).toBe("cargo after 120");
	});

	test("one left while its session was held up is dropped once it is old", async () => {
		const mac = new FakeMac();
		await post(folder, {
			omp: 100,
			at: mac.now() - 31_000,
			seconds: 130,
			cores: 10,
			parts: [{ name: "cargo", strain: "processor", used: 9 }],
		});
		expect(await new Recorder(folder, mac).look(session(100))).toBeUndefined();
	});
});
