// The Mac this omp runs on, as the recorder sees it.
import { dlopen, FFIType, ptr } from "bun:ffi";
import { cpus } from "node:os";
import type { Counted } from "../core/load";
import type { Mac } from "./recorder";

/** How long one of macOS's tools may take before the look goes on without it. */
const TOOL_MS = 4_000;

/**
 * macOS's figures for one process, the time of its ended children among them, which no tool of
 * macOS's prints. `struct rusage_info_v1` of <sys/resource.h>, as 64-bit words: 2 and 3 its own
 * user and system time, 9 its memory as Activity Monitor counts it, 12 and 13 its ended children's
 * times. Times are in the clock's ticks.
 */
function counter(): (pid: number) => Counted | undefined {
	const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
		proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
		mach_timebase_info: { args: [FFIType.ptr], returns: FFIType.i32 },
	});
	const base = new Uint32Array(2);
	symbols.mach_timebase_info(ptr(base));
	const tick = (base[0] ?? 1) / (base[1] ?? 1) / 1e9;
	const words = new BigUint64Array(32);
	return pid => {
		// Not this user's, or gone.
		if (symbols.proc_pid_rusage(pid, 1, ptr(words)) !== 0) return undefined;
		const at = (word: number): number => Number(words[word]);
		return { seconds: (at(2) + at(3)) * tick, finished: (at(12) + at(13)) * tick, memory: at(9) };
	};
}

let count: ((pid: number) => Counted | undefined) | undefined;

export const thisMac: Mac = {
	counted(pid) {
		count ??= counter();
		return count(pid);
	},
	cpu() {
		const cores = cpus();
		let busy = 0;
		let all = 0;
		for (const { times } of cores) {
			const working = times.user + times.nice + times.sys + times.irq;
			busy += working;
			all += working + times.idle;
		}
		return { busy, all, cores: cores.length };
	},
	async run(argv) {
		const child = Bun.spawn([...argv], { stdout: "pipe", stderr: "ignore", stdin: "ignore", timeout: TOOL_MS });
		const text = await new Response(child.stdout).text();
		return (await child.exited) === 0 ? text : undefined;
	},
	now: Date.now,
};
