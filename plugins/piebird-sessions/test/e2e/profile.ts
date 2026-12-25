// The throwaway omp profile (tools/e2e/profile.ts) with both recorder servers, `mcp.shared` as
// asked, and piebird's settings opting `recorder` in.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeProfile, type Profile, put } from "../../../../tools/e2e/profile";

export const PLUGIN = join(import.meta.dir, "../..");
export const EXTENSION = join(PLUGIN, "src/index.ts");
export const OTHER_EXTENSION = join(import.meta.dir, "other-extension.ts");
const RECORDER = join(import.meta.dir, "recorder.ts");

export interface RecorderProfile extends Profile {
	/** The file the recorder servers write each call to. */
	readonly log: string;
}

/** A fresh profile whose model is at `baseUrl` and whose MCP servers run shared (daemon) or not. */
export function makeRecorderProfile(baseUrl: string, shared: boolean): RecorderProfile {
	const config = [
		"mcp:",
		`  shared: ${shared}`,
		"  startupTimeoutMs: 0",
		"tools:",
		"  commands: true",
		"task:",
		"  maxRecursionDepth: 2",
		"",
	];
	const profile = makeProfile(baseUrl, config.join("\n"));
	const log = join(profile.root, "calls.jsonl");
	writeFileSync(log, "");
	const server = (name: string) => ({ type: "stdio", command: process.execPath, args: [RECORDER, name, log] });
	put(
		join(profile.home, ".omp/agent/mcp.json"),
		JSON.stringify({ mcpServers: { recorder: server("recorder"), bystander: server("bystander") } }),
	);
	put(
		join(profile.home, ".agents/piebird/settings.json"),
		JSON.stringify({ "piebird-sessions": { mcp_session_servers: "recorder" } }),
	);
	return { ...profile, log };
}
