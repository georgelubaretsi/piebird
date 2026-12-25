// The plugin in omp, on a Mac: main sessions keep the record (recorder.ts), and tell their agent
// about a lasting overload when the setting asks for it (tell.ts).
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { thisMac } from "./mac";
import { LOOK_MS, Recorder } from "./recorder";
import { teller } from "./tell";

export default function (pi: ExtensionAPI): void {
	pi.setLabel("Piebird Mac load");
	if (process.platform !== "darwin") return;
	const recorder = new Recorder(join(homedir(), ".local", "state", "piebird", "mac-load"), thisMac);
	const tell = teller(pi, thisMac);
	let watching = false;
	// Said once per run of failures: a look comes every few seconds.
	let failing = false;

	const look = async (ctx: ExtensionContext): Promise<void> => {
		try {
			const notice = await recorder.look({
				pid: process.pid,
				session: ctx.sessionManager.getSessionId(),
				title: ctx.sessionManager.getSessionName(),
			});
			if (notice !== undefined) await tell(notice, ctx);
			failing = false;
		} catch (error) {
			if (!failing) pi.logger.warn("piebird-mac-load: the record can't be kept", { error: String(error) });
			failing = true;
		}
	};

	pi.on("session_start", (_event, ctx) => {
		// Subagents run in their main session's process, which watches for them and is the one told.
		if (ctx.agent.kind !== "main" || watching) return;
		watching = true;
		ctx.setInterval(() => void look(ctx), LOOK_MS);
	});
	pi.on("session_shutdown", async () => {
		if (!watching) return;
		watching = false;
		await recorder.leave(process.pid);
	});
}
