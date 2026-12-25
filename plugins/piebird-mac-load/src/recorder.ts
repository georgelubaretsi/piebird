// Records what loads the Mac while it struggles. Every main session's omp registers itself, and the
// one with the lowest process id watches for all of them, so the Mac is looked at once however many
// sessions are open. While it copes, a look reads three numbers; processes are listed only when not.
// An overload that lasts leaves a notice for the session that uses the most (notices.ts).
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	byAgents,
	type Counted,
	gpuUse,
	graphicsSeconds,
	memoryUse,
	ownerOf,
	type Process,
	processes,
	type Signals,
	type Strain,
	strains,
	tags,
	type Usage,
	usage,
	withRest,
} from "../core/load";
import { type Notice, Overload } from "../core/overload";
import { collect, post } from "./notices";

/** The time between two looks. */
export const LOOK_MS = 5_000;
/** A session not heard from for this long is gone; long enough for one held up by the load itself. */
const GONE_MS = 60_000;
/** Past this size the record starts anew, and the one before is kept: a day of overload each, so weeks of use. */
export const RECORD_BYTES = 25_000_000;
/** The programs named in one entry. */
const NAMED = 8;

/** The processor's time so far over all cores, and how much of it they were busy, in one unit. */
export interface CpuTime {
	readonly busy: number;
	readonly all: number;
	readonly cores: number;
}

/** What the recorder needs of the Mac; `run` gives a program's output, undefined when it failed. */
export interface Mac {
	cpu(): CpuTime;
	run(argv: readonly string[]): Promise<string | undefined>;
	/** macOS's own figures for a process of this user's; undefined for another's or one that has gone. */
	counted(pid: number): Counted | undefined;
	now(): number;
}

export interface Session {
	readonly pid: number;
	readonly session: string;
	readonly title: string | undefined;
}

/** A session as its file has it, with when it was last heard from. */
interface Heard extends Session {
	readonly at: number;
}

function isHeard(value: unknown): value is Heard {
	return (
		typeof value === "object" && value !== null && "pid" in value && "at" in value && typeof value.at === "number"
	);
}

/** One line of the record. */
export interface Entry extends Signals {
	readonly at: string;
	/** The seconds it covers. */
	readonly seconds: number;
	readonly strains: readonly Strain[];
	readonly used: Omit<Usage, "programs">;
	readonly programs: readonly (Usage["programs"][number] & { readonly session?: string; readonly title?: string })[];
}

interface Look {
	readonly at: number;
	readonly cpu: CpuTime;
	/** The processes, when the Mac was struggling. */
	readonly all: ReadonlyMap<number, Process> | undefined;
}

export class Recorder {
	#last: Look | undefined;
	#busy = false;
	readonly #overload = new Overload();
	readonly #sessions: string;
	readonly record: string;

	constructor(
		readonly folder: string,
		readonly mac: Mac,
	) {
		this.#sessions = join(folder, "sessions");
		this.record = join(folder, "record.jsonl");
	}

	/**
	 * Registers `me` and, when it is the one that watches, looks at the Mac. A look still running is
	 * left to finish. Returns the notice left for `me`, if any.
	 */
	async look(me: Session): Promise<Notice | undefined> {
		if (this.#busy) return undefined;
		this.#busy = true;
		try {
			await mkdir(this.#sessions, { recursive: true, mode: 0o700 });
			const heard: Heard = { ...me, at: this.mac.now() };
			await writeFile(join(this.#sessions, `${me.pid}.json`), JSON.stringify(heard), { mode: 0o600 });
			const open = await this.#open();
			if (Math.min(...open.keys()) === me.pid) await this.#watch(open);
			else this.#last = undefined;
			return await collect(this.folder, me.pid, this.mac.now());
		} finally {
			this.#busy = false;
		}
	}

	/** Takes `pid` off the register, so another session watches from its next look on. */
	async leave(pid: number): Promise<void> {
		await rm(join(this.#sessions, `${pid}.json`), { force: true });
	}

	/** The sessions heard from lately; the files of the others go. */
	async #open(): Promise<Map<number, Session>> {
		const open = new Map<number, Session>();
		for (const file of await readdir(this.#sessions)) {
			const path = join(this.#sessions, file);
			let heard: unknown;
			try {
				heard = JSON.parse(await readFile(path, "utf8"));
			} catch {
				continue; // Gone, or being written, by its own session: the next look reads it.
			}
			if (isHeard(heard) && this.mac.now() - heard.at <= GONE_MS) open.set(heard.pid, heard);
			else await rm(path, { force: true });
		}
		return open;
	}

	/** The Mac's signals now, the processor's since `before`. */
	async #signals(before: CpuTime, cpu: CpuTime): Promise<Signals> {
		const [pressure, graphics] = await Promise.all([
			this.mac.run(["/usr/sbin/sysctl", "-n", "kern.memorystatus_vm_pressure_level", "vm.swapusage"]),
			this.mac.run(["/usr/sbin/ioreg", "-r", "-d", "1", "-c", "IOAccelerator", "-w", "0"]),
		]);
		return {
			busy: ((cpu.busy - before.busy) / (cpu.all - before.all)) * cpu.cores,
			cores: cpu.cores,
			...memoryUse(pressure ?? ""),
			gpu: gpuUse(graphics ?? ""),
		};
	}

	async #watch(open: ReadonlyMap<number, Session>): Promise<void> {
		const before = this.#last;
		const at = this.mac.now();
		const cpu = this.mac.cpu();
		this.#last = { at, cpu, all: undefined };
		if (before === undefined || cpu.all <= before.cpu.all) return;
		const signals = await this.#signals(before.cpu, cpu);
		const short = strains(signals);
		if (short.length === 0) return;
		const [ps, clients] = await Promise.all([
			this.mac.run(["/bin/ps", "-axo", "pid=,ppid=,time=,rss=,comm="]),
			this.mac.run(["/usr/sbin/ioreg", "-r", "-c", "AGXDeviceUserClient", "-l", "-w", "0"]),
		]);
		const all = processes(ps ?? "", graphicsSeconds(clients ?? ""), pid => this.mac.counted(pid));
		if (all.size === 0) return;
		this.#last = { at, cpu, all };
		// Who uses what shows between two lists, so a strain shorter than one look isn't recorded.
		if (before.all === undefined) return;
		const seconds = (at - before.at) / 1000;
		const found = withRest(await this.#usage(before.all, all, seconds, open), signals.busy);
		const { programs, ...used } = found;
		if (!byAgents(short, used)) return;
		await this.#write({
			at: new Date(at).toISOString(),
			seconds,
			strains: short,
			...signals,
			used,
			programs: programs.slice(0, NAMED).map(p => {
				const by = open.get(p.omp);
				return { ...p, session: by?.session, title: by?.title };
			}),
		});
		const notice = this.#overload.add({ at, seconds, strains: short, cores: cpu.cores, usage: found });
		// A session opened before the plugin was installed has nobody to read a notice.
		if (notice !== undefined && open.has(notice.omp)) await post(this.folder, notice);
	}

	async #usage(
		before: ReadonlyMap<number, Process>,
		all: ReadonlyMap<number, Process>,
		seconds: number,
		open: ReadonlyMap<number, Session>,
	): Promise<Usage> {
		// Sessions opened before the plugin was installed aren't registered; their omp shows by its name.
		const omps = new Set([...open.keys(), ...[...all.values()].filter(p => p.name === "omp").map(p => p.pid)]);
		// A program whose parent has ended belongs to launchd (1): its environment still names its omp.
		const orphans = [...all.values()].filter(p => p.parent === 1 && !omps.has(p.pid)).map(p => p.pid);
		const environments =
			orphans.length === 0
				? ""
				: await this.mac.run(["/bin/ps", "-Eww", "-o", "pid=,command=", "-p", orphans.join(",")]);
		const tagged = tags(environments ?? "");
		return usage(before, all, seconds, pid => ownerOf(pid, all, omps, tagged));
	}

	async #write(entry: Entry): Promise<void> {
		const size = await stat(this.record).then(
			s => s.size,
			() => 0,
		);
		if (size > RECORD_BYTES) await rename(this.record, join(this.folder, "record.1.jsonl"));
		await appendFile(this.record, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
	}
}
