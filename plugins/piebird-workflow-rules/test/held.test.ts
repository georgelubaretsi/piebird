// When a `wait` holds something back (core/held.ts), over every order in which a step's calls can end.
import { describe, expect, test } from "bun:test";
import { afterEnd, type Call, type End, holds, type Step, stepOf } from "../core/held";

const call = (id: string, name: string): Call => ({ id, name });
const end = (id: string, result: unknown = { content: [] }, isError = false): End => ({ id, result, isError });
const RUNNING = { details: { async: { state: "running", jobId: "build" } } };
const LEFT_A_JOB = { details: { backgroundJobs: [{ id: "build" }] } };
const FINISHED = { details: { async: { state: "completed", jobId: "build" } } };

function step(...calls: Call[]): Step {
	const made = stepOf(calls);
	if (made === undefined) throw new Error("no step to follow");
	return made;
}

/** Whether the step holds after each of `ends`, in order. */
function after(from: Step, ends: readonly End[]): boolean[] {
	let now = from;
	return ends.map(one => holds((now = afterEnd(now, one))));
}

function orders<T>(items: readonly T[]): T[][] {
	if (items.length === 0) return [[]];
	return items.flatMap((first, i) => orders(items.toSpliced(i, 1)).map(rest => [first, ...rest]));
}

test("a step with no wait, or nothing beside it, is not followed", () => {
	expect(stepOf([])).toBeUndefined();
	expect(stepOf([call("w", "wait")])).toBeUndefined();
	expect(stepOf([call("a", "read"), call("b", "bash")])).toBeUndefined();
});

test("in every order, a wait holds exactly from the last other end until its own", () => {
	const calls = [call("a", "read"), call("b", "bash"), call("w", "wait")];
	expect(holds(step(...calls))).toBe(false);
	for (const order of orders(["a", "b", "w"])) {
		const seen = after(
			step(...calls),
			order.map(id => end(id)),
		);
		const expected = order.map((_, i) => {
			const ended = new Set(order.slice(0, i + 1));
			return ended.has("a") && ended.has("b") && !ended.has("w");
		});
		expect({ order, seen }).toEqual({ order, seen: expected });
	}
});

test("a wait holds the calls written after it from the start until its own end, whatever they are", () => {
	for (const name of ["bash", "read", "write", "task"]) {
		const calls = step(call("a", "bash"), call("w", "wait"), call("b", name));
		expect(holds(calls)).toBe(true);
		expect(after(calls, [end("a", RUNNING), end("w"), end("b")])).toEqual([true, false, false]);
	}
	// The second `wait` holds nothing before the first has ended and what stands between them too.
	const two = step(call("v", "wait"), call("b", "bash"), call("w", "wait"));
	expect(after(two, [end("v"), end("b"), end("w")])).toEqual([false, true, false]);
});

describe("a result that leaves the agent nothing to act on is not held back", () => {
	test.each([
		["a message sent", "write", {}],
		["the todo list changed", "todo", {}],
		["subagents started", "task", {}],
		["a command gone to the background", "bash", RUNNING],
		["a cell gone to the background", "eval", RUNNING],
		["a command that left a job running", "bash", LEFT_A_JOB],
	])("%s", (_what, name, result) => {
		expect(after(step(call("a", name), call("w", "wait")), [end("a", result)])).toEqual([false]);
	});
});

describe("a result the agent can act on is held back", () => {
	test.each([
		["a command that finished", "bash", FINISHED],
		["no details", "read", undefined],
		["details of no known shape", "read", { details: { async: "running", backgroundJobs: 2 } }],
		["an empty list of jobs", "bash", { details: { backgroundJobs: [] } }],
	])("%s", (_what, name, result) => {
		expect(after(step(call("a", name), call("w", "wait")), [end("a", result)])).toEqual([true]);
	});

	test.each(["write", "todo", "task", "bash"])("a failed %s", name => {
		expect(after(step(call("a", name), call("w", "wait")), [end("a", RUNNING, true)])).toEqual([true]);
	});

	test("one result among acknowledgements", () => {
		const calls = [call("a", "read"), call("b", "write"), call("w", "wait")];
		for (const order of orders(["a", "b"])) {
			const ends = order.map(id => end(id));
			expect(after(step(...calls), ends)).toEqual([false, true]);
		}
	});
});

test("a call inside another call changes nothing", () => {
	const calls = [call("a", "eval"), call("w", "wait")];
	expect(after(step(...calls), [end("inner", {}, true), end("a")])).toEqual([false, true]);
});
