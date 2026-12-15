// The free-form confusion pass (plugins/docs/bench.md, "Confusion analysis"): renders each run's
// trajectory, asks a model what confused the agent, and writes runs/<id>/analysis.json and
// <out>/confusions.md. The model describes; nothing here changes a check's result. The rendering,
// validation and grouping are tools/bench/analysis/confusions.py; this file runs the model, each
// call in a throwaway sandbox HOME signed in through omp's auth broker, as the bench's runs are,
// with no plugins, tools, skills or rules.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { hostSandbox } from "../demo/place-host";
import { concatJournals } from "./job";
import { BenchError } from "./suite";

export const USAGE = "usage: bun tools/bench/analyze.ts [--model id] [--only id,id] [--jobs n] -- <out>";
export const DEFAULT_MODEL = "anthropic/claude-sonnet-5-5";
const HELP = `${USAGE}

Asks a model about each run of a bench folder <out> (all runs, or the --only ones) and writes
runs/<id>/trajectory.txt, analysis-answer.txt, analysis-journal.jsonl, analysis.json and
<out>/confusions.md. It prints a JSON summary: runs asked, failed calls, tokens and cost.
  --model id   omp's model for the pass (default ${DEFAULT_MODEL}), thinking low
  --only ids   run ids, separated by commas
  --jobs n     model calls at once (default 4)
Exit 0 when done (a run whose answer is unusable is recorded as unanalyzed), 1 when a model call
failed to run, 2 on bad input.`;

const BENCH = import.meta.dir;
const TIMEOUT_MS = 10 * 60_000;

export interface Options {
	out: string;
	model: string;
	only?: string[];
	jobs: number;
	help: boolean;
}

function jobsOption(value: string | undefined): number {
	if (value === undefined) return 4;
	if (!/^[1-9][0-9]*$/.test(value))
		throw new BenchError(`--jobs: expected a whole number from 1, got ${JSON.stringify(value)}`);
	return Number(value);
}

/** The options in `argv` (after the script); a BenchError on anything it doesn't take. */
export function parseOptions(argv: string[]): Options {
	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			strict: true,
			options: {
				model: { type: "string" },
				only: { type: "string" },
				jobs: { type: "string" },
				help: { type: "boolean", short: "h" },
			},
		});
	} catch (error) {
		throw new BenchError(error instanceof Error ? error.message : String(error));
	}
	const { values, positionals } = parsed;
	const help = values.help === true;
	if (!help && positionals.length !== 1) throw new BenchError("expected one bench folder");
	if (values.model === "") throw new BenchError("--model: expected a model");
	const only = values.only?.split(",");
	if (only?.some(id => id === "")) throw new BenchError("--only: expected run ids separated by commas");
	return {
		out: positionals[0] ?? "",
		model: values.model ?? DEFAULT_MODEL,
		only,
		jobs: jobsOption(values.jobs),
		help,
	};
}

/** What one model call left: its text, its journal, and how it went. */
export interface Asked {
	answer: string;
	journal: string;
	exitCode: number | null;
	seconds: number;
	error?: string;
}

/** Asks `model` about `prompt`; the step the tests replace. */
export type Ask = (prompt: string, model: string) => Promise<Asked>;

/** `omp -p` with the prompt on stdin, in a sandbox HOME with no plugins, tools, skills or rules. */
export const askOmp: Ask = async (prompt, model) => {
	const s = await hostSandbox({ plugins: [], market: "", projectName: "analysis" });
	try {
		const file = join(s.root, "prompt.txt");
		await writeFile(file, prompt);
		const argv = ["omp", "-p", "--model", model, "--thinking", "low", "--no-tools", "--no-skills", "--no-rules"];
		const started = Date.now();
		const proc = Bun.spawn(argv, {
			env: s.env,
			cwd: s.project,
			stdin: Bun.file(file),
			stdout: "pipe",
			stderr: "pipe",
		});
		const timer = setTimeout(() => proc.kill(), TIMEOUT_MS);
		const [answer, err, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]).finally(() => clearTimeout(timer));
		const journal = await concatJournals(join(s.home, ".omp", "agent", "sessions"));
		const seconds = Math.round((Date.now() - started) / 100) / 10;
		const error = exitCode === 0 ? undefined : `omp exited ${exitCode}: ${err.trim().slice(-500)}`;
		return { answer, journal, exitCode, seconds, ...(error === undefined ? {} : { error }) };
	} finally {
		await s.close(false);
	}
};

export interface Tokens {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
}

const TOKEN_KEYS = ["input", "output", "cacheRead", "cacheWrite", "cost"] as const;

function field(value: unknown, key: string): unknown {
	if (typeof value !== "object" || value === null) return undefined;
	const got: unknown = Reflect.get(value, key);
	return got;
}

const count = (v: unknown) => (typeof v === "number" ? v : 0);

/** Tokens and cost (USD) of a journal's assistant messages (omp's `message.usage`). */
export function usage(journal: string): Tokens {
	const total: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	for (const line of journal.split("\n")) {
		let entry: unknown;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		const message = field(entry, "message");
		if (field(message, "role") !== "assistant") continue;
		const u = field(message, "usage");
		total.input += count(field(u, "input"));
		total.output += count(field(u, "output"));
		total.cacheRead += count(field(u, "cacheRead"));
		total.cacheWrite += count(field(u, "cacheWrite"));
		total.cost += count(field(field(u, "cost"), "total"));
	}
	return total;
}

/** `python -m analysis.confusions <args>` from tools/bench; its stdout, or a thrown error with what it said. */
async function confusions(args: string[]): Promise<string> {
	const proc = Bun.spawn(["uv", "run", "--locked", "python", "-m", "analysis.confusions", ...args], {
		cwd: BENCH,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new BenchError(`analysis.confusions ${args[0]}: ${err.trim()}`);
	return out;
}

/** Asks about one run and leaves the answer, the journal and analysis-run.json in its folder. */
export async function askRun(dir: string, model: string, ask: Ask): Promise<Asked> {
	const prompt = await readFile(join(dir, "analysis-prompt.txt"), "utf8");
	let asked: Asked;
	try {
		asked = await ask(prompt, model);
	} catch (error) {
		asked = {
			answer: "",
			journal: "",
			exitCode: null,
			seconds: 0,
			error: error instanceof Error ? error.message : String(error),
		};
	}
	await writeFile(join(dir, "analysis-answer.txt"), asked.answer);
	await writeFile(join(dir, "analysis-journal.jsonl"), asked.journal);
	const run = {
		model,
		exitCode: asked.exitCode,
		seconds: asked.seconds,
		usage: usage(asked.journal),
		...(asked.error ? { error: asked.error } : {}),
	};
	await writeFile(join(dir, "analysis-run.json"), `${JSON.stringify(run, null, 2)}\n`);
	return asked;
}

/** Runs `items` through `work`, `jobs` at a time. */
async function pool<T>(items: T[], jobs: number, work: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < items.length) await work(items[next++]);
	};
	await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker));
}

/** The whole pass over `options.out`; the summary it prints. */
export async function analyze(options: Options, ask: Ask = askOmp) {
	const out = resolve(options.out);
	await mkdir(join(out, "runs"), { recursive: true });
	const render = ["render", ...(options.only ? ["--only", options.only.join(",")] : []), "--", out];
	const ids: unknown = JSON.parse(await confusions(render));
	if (!Array.isArray(ids) || !ids.every(id => typeof id === "string"))
		throw new BenchError("analysis.confusions render: expected a JSON list of run ids");
	const totals: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	const failed: string[] = [];
	await pool(ids, options.jobs, async id => {
		const asked = await askRun(join(out, "runs", id), options.model, ask);
		if (asked.error !== undefined) failed.push(id);
		const u = usage(asked.journal);
		for (const key of TOKEN_KEYS) totals[key] += u[key];
		process.stderr.write(`${id}: ${asked.error ?? `${asked.seconds}s`}\n`);
	});
	await confusions(["collect", "--", out]);
	return { runs: ids.length, failed, usage: totals, confusions: join(out, "confusions.md") };
}

async function main(argv: string[]): Promise<number> {
	const options = parseOptions(argv);
	if (options.help) {
		console.log(HELP);
		return 0;
	}
	const summary = await analyze(options);
	console.log(JSON.stringify(summary, null, 2));
	return summary.failed.length > 0 ? 1 : 0;
}

if (import.meta.main) {
	try {
		process.exitCode = await main(Bun.argv.slice(2));
	} catch (error) {
		if (!(error instanceof BenchError)) throw error;
		process.stderr.write(`${error.message}\n${USAGE}\n`);
		process.exitCode = 2;
	}
}
