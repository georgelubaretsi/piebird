// A throwaway omp profile: a temp HOME holding omp's config (the scripted model as the only
// provider, both recorder servers, `mcp.shared` as asked), piebird's settings opting `recorder` in,
// and a project folder to run in. The child's environment is built from nothing but PATH, so no
// PI_*/OMP_* variable of the omp running these tests leaks in, and its daemon (when it starts one)
// lives in a short private OMP_DAEMON_DIR.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAs } from "./json";

const PLUGIN = join(import.meta.dir, "../..");
export const EXTENSION = join(PLUGIN, "src/index.ts");
export const OTHER_EXTENSION = join(import.meta.dir, "other-extension.ts");
const RECORDER = join(import.meta.dir, "recorder.ts");

/**
 * The pinned omp CLI (the plugin's own `@oh-my-pi/pi-coding-agent`, never the one on PATH) and the
 * Bun that runs it, this test's own. Throws when that Bun is older than the package's
 * `engines.bun`, which omp's cli.js refuses (src/cli.ts:76) with a less telling exit.
 */
export function ompCommand(): { bun: string; cli: string } {
	const root = realpathSync(join(PLUGIN, "node_modules/@oh-my-pi/pi-coding-agent"));
	const manifest = parseAs<{ bin: { omp: string }; engines: { bun: string } }>(
		readFileSync(join(root, "package.json"), "utf8"),
	);
	if (!Bun.semver.satisfies(Bun.version, manifest.engines.bun)) {
		throw new Error(`omp needs Bun ${manifest.engines.bun}; this test runs on Bun ${Bun.version}`);
	}
	return { bun: process.execPath, cli: join(root, manifest.bin.omp) };
}

export interface Profile {
	readonly home: string;
	readonly project: string;
	readonly daemonDir: string;
	readonly log: string;
	readonly env: Record<string, string>;
}

function write(file: string, text: string): void {
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, text);
}

/** A fresh profile whose model is at `baseUrl` and whose MCP servers run shared (daemon) or not. */
export function makeProfile(baseUrl: string, shared: boolean): Profile {
	// /tmp, not $TMPDIR: the daemon's unix socket path must stay short on macOS.
	const root = realpathSync(mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "ompe2e-")));
	const home = join(root, "h");
	const project = join(root, "p");
	const daemonDir = join(root, "d");
	const log = join(root, "calls.jsonl");
	const tmp = join(root, "t");
	mkdirSync(tmp, { recursive: true });
	mkdirSync(project, { recursive: true });
	writeFileSync(log, "");
	const agent = join(home, ".omp/agent");
	write(
		join(agent, "models.yml"),
		`providers:\n  fake:\n    baseUrl: ${baseUrl}\n    api: openai-completions\n    apiKey: FAKE_MODEL_KEY\n    models:\n      - id: scripted\n        name: Scripted\n        reasoning: false\n        input: [text]\n        contextWindow: 200000\n        maxTokens: 8192\n        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }\n`,
	);
	const role = "fake/scripted";
	write(
		join(agent, "config.yml"),
		[
			`modelRoles: { default: ${role}, smol: ${role}, slow: ${role}, plan: ${role}, commit: ${role} }`,
			"mcp:",
			`  shared: ${shared}`,
			"  startupTimeoutMs: 0",
			"tools:",
			"  commands: true",
			"task:",
			"  maxRecursionDepth: 2",
			"",
		].join("\n"),
	);
	const server = (name: string) => ({ type: "stdio", command: process.execPath, args: [RECORDER, name, log] });
	write(
		join(agent, "mcp.json"),
		JSON.stringify({ mcpServers: { recorder: server("recorder"), bystander: server("bystander") } }),
	);
	write(
		join(home, ".agents/piebird/settings.json"),
		JSON.stringify({ "piebird-sessions": { mcp_session_servers: "recorder" } }),
	);
	const env: Record<string, string> = {
		PATH: process.env.PATH ?? "/usr/bin:/bin",
		HOME: home,
		TMPDIR: tmp,
		OMP_DAEMON_DIR: daemonDir,
		FAKE_MODEL_KEY: "fake",
		NO_COLOR: "1",
	};
	return { home, project, daemonDir, log, env };
}
