// Ends a `wait` that holds back other calls' results (core/held.ts), in omp: a message delivered
// as an aside ends a running `wait` and no other tool, and tells the agent why.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { afterEnd, holds, type Step, stepOf } from "../core/held";
import { model } from "../core/model.gen";

/**
 * How long a `wait` may hold results: ending one costs the agent a turn, and most waits written
 * beside other calls end by themselves within this.
 */
const HOLD_MS = 20_000;

export function endHeldWaits(pi: ExtensionAPI, holdMs = HOLD_MS): void {
	let step: Step | undefined;
	let timer: Timer | undefined;

	const forget = () => {
		step = undefined;
		clearTimeout(timer);
		timer = undefined;
	};
	const follow = (next: Step, ctx: ExtensionContext) => {
		if (!holds(next)) forget();
		step = next;
		if (!holds(next)) return;
		// omp's own timer: an error in it is reported, where one in a plain timer ends omp.
		timer ??= ctx.setTimeout(() => {
			forget();
			pi.sendMessage(
				{ customType: "piebird-held-wait", content: model.text("wait-ended").text, display: true },
				{ deliverAs: "aside" },
			);
		}, holdMs);
	};

	// Awaited before the message's calls start, so no call ends before its step is known.
	pi.on("assistant_message", (event, ctx) => {
		forget();
		const next = stepOf(
			event.message.content.flatMap(part => (part.type === "toolCall" ? [{ id: part.id, name: part.name }] : [])),
		);
		if (next !== undefined) follow(next, ctx);
		return undefined;
	});
	pi.on("tool_execution_end", (event, ctx) => {
		if (step === undefined) return;
		follow(afterEnd(step, { id: event.toolCallId, result: event.result, isError: event.isError }), ctx);
	});
	// A step cut short, by the person or an error, need not end each of its calls.
	pi.on("turn_end", forget);
	pi.on("agent_end", forget);
}
