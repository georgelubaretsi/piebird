// A throwaway omp profile: a temp HOME holding omp's config (the scripted model as the only
// provider) and a project folder to run in. The child's environment is built from nothing but
// PATH, so no PI_*/OMP_* variable of the omp running these tests leaks in, and its daemon (when it
// starts one) lives in a short private OMP_DAEMON_DIR.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAs } from "./json";

/**
 * The omp CLI pinned by the plugin in folder `plugin` (its own `@oh-my-pi/pi-coding-agent`, never
 * the one on PATH) and the Bun that runs it, this test's own. Throws when that Bun is older than
 * the package's `engines.bun`, which omp's cli.js refuses (src/cli.ts:76) with a less telling exit.
 */
export function ompCommand(plugin: string): readonly [bun: string, cli: string] {
	const root = realpathSync(join(plugin, "node_modules/@oh-my-pi/pi-coding-agent"));
	const manifest = parseAs<{ bin: { omp: string }; engines: { bun: string } }>(
		readFileSync(join(root, "package.json"), "utf8"),
	);
	if (!Bun.semver.satisfies(Bun.version, manifest.engines.bun)) {
		throw new Error(`omp needs Bun ${manifest.engines.bun}; this test runs on Bun ${Bun.version}`);
	}
	return [process.execPath, join(root, manifest.bin.omp)];
}

export interface Profile {
	/** The folder holding all of it. */
	readonly root: string;
	readonly home: string;
	readonly project: string;
	readonly daemonDir: string;
	readonly env: Record<string, string>;
}

/** Writes a file and the folders it is in. */
export function put(file: string, text: string): void {
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, text);
}

/** A fresh profile whose model is at `baseUrl`, with `config` (YAML) added to omp's config.yml. */
export function makeProfile(baseUrl: string, config = ""): Profile {
	// /tmp, not $TMPDIR: the daemon's unix socket path must stay short on macOS.
	const root = realpathSync(mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "ompe2e-")));
	const home = join(root, "h");
	const project = join(root, "p");
	const daemonDir = join(root, "d");
	const tmp = join(root, "t");
	mkdirSync(tmp, { recursive: true });
	mkdirSync(project, { recursive: true });
	const agent = join(home, ".omp/agent");
	put(
		join(agent, "models.yml"),
		`providers:\n  fake:\n    baseUrl: ${baseUrl}\n    api: openai-completions\n    apiKey: FAKE_MODEL_KEY\n    models:\n      - id: scripted\n        name: Scripted\n        reasoning: false\n        input: [text]\n        contextWindow: 200000\n        maxTokens: 8192\n        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }\n`,
	);
	const role = "fake/scripted";
	put(
		join(agent, "config.yml"),
		`modelRoles: { default: ${role}, smol: ${role}, slow: ${role}, plan: ${role}, commit: ${role} }\n${config}`,
	);
	const env: Record<string, string> = {
		PATH: process.env.PATH ?? "/usr/bin:/bin",
		HOME: home,
		TMPDIR: tmp,
		OMP_DAEMON_DIR: daemonDir,
		FAKE_MODEL_KEY: "fake",
		NO_COLOR: "1",
	};
	return { root, home, project, daemonDir, env };
}
