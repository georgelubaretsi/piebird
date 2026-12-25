// Notices from the session that watches the Mac to the one whose programs overload it, each in its
// own omp process: a file per process, written over while the overload lasts, read once.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Notice } from "../core/overload";

/** An older notice is about an overload that is over. */
const FRESH_MS = 30_000;

function fileOf(folder: string, omp: number): string {
	return join(folder, "notices", `${omp}.json`);
}

export async function post(folder: string, notice: Notice): Promise<void> {
	const file = fileOf(folder, notice.omp);
	await mkdir(join(folder, "notices"), { recursive: true, mode: 0o700 });
	// Never read half-written: a rename replaces the file whole.
	await writeFile(`${file}.new`, JSON.stringify(notice), { mode: 0o600 });
	await rename(`${file}.new`, file);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null;
}

/** Another version of the plugin may have written it: a session keeps the one it started with. */
function isNotice(value: unknown): value is Notice {
	if (!isRecord(value) || !Array.isArray(value.parts) || value.parts.length === 0) return false;
	return (
		[value.at, value.seconds, value.cores].every(n => typeof n === "number") &&
		value.parts.every(
			(p: unknown) =>
				isRecord(p) &&
				typeof p.name === "string" &&
				typeof p.used === "number" &&
				(p.strain === "processor" || p.strain === "graphics" || p.strain === "memory"),
		)
	);
}

/** Takes the notice left for the omp process `omp`; undefined when there is none, or only an old one. */
export async function collect(folder: string, omp: number, now: number): Promise<Notice | undefined> {
	const file = fileOf(folder, omp);
	let notice: unknown;
	try {
		notice = JSON.parse(await readFile(file, "utf8"));
	} catch {
		return undefined; // None, as nearly always.
	}
	await rm(file, { force: true });
	return isNotice(notice) && now - notice.at <= FRESH_MS ? notice : undefined;
}
