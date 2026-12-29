// piebird-sessions's session ids on MCP calls, end to end in the pinned omp (19.7.0) in RPC mode:
// a scripted model makes the calls, recorder MCP servers write down what reaches them, and every
// expected id comes from omp itself (get_state, subagent journal headers). Run twice: MCP servers
// hosted by omp's daemon (`mcp.shared: true`, a private OMP_DAEMON_DIR) and in the session's own
// process (`mcp.shared: false`). A second extension, loaded after piebird-sessions, stands in for
// one that rewrites a call's input.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FakeModel, Plan } from "../../../tools/e2e/fake-model";
import type { Frame } from "../../../tools/e2e/rpc";
import type { RecorderProfile } from "./e2e/profile";
import { planText, startFakeModel } from "../../../tools/e2e/fake-model";
import { isRecord } from "../../../tools/e2e/json";
import { ompCommand } from "../../../tools/e2e/profile";
import { Rpc } from "../../../tools/e2e/rpc";
import {
	callWith,
	idsOf,
	recorded,
	ROOT_KEY,
	SESSION_KEY,
	stopDaemon,
	subagentIdWith,
	untilRecorded,
	untilThere,
} from "./e2e/harness";
import { EXTENSION, makeRecorderProfile, OTHER_EXTENSION, PLUGIN } from "./e2e/profile";

// Each step waits on omp turns, a subagent or a compaction; a step's own waits time out at 30 s.
setDefaultTimeout(60_000);

const note = (text: string, extra: Record<string, unknown> = {}) => ({
	tool: "mcp__recorder_note",
	args: { text, ...extra },
});

/** Every ai.omp/* key a call carried. */
const ompKeys = (args: Record<string, unknown>) => Object.keys(args).filter(key => key.startsWith("ai.omp/"));

function toolEnd(frames: readonly Frame[], toolName: string): Frame {
	const end = frames.find(f => f.type === "tool_execution_end" && f.toolName === toolName);
	if (end === undefined) throw new Error(`no tool_execution_end for ${toolName}`);
	return end;
}

function resultText(end: Frame): string {
	const content: unknown[] = isRecord(end.result) && Array.isArray(end.result.content) ? end.result.content : [];
	return content.map(part => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("");
}

const warnings = (frames: readonly Frame[]) =>
	frames.filter(f => f.type === "extension_ui_request" && f.method === "notify" && f.notifyType === "warning");

describe.each([
	["daemon", true],
	["in-process", false],
])("MCP session ids, servers hosted %s", (_label, shared) => {
	let model: FakeModel;
	let profile: RecorderProfile;
	let rpc: Rpc;
	let first: { sessionId: string; sessionFile: string };
	const run = (plan: Plan) => rpc.prompt(planText(plan));

	beforeAll(async () => {
		model = startFakeModel();
		profile = makeRecorderProfile(model.baseUrl, shared);
		rpc = new Rpc(PLUGIN, profile, [EXTENSION, OTHER_EXTENSION]);
		await rpc.waitFor(f => f.type === "ready");
		first = await rpc.state();
	});

	afterAll(async () => {
		await rpc?.close();
		if (profile !== undefined) {
			await stopDaemon(profile.daemonDir);
			rmSync(dirname(profile.home), { recursive: true, force: true });
		}
		model?.stop();
	});

	test("a direct call carries the session's ids over the model's own; other servers get none; a closed schema is refused", async () => {
		const frames = await run([
			note("direct"),
			note("forged", { [SESSION_KEY]: "forged", [ROOT_KEY]: "forged" }),
			{ tool: "mcp__bystander_note", args: { text: "bystander" } },
			{ tool: "mcp__recorder_strict", args: { text: "strict" } },
		]);
		const id = first.sessionId;
		expect(idsOf(callWith(profile.log, "direct"))).toEqual({ session: id, root: id });
		expect(idsOf(callWith(profile.log, "forged"))).toEqual({ session: id, root: id });
		expect(ompKeys(callWith(profile.log, "bystander").args)).toEqual([]);
		expect(recorded(profile.log).filter(call => call.tool === "strict")).toEqual([]);
		const strict = toolEnd(frames, "mcp__recorder_strict");
		expect(strict.isError).toBe(true);
		expect(resultText(strict)).toStartWith("Not sent:");
	});

	test("the servers ran where mcp.shared puts them: the pinned CLI's daemon, or the omp process", () => {
		const [, cli] = ompCommand(PLUGIN);
		for (const call of recorded(profile.log)) {
			if (shared) {
				expect(call.ppid).not.toBe(rpc.pid);
				expect(call.parent).toContain(cli);
				expect(call.parent).toContain("__omp_worker_daemon");
			} else {
				expect(call.ppid).toBe(rpc.pid);
			}
		}
	});

	test("calls as a bash tool command and through eval's tool bridge carry the ids", async () => {
		await run([
			{ tool: "bash", args: { command: "mcp__recorder_note --text via-bash" } },
			{ tool: "eval", args: { language: "js", code: "return await tool.mcp__recorder_note({ text: 'via-eval' })" } },
		]);
		const id = first.sessionId;
		expect(idsOf(callWith(profile.log, "via-bash"))).toEqual({ session: id, root: id });
		expect(idsOf(callWith(profile.log, "via-eval"))).toEqual({ session: id, root: id });
	});

	test("a subagent and its own subagent send their own id with the top-level session's", async () => {
		await run([{ task: [note("sub"), { task: [note("subsub")] }] }]);
		const root = first.sessionId;
		const sub = subagentIdWith(first.sessionFile, '"text":"sub"');
		const subsub = subagentIdWith(first.sessionFile, '"text":"subsub"');
		expect(new Set([sub, subsub, root]).size).toBe(3);
		expect(idsOf(callWith(profile.log, "sub"))).toEqual({ session: sub, root });
		expect(idsOf(callWith(profile.log, "subsub"))).toEqual({ session: subsub, root });
	});

	test("another extension's later input wins, and the person is warned", async () => {
		const frames = await run([note("other-strip"), note("other-alter")]);
		expect(ompKeys(callWith(profile.log, "other-strip").args)).toEqual([]);
		expect(idsOf(callWith(profile.log, "other-alter"))).toEqual({ session: "altered", root: "altered" });
		const warned = warnings(frames).map(f => String(f.message));
		expect(warned).toHaveLength(2);
		for (const message of warned) expect(message).toStartWith("piebird-sessions:");
	});

	test("the ids follow the session through new_session, fork, compact and a switch back", async () => {
		const ids: string[] = [];
		const step = async (command: string, fields: Record<string, unknown>, text: string) => {
			await rpc.request(command, fields, 60_000);
			const { sessionId } = await rpc.state();
			ids.push(sessionId);
			await run([note(text)]);
			expect(idsOf(callWith(profile.log, text))).toEqual({ session: sessionId, root: sessionId });
		};
		await step("new_session", {}, "after-new");
		await step("fork", {}, "after-fork");
		await step("compact", {}, "after-compact");
		await step("switch_session", { sessionPath: first.sessionFile }, "after-switch");
		expect(ids[0]).not.toBe(first.sessionId);
		expect(ids[1]).not.toBe(ids[0]);
		expect(ids[3]).toBe(first.sessionId);
		await run([{ task: [note("sub-after-switch")] }]);
		const sub = subagentIdWith(first.sessionFile, '"text":"sub-after-switch"');
		expect(idsOf(callWith(profile.log, "sub-after-switch"))).toEqual({ session: sub, root: first.sessionId });
	});

	// new_session and switch_session cancel the session's running subagents (agent-session.ts
	// #cancelOwnAsyncJobs), so only a fork leaves one running under a new top-level session.
	test("a subagent still running when the main session forks sends the fork's id as the root", async () => {
		const before = await rpc.state();
		// The subagent says it runs, then waits for the gate, which the test writes once the main session
		// has moved on. A subagent that starts only after the fork is the fork's own: its journal is there.
		const running = join(profile.project, "running");
		const gate = join(profile.project, "gate");
		const command = `touch ${running}; until [ -f ${gate} ]; do sleep 0.05; done`;
		const { settled } = await rpc.yielded(planText([{ task: [{ tool: "bash", args: { command } }, note("late")] }]));
		expect(settled).toBe(false);
		await untilThere(running);
		await rpc.request("fork");
		const after = await rpc.state();
		expect(after.sessionId).not.toBe(before.sessionId);
		writeFileSync(gate, "");
		await untilRecorded(profile.log, "late");
		await rpc.waitFor(f => f.type === "session_settled", rpc.frames.length - 1);
		const sub = subagentIdWith(before.sessionFile, '"text":"late"');
		expect(idsOf(callWith(profile.log, "late"))).toEqual({ session: sub, root: after.sessionId });
	});

	// The removal tripwire for the interim: Renovate's bump of the pinned omp fails here once omp
	// sends the ids in _meta itself.
	test("omp itself still puts no session ids in a call's _meta", () => {
		const calls = recorded(profile.log);
		expect(calls.length).toBeGreaterThan(0);
		const inMeta = calls.filter(call => call.meta !== null && (SESSION_KEY in call.meta || ROOT_KEY in call.meta));
		if (inMeta.length > 0) {
			throw new Error(
				"omp now sends the session ids in _meta itself (omp #21927): remove piebird-sessions' interim (src/mcp-session.ts) and tell servers to read _meta",
			);
		}
	});
});
