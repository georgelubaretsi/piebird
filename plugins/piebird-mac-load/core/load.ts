// What loads the Mac, and which agent session started it: read from what macOS's own tools print.

/** One look at the whole Mac. */
export interface Signals {
	/** Processor cores in use, of `cores`, since the look before. */
	readonly busy: number;
	readonly cores: number;
	/** macOS's own word on memory: 1 normal, 2 warning, 4 critical. */
	readonly pressure: number;
	/** Memory moved out to the disk, in bytes; undefined where the Mac doesn't say. */
	readonly swap: number | undefined;
	/** The graphics chip's use in percent; undefined where the Mac doesn't say. */
	readonly gpu: number | undefined;
}

export type Strain = "processor" | "memory" | "graphics";

/**
 * From where on a look is recorded: low on purpose, as the record is what later limits are chosen
 * from. `share` is the part of what is short that agents' programs must use.
 */
export const RECORDED = { processor: 0.85, pressure: 2, gpu: 80, share: 0.25 } as const;

/** What the Mac is short of in this look. */
export function strains(now: Signals): Strain[] {
	const found: Strain[] = [];
	if (now.busy >= now.cores * RECORDED.processor) found.push("processor");
	if (now.pressure >= RECORDED.pressure) found.push("memory");
	if (now.gpu !== undefined && now.gpu >= RECORDED.gpu) found.push("graphics");
	return found;
}

export interface Process {
	readonly pid: number;
	readonly parent: number;
	/** Processor time it used itself so far, in seconds. */
	readonly seconds: number;
	/** Processor time of the programs it started that have ended, and of theirs, in seconds. */
	readonly finished: number;
	/** Memory in bytes. */
	readonly memory: number;
	/** The program's name, without its folder; never its arguments, which can hold secrets. */
	readonly name: string;
	/** Time on the graphics chip so far, in seconds. */
	readonly graphics: number;
}

/** What macOS itself says of a process of this user's; `ps` says less of it, and rougher. */
export type Counted = Pick<Process, "seconds" | "finished" | "memory">;

/** `ps`'s processor time, `[days-][hours:]minutes:seconds.hundredths`, in seconds. */
export function cpuSeconds(time: string): number {
	const dash = time.indexOf("-");
	const days = dash === -1 ? 0 : Number(time.slice(0, dash));
	return (
		time
			.slice(dash + 1)
			.split(":")
			.reduce((sum, part) => sum * 60 + Number(part), 0) +
		days * 86_400
	);
}

/**
 * The processes in `ps -axo pid=,ppid=,time=,rss=,comm=`; a line that isn't one is left out.
 * `counted` gives macOS's own figures for one, where it has them.
 */
export function processes(
	ps: string,
	graphics: ReadonlyMap<number, number> = new Map(),
	counted: (pid: number) => Counted | undefined = () => undefined,
): Map<number, Process> {
	const found = new Map<number, Process>();
	for (const line of ps.split("\n")) {
		const m = /^\s*(\d+)\s+(\d+)\s+([\d:.-]+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
		if (m === null) continue;
		const [, number, parent, time = "", rss, command = ""] = m;
		const pid = Number(number);
		found.set(pid, {
			pid,
			parent: Number(parent),
			...(counted(pid) ?? { seconds: cpuSeconds(time), finished: 0, memory: Number(rss) * 1024 }),
			graphics: graphics.get(pid) ?? 0,
			name: command.slice(command.lastIndexOf("/") + 1),
		});
	}
	return found;
}

/** Who a process belongs to: the omp process whose session started it, omp itself, or anyone else. */
export type Owner = { readonly kind: "agent"; readonly omp: number } | { readonly kind: "omp" | "other" };

/**
 * The owner of `pid`. `tagged` names the omp process for those whose environment does, which
 * finds a program whose parent has ended.
 */
export function ownerOf(
	pid: number,
	all: ReadonlyMap<number, Process>,
	omps: ReadonlySet<number>,
	tagged: ReadonlyMap<number, number>,
): Owner {
	if (omps.has(pid)) return { kind: "omp" };
	const seen = new Set<number>();
	for (let at: number | undefined = pid; at !== undefined && !seen.has(at); at = all.get(at)?.parent) {
		if (omps.has(at)) return { kind: "agent", omp: at };
		const tag = tagged.get(at);
		if (tag !== undefined) return { kind: "agent", omp: tag };
		seen.add(at);
	}
	return { kind: "other" };
}

/** The omp process each program's environment names (`OMP_BASH_SESSION=<session>@<pid>`), from `ps -Eww -o pid=,command=`. */
export function tags(ps: string): Map<number, number> {
	const found = new Map<number, number>();
	for (const line of ps.split("\n")) {
		const pid = /^\s*(\d+)\s/.exec(line)?.[1];
		const omp = / OMP_BASH_SESSION=\S*@(\d+)(?=\s|$)/.exec(line)?.[1];
		if (pid !== undefined && omp !== undefined) found.set(Number(pid), Number(omp));
	}
	return found;
}

/** What one name of program takes in one session. */
export interface Share {
	readonly name: string;
	/** The omp process it was started from. */
	readonly omp: number;
	readonly cores: number;
	/** How much of the time the graphics chip worked for it, in percent. */
	readonly graphics: number;
	readonly memory: number;
	readonly count: number;
}

export interface Usage {
	/** Agents' programs, the ones that use most first. */
	readonly programs: readonly Share[];
	/** Cores used by agents' programs, by omp itself and by everything else; the same for the rest. */
	readonly cores: Split;
	readonly graphics: Split;
	readonly memory: Split;
}

/** One amount, by who used it. */
interface Split {
	readonly agents: number;
	readonly omp: number;
	readonly other: number;
}

/** Who used what between two looks `elapsed` seconds apart. A process seen only once counts its time from its start. */
export function usage(
	before: ReadonlyMap<number, Process>,
	after: ReadonlyMap<number, Process>,
	elapsed: number,
	owner: (pid: number) => Owner,
): Usage {
	const cores = { agents: 0, omp: 0, other: 0 };
	const graphics = { agents: 0, omp: 0, other: 0 };
	const memory = { agents: 0, omp: 0, other: 0 };
	const shares = new Map<string, Share>();
	const counted = alreadyCounted(before, after);
	const add = (omp: number, name: string, use: Omit<Share, "omp" | "name">): void => {
		const key = `${omp} ${name}`;
		const share = shares.get(key) ?? { name, omp, cores: 0, graphics: 0, memory: 0, count: 0 };
		shares.set(key, {
			...share,
			cores: share.cores + use.cores,
			graphics: share.graphics + use.graphics,
			memory: share.memory + use.memory,
			count: share.count + use.count,
		});
	};
	for (const p of after.values()) {
		const { own, ended, drew } = since(before.get(p.pid), p, counted.get(p.pid) ?? 0, elapsed);
		const by = owner(p.pid);
		const group = by.kind === "agent" ? "agents" : by.kind;
		cores[group] += own;
		// What omp started is the agent's, though omp is who it was handed back to.
		cores[by.kind === "omp" ? "agents" : group] += ended;
		graphics[group] += drew;
		memory[group] += p.memory;
		if (by.kind === "agent") add(by.omp, p.name, { cores: own + ended, graphics: drew, memory: p.memory, count: 1 });
		if (by.kind === "omp" && ended > 0) add(p.pid, ENDED, { cores: ended, graphics: 0, memory: 0, count: 0 });
	}
	// A core, a tenth of the graphics chip and 10 GB of memory weigh the same.
	const weight = (s: Share): number => s.cores + s.graphics / 10 + s.memory / 10e9;
	const programs = [...shares.values()].toSorted((a, b) => weight(b) - weight(a));
	return { programs, cores, graphics, memory };
}

/**
 * What `now` used since `last`: cores of its own, cores of the programs handed to it that ended,
 * less what earlier looks `counted` of them, and percent of the graphics chip.
 */
function since(
	last: Process | undefined,
	now: Process,
	counted: number,
	elapsed: number,
): { readonly own: number; readonly ended: number; readonly drew: number } {
	const was = last !== undefined && isSame(last, now) ? last : { seconds: 0, finished: 0, graphics: 0 };
	return {
		own: (now.seconds - was.seconds) / elapsed,
		ended: Math.max(0, now.finished - was.finished - counted) / elapsed,
		// A program that closes a window takes that window's time with it.
		drew: (Math.max(0, now.graphics - was.graphics) / elapsed) * 100,
	};
}

/** The name in the record for programs omp itself started that ended between two looks. */
const ENDED = "short commands";

/** Whether `now` is still the process `was`: less time than before, and the number belongs to another. */
function isSame(was: Process, now: Process | undefined): boolean {
	return now !== undefined && now.seconds >= was.seconds;
}

/**
 * The time of ended programs that an earlier look counted, by the process it was handed to: the
 * nearest one above them that still runs. The rest of what that one got is new.
 */
function alreadyCounted(
	before: ReadonlyMap<number, Process>,
	after: ReadonlyMap<number, Process>,
): ReadonlyMap<number, number> {
	const counted = new Map<number, number>();
	const gone = (pid: number): boolean => {
		const was = before.get(pid);
		return was !== undefined && !isSame(was, after.get(pid));
	};
	for (const p of before.values()) {
		if (!gone(p.pid)) continue;
		const seen = new Set([p.pid]);
		let above = p.parent;
		while (gone(above) && !seen.has(above)) {
			seen.add(above);
			above = before.get(above)?.parent ?? 0;
		}
		counted.set(above, (counted.get(above) ?? 0) + p.seconds + p.finished);
	}
	return counted;
}

/**
 * `used` with the cores nothing accounts for under everything else: macOS gives no figures for the
 * ended programs of other users, the system's own among them.
 */
export function withRest(used: Usage, busy: number): Usage {
	const { agents, omp, other } = used.cores;
	return { ...used, cores: { agents, omp, other: Math.max(other, busy - agents - omp) } };
}

/** Whether agents' programs have a real part in a strain. Short memory always counts: ending anything would help. */
export function byAgents(short: readonly Strain[], used: Omit<Usage, "programs">): boolean {
	return short.some(strain => {
		if (strain === "memory") return true;
		const { agents, omp, other } = strain === "processor" ? used.cores : used.graphics;
		return agents > 0 && agents >= (agents + omp + other) * RECORDED.share;
	});
}

/** The graphics chip's use in percent, from `ioreg -r -d 1 -c IOAccelerator`. */
export function gpuUse(ioreg: string): number | undefined {
	const found = [...ioreg.matchAll(/"Device Utilization %"=(\d+)/g)].map(m => Number(m[1]));
	return found.length === 0 ? undefined : Math.max(...found);
}

/** Each process's time on the graphics chip so far, in seconds, from `ioreg -r -c AGXDeviceUserClient -l`. */
export function graphicsSeconds(ioreg: string): Map<number, number> {
	const found = new Map<number, number>();
	for (const client of ioreg.split("+-o ")) {
		const pid = /"IOUserClientCreator" = "pid (\d+),/.exec(client)?.[1];
		if (pid === undefined) continue;
		let seconds = found.get(Number(pid)) ?? 0;
		for (const [, time] of client.matchAll(/"accumulatedGPUTime"=(\d+)/g)) seconds += Number(time) / 1e9;
		found.set(Number(pid), seconds);
	}
	return found;
}

/** Memory pressure and swap, from `sysctl -n kern.memorystatus_vm_pressure_level vm.swapusage`; normal when it fails. */
export function memoryUse(sysctl: string): Pick<Signals, "pressure" | "swap"> {
	const megabytes = /used = ([\d.]+)M/.exec(sysctl)?.[1];
	return {
		pressure: Number.parseInt(sysctl, 10) || 1,
		swap: megabytes === undefined ? undefined : Math.round(Number(megabytes) * 1_048_576),
	};
}
