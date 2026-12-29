// What a test reads back after omp ran: the recorder's log, subagents' journal headers as omp
// wrote them, and the daemon omp started in the profile's own OMP_DAEMON_DIR, which it stops.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Recorded } from "./recorder";
import { parseAs } from "../../../../tools/e2e/json";

export const SESSION_KEY = "ai.omp/sessionID";
export const ROOT_KEY = "ai.omp/rootSessionID";

/** Every call the recorder servers got, in order. */
export function recorded(log: string): Recorded[] {
	return readFileSync(log, "utf8")
		.split("\n")
		.filter(line => line !== "")
		.map(line => parseAs<Recorded>(line));
}

/** The one call whose `text` argument is `text`; throws when there is none or more than one. */
export function callWith(log: string, text: string): Recorded {
	const found = recorded(log).filter(call => call.args.text === text);
	if (found.length !== 1) throw new Error(`expected one call with text ${text}, got ${found.length}`);
	return found[0];
}

/**
 * Waits until `there` says so, looking again every 50 ms for up to 20 s: what the tests wait for is
 * a file another process writes, with no event to await.
 */
async function until(there: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 20_000;
	while (!there()) {
		if (Date.now() > deadline) throw new Error(`no ${what} within 20 s`);
		await Bun.sleep(50);
	}
}

/** Waits until a call with `text` is in the log. */
export function untilRecorded(log: string, text: string): Promise<void> {
	return until(() => recorded(log).some(call => call.args.text === text), `call with text ${text}`);
}

/** Waits until the file is there. */
export function untilThere(file: string): Promise<void> {
	return until(() => existsSync(file), file);
}

/** The ids a call carried, absent keys as undefined. */
export function idsOf(call: Recorded): { session: unknown; root: unknown } {
	return { session: call.args[SESSION_KEY], root: call.args[ROOT_KEY] };
}

/**
 * The session id in the header of the subagent journal, under a main journal's folder (subagents
 * of subagents nest one folder deeper), whose transcript holds `marker`.
 */
export function subagentIdWith(mainFile: string, marker: string): string {
	const folder = mainFile.replace(/\.jsonl$/, "");
	const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".jsonl"));
	const ids = files
		.map(name => readFileSync(join(folder, name), "utf8"))
		.filter(text => text.includes(marker))
		.map(text => text.split("\n").map(line => parseAs<{ type?: string; id?: string } | null>(line || "null")))
		.map(entries => entries.find(entry => entry?.type === "session")?.id);
	if (ids.length !== 1 || ids[0] === undefined)
		throw new Error(`expected one subagent journal with ${marker}, got ${ids.length}`);
	return ids[0];
}

/** The process holding the daemon's single-instance lock (daemon/paths.ts daemonLockPath), if any. */
export function daemonPid(daemonDir: string): number | undefined {
	const lock = join(daemonDir, "daemon.lock");
	if (!existsSync(lock)) return undefined;
	const lsof = Bun.which("lsof") ?? "/usr/sbin/lsof";
	const out = Bun.spawnSync([lsof, "-t", lock], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
	const pid = Number.parseInt(out.split("\n")[0] ?? "", 10);
	return Number.isInteger(pid) ? pid : undefined;
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** Stops the profile's daemon (and with it the MCP servers it hosts): SIGTERM, then SIGKILL after `ms`. */
export async function stopDaemon(daemonDir: string, ms = 5_000): Promise<void> {
	const pid = daemonPid(daemonDir);
	if (pid === undefined) return;
	process.kill(pid, "SIGTERM");
	const deadline = Date.now() + ms;
	while (alive(pid) && Date.now() < deadline) await Bun.sleep(50);
	if (alive(pid)) process.kill(pid, "SIGKILL");
}
