// The bench runner (plugins/docs/bench.md): `bun tools/bench/run.ts <suite> [flags]` from plugins/.
// Runs each chosen variant × task × repeat of a suite in its own sandbox, `concurrency` at a time,
// into a run folder, then scores it with tools/bench/score.py. Bad input stops it with exit 2
// before any sandbox starts.
import { existsSync, statSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pointerToken } from "../build/json";
import { isOutside } from "../build/paths";
import type { ProjectCommit, ProjectFiles } from "../demo/project";
import { parseOptions, suiteFolder, type SuiteFolder, USAGE } from "./cli";
import { type Bench, finishedLine, runJob } from "./job";
import {
	BenchError,
	type Job,
	type Override,
	overridesOf,
	parseSuite,
	planJobs,
	type Project,
	projectKey,
	projectOf,
	type Selection,
	select,
	type Suite,
} from "./suite";

/** plugins/. */
const ROOT = resolve(import.meta.dir, "..", "..");

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** A project's files: path → text. */
const isFiles = (value: unknown): value is Record<string, string> =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	Object.values(value).every(text => typeof text === "string");

/** One commit of a project's history: a message, how many days back, and its files. */
const isCommit = (value: unknown): value is ProjectCommit =>
	typeof value === "object" &&
	value !== null &&
	"message" in value &&
	typeof value.message === "string" &&
	value.message !== "" &&
	"daysAgo" in value &&
	typeof value.daysAgo === "number" &&
	value.daysAgo >= 0 &&
	"files" in value &&
	isFiles(value.files);

/** A project's files, or its history of commits, oldest first. */
const isProject = (value: unknown): value is ProjectFiles =>
	Array.isArray(value) ? value.length > 0 && value.every(isCommit) : isFiles(value);

/**
 * A project's files, the export it names; a BenchError when it isn't path → text. `at` is the
 * project's JSON pointer in the suite file, for messages.
 */
async function projectFiles(project: Project, file: string, at: string): Promise<ProjectFiles> {
	const { module, export: name } = project;
	let loaded: unknown;
	try {
		// The suite names the module, so it is known only at run time.
		loaded = await import(join(ROOT, module));
	} catch (error) {
		throw new BenchError(
			`${file}: ${at}/module can't be loaded: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	// A module namespace has no prototype, so `instanceof Object` is false for it.
	const exports = typeof loaded === "object" && loaded !== null ? Object.entries(loaded) : [];
	const files: unknown = exports.find(([key]) => key === name)?.[1];
	if (!isProject(files))
		throw new BenchError(
			`${file}: ${at}/export ${module} has no export ${name} mapping paths to texts, or listing dated commits of them`,
		);
	return files;
}

/** The files of each project the chosen tasks start in, by projectKey, each module loaded once. */
async function allProjectFiles(suite: Suite, tasks: string[], file: string): Promise<Record<string, ProjectFiles>> {
	const loaded: Record<string, ProjectFiles> = {};
	for (const task of tasks) {
		const own = suite.tasks[task]?.project;
		const project = projectOf(suite, task);
		const key = projectKey(project);
		loaded[key] ??= await projectFiles(project, file, own ? `/tasks/${pointerToken(task)}/project` : "/project");
	}
	return loaded;
}

/** The run folder: `--out` when given (new or empty), else a new temporary one. */
async function outFolder(out: string | undefined, suite: string): Promise<string> {
	if (out === undefined) return mkdtemp(join(tmpdir(), `bench-${suite}-`));
	const path = resolve(out);
	const entries = await readdir(path).catch(() => undefined);
	if (entries !== undefined && entries.length > 0) throw new BenchError(`--out: ${out} isn't empty`);
	await mkdir(path, { recursive: true });
	return path;
}

/** Everything checked before a sandbox starts. */
interface Prepared {
	folder: SuiteFolder;
	suite: Suite;
	selection: Selection;
	concurrency: number;
	overrides: Record<string, Override[]>;
	/** projectKey → the project's files or history. */
	projects: Record<string, ProjectFiles>;
	out: string;
	score: boolean;
}

async function prepare(argv: string[]): Promise<Prepared | undefined> {
	const options = parseOptions(argv);
	if (options.help) return undefined;
	const folder = suiteFolder(options.suite, {
		suites: join(ROOT, "tools", "bench", "suites"),
		cwd: process.cwd(),
		isFile,
	});
	const path = join(folder.root, "suite.json");
	const file = isOutside(relative(process.cwd(), path)) ? path : relative(process.cwd(), path);
	const parsed = parseSuite(file, await readFile(path, "utf8"));
	const suite = options.model === undefined ? parsed : { ...parsed, model: options.model };
	const selection = select(suite, options);
	const pluginDir = join(ROOT, "plugins", suite.plugin);
	if (!statSync(pluginDir, { throwIfNoEntry: false })?.isDirectory())
		throw new BenchError(`${file}: /plugin there is no plugin ${suite.plugin} in plugins/`);
	const places = { file, suiteRoot: folder.root, pluginDir, isFile, exists: existsSync };
	const overrides = Object.fromEntries(selection.variants.map(v => [v, overridesOf(suite, v, places)]));
	const projects = await allProjectFiles(suite, selection.tasks, file);
	const out = await outFolder(options.out, folder.name);
	const concurrency = options.concurrency ?? suite.concurrency;
	return { folder, suite, selection, concurrency, overrides, projects, out, score: options.score };
}

/**
 * The variant's market: a copy of the plugin with its files replaced, and plugins/node_modules
 * linked beside it, so the copy resolves its packages as the checkout's plugin does.
 */
async function writeMarket(p: Prepared, variant: string): Promise<string> {
	const market = join(p.out, "markets", variant);
	const plugin = join(market, "plugins", p.suite.plugin);
	await cp(join(ROOT, "plugins", p.suite.plugin), plugin, { recursive: true, verbatimSymlinks: true });
	for (const { target, source } of p.overrides[variant] ?? [])
		await (source === undefined
			? rm(join(plugin, target), { recursive: true })
			: copyFile(source, join(plugin, target)));
	if (statSync(join(ROOT, "node_modules"), { throwIfNoEntry: false })?.isDirectory())
		await symlink(join(ROOT, "node_modules"), join(market, "node_modules"));
	return market;
}

/** Runs `jobs`, `concurrency` at a time, a line on stderr as each ends. */
async function runAll(bench: Bench, jobs: Job[], concurrency: number): Promise<void> {
	let next = 0;
	const worker = async () => {
		for (let job = jobs[next++]; job !== undefined; job = jobs[next++]) {
			process.stderr.write(`${finishedLine(await runJob(bench, job))}\n`);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
}

/** A command's trimmed output, run in plugins/; null when it fails or isn't there. */
function outputOf(argv: string[]): string | null {
	try {
		const done = Bun.spawnSync(argv, { cwd: ROOT, stdout: "pipe", stderr: "ignore" });
		return done.exitCode === 0 ? done.stdout.toString().trim() : null;
	} catch {
		return null;
	}
}

/**
 * What the runs ran on, so a results file read later says so itself: the checkout's commit,
 * whether the plugin, the project or the bench differ from it, and omp's version.
 */
function provenance(suite: Suite): { commit: string | null; dirty: boolean | null; omp: string | null } {
	const modules = Object.keys(suite.tasks).map(task => projectOf(suite, task).module);
	const paths = [join("plugins", suite.plugin), ...new Set(modules), "tools/bench"];
	const status = outputOf(["git", "status", "--porcelain", "--", ...paths]);
	return {
		commit: outputOf(["git", "rev-parse", "HEAD"]),
		dirty: status === null ? null : status !== "",
		omp: outputOf(["omp", "--version"]),
	};
}

async function main(argv: string[]): Promise<number> {
	const p = await prepare(argv);
	if (p === undefined) {
		console.log(USAGE);
		return 0;
	}
	const { selection, suite } = p;
	const { $schema: _schema, ...asRun } = suite as Suite & { $schema?: string };
	const ran = { variants: selection.variants, tasks: selection.tasks, repeats: selection.repeats };
	const startedAt = new Date().toISOString();
	const record = { ...asRun, name: p.folder.name, root: p.folder.root, ran, startedAt, provenance: provenance(suite) };
	await writeFile(join(p.out, "suite.json"), `${JSON.stringify(record, null, 2)}\n`);
	const markets: Record<string, string> = {};
	for (const variant of selection.variants) markets[variant] = await writeMarket(p, variant);
	await runAll(
		{ suite, projects: p.projects, markets, runs: join(p.out, "runs") },
		planJobs(selection),
		p.concurrency,
	);
	console.log(p.out);
	if (!p.score) return 0;
	const score = Bun.spawn(["uv", "run", "--locked", "python", "tools/bench/score.py", "--", p.out], {
		cwd: ROOT,
		stdio: ["inherit", "inherit", "inherit"],
	});
	return score.exited;
}

try {
	process.exitCode = await main(Bun.argv.slice(2));
} catch (error) {
	if (!(error instanceof BenchError)) throw error;
	process.stderr.write(`${error.message}\n${USAGE}\n`);
	process.exitCode = 2;
}
