// Tells a session's main agent that its programs overload the Mac, and the person which session it
// is, when the setting asks for it.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { join } from "node:path";
import { type Notice, told } from "../core/overload";
import { declared } from "../core/settings.gen";
import { bunIo } from "../kit/bun/io";
import { agentChoices, readSettings } from "../kit/core/settings";
import { ompPlace } from "../kit/omp/io";
import { ompChoices } from "../kit/omp/settings";

const PLUGIN = "piebird-mac-load";
const SETTING = "tell";
/** A session is told at most this often: the person may have said to let it run. */
const AGAIN_MS = 3_600_000;

/** Whether the person wants the main agent told, in a session working where `ctx` does. */
async function wanted(ctx: ExtensionContext): Promise<boolean> {
	const { person, project } = ompChoices(PLUGIN, ctx.cwd);
	const { values } = await readSettings(bunIo(), ompPlace(ctx, join(import.meta.dir, "..")), {
		plugin: PLUGIN,
		declared,
		...agentChoices(SETTING, { person: person[SETTING], project: project[SETTING] }),
	});
	return values[SETTING]?.value === "main";
}

/** Sends the main agent the message; an idle one takes a turn for it. */
export function tellMain(pi: Pick<ExtensionAPI, "sendMessage">, notice: Notice): void {
	pi.sendMessage(
		{ customType: PLUGIN, content: told(notice), display: true },
		{ deliverAs: "aside", triggerTurn: true },
	);
}

/** A macOS notification; the text is an argument of the script, never part of it. */
export function notification(title: string | undefined): string[] {
	const words = `${title ?? "An omp session"}: its programs are using most of the Mac. The agent will ask you what to do.`;
	return [
		"/usr/bin/osascript",
		"-e",
		"on run argv",
		"-e",
		'display notification (item 1 of argv) with title "Your Mac is overloaded"',
		"-e",
		"end run",
		words,
	];
}

/** Tells about one overload at a time. */
export function teller(
	pi: Pick<ExtensionAPI, "sendMessage">,
	mac: { run(argv: readonly string[]): Promise<unknown>; now(): number },
	asked: (ctx: ExtensionContext) => Promise<boolean> = wanted,
): (notice: Notice, ctx: ExtensionContext) => Promise<void> {
	let last: number | undefined;
	return async (notice, ctx) => {
		if (last !== undefined && mac.now() - last < AGAIN_MS) return;
		if (!(await asked(ctx))) return;
		last = mac.now();
		tellMain(pi, notice);
		await mac.run(notification(ctx.sessionManager.getSessionName()));
	};
}
