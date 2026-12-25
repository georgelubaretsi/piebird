// A `wait` that holds back results, end to end in the pinned omp in RPC mode: a scripted model
// makes the calls, and a job that runs until a file is there gives the `wait` something to wait for.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type FakeModel, type Move, type Plan, planText, startFakeModel } from "../../../tools/e2e/fake-model";
import { isRecord } from "../../../tools/e2e/json";
import { makeProfile, type Profile } from "../../../tools/e2e/profile";
import { type Frame, Rpc } from "../../../tools/e2e/rpc";
import { model as text } from "../core/model.gen";

setDefaultTimeout(60_000);

const PLUGIN = join(import.meta.dir, "..");
const bash = (command: string): Move => ({ tool: "bash", args: { command } });
/** Starts a job that ends once the file `name` is there. */
const jobUntil = (name: string) => bash(`until [ -e ${name} ]; do sleep 0.1; done &`);
const WAIT: Move = { tool: "wait", args: {} };

let model: FakeModel;
let profile: Profile;
let rpc: Rpc;

beforeAll(async () => {
	model = startFakeModel();
	profile = makeProfile(model.baseUrl, "task:\n  maxRecursionDepth: 2\n");
	rpc = new Rpc(PLUGIN, profile, [join(import.meta.dir, "e2e/quick.ts")]);
	await rpc.waitFor(f => f.type === "ready");
});

afterAll(async () => {
	await rpc?.close();
	model?.stop();
	if (profile !== undefined) rmSync(profile.root, { recursive: true, force: true });
});

function resultText(frame: Frame): string {
	const content: unknown[] = isRecord(frame.result) && Array.isArray(frame.result.content) ? frame.result.content : [];
	return content.map(part => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("");
}

/** What each `wait` and each command of the plan said, in order, and how many messages told the agent one was ended. */
async function run(plan: Plan): Promise<{ waits: string[]; ran: string[]; told: number }> {
	const frames = await rpc.prompt(planText(plan));
	const waits = frames.filter(f => f.type === "tool_execution_end" && f.toolName === "wait").map(resultText);
	const ran = frames.filter(f => f.type === "tool_execution_end" && f.toolName === "bash").map(resultText);
	const told = frames.filter(
		f => f.type === "message_end" && isRecord(f.message) && f.message.content === text.text("wait-ended").text,
	).length;
	return { waits, ran, told };
}

test("a wait beside a finished call ends, the agent is told, and its next wait gets the job", async () => {
	const { waits, told } = await run([
		jobUntil("one"),
		{ together: [bash("echo found"), WAIT] },
		bash("touch one"),
		WAIT,
	]);
	expect(told).toBe(1);
	expect(waits[0]).toContain("interrupted");
	expect(waits[1]).toContain("Completed");
});

test("wherever the wait stands among the calls", async () => {
	const found = bash("echo found");
	const orders = [
		[WAIT, found],
		[found, WAIT, found],
	];
	for (const [n, together] of orders.entries()) {
		const { waits, ran, told } = await run([jobUntil(`place${n}`), { together }, bash(`touch place${n}`), WAIT]);
		expect(told).toBe(1);
		expect(ran.filter(said => said.includes("found"))).toHaveLength(together.length - 1);
		expect(waits[0]).toContain("interrupted");
		expect(waits[1]).toContain("Completed");
	}
});

test("a wait beside a failed call ends", async () => {
	const { waits, told } = await run([jobUntil("two"), { together: [bash("exit 3"), WAIT] }, bash("touch two"), WAIT]);
	expect(told).toBe(1);
	expect(waits[1]).toContain("Completed");
});

test("a wait beside the start of the job it is for, or by itself, goes on until the job ends", async () => {
	const job = bash("sleep 1 &");
	for (const plan of [[{ together: [job, WAIT] }], [job, WAIT]] satisfies Plan[]) {
		const { waits, told } = await run(plan);
		expect(told).toBe(0);
		expect(waits).toHaveLength(1);
		expect(waits[0]).toContain("Completed");
	}
});

test("the wait goes on while another call of the step runs, and that call is left to finish", async () => {
	const slow = bash("sleep 1; echo slow > slow.txt");
	const { waits, told } = await run([
		jobUntil("three"),
		{ together: [bash("echo found"), slow, WAIT] },
		bash("touch three"),
		WAIT,
	]);
	expect(told).toBe(1);
	expect(await Bun.file(join(profile.project, "slow.txt")).text()).toBe("slow\n");
	expect(waits[1]).toContain("Completed");
});

test("in a subagent too, whose parent's own wait goes on", async () => {
	const nested: Plan = [jobUntil("four"), { together: [bash("echo found"), WAIT] }, bash("touch four"), WAIT];
	// A first `wait` gives up after a few seconds by itself: the later ones are for a slow machine.
	const { waits, told } = await run([{ task: nested }, WAIT, WAIT, WAIT]);
	expect(told).toBe(0);
	expect(waits.some(said => said.includes("Completed"))).toBe(true);
	// A subagent's journal is in a folder named as its parent's.
	const sessions = join(profile.home, ".omp/agent/sessions");
	const journals = [...new Bun.Glob("*/*/*.jsonl").scanSync({ cwd: sessions })];
	const texts = await Promise.all(journals.map(name => Bun.file(join(sessions, name)).text()));
	const message = JSON.stringify(text.text("wait-ended").text);
	expect(texts.filter(body => body.includes(message))).toHaveLength(1);
});
