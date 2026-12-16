// A second extension, loaded after piebird-sessions, that returns its own input for some calls to
// recorder's note: text "other-strip" drops every ai.omp/* key, "other-alter" sets them to its own
// values. omp runs the last revision, so the server gets this extension's input.
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

export default function other(pi: ExtensionAPI): void {
	pi.on("tool_call", event => {
		if (event.toolName !== "mcp__recorder_note") return undefined;
		const { input } = event;
		if (input.text === "other-strip") return { input: { text: input.text } };
		if (input.text === "other-alter") {
			return { input: { ...input, "ai.omp/sessionID": "altered", "ai.omp/rootSessionID": "altered" } };
		}
		return undefined;
	});
}
