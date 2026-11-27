import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveSession } from "../core/lookup";
import type { Io } from "../kit/core/io";
import { bunIo } from "../kit/bun/io";
import { failure } from "./fixtures";

let home: string;
let listed: string[];
beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-lookup-"));
	listed = [];
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

/** Bun's Io, recording each folder listed. */
function recording(): Io {
	const io = bunIo();
	return {
		...io,
		list: (dir, options) => {
			listed.push(dir);
			return io.list(dir, options);
		},
	};
}

/** Writes a one-line journal (or any file) at `relative` under the throwaway home. */
function file(relative: string): void {
	const at = path.join(home, relative);
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, `${JSON.stringify({ type: "session" })}\n`);
}

const project = "omp/-home-ada-shop";
const ompId = "01a1d957-aa9d-7008-ad04-be370ddf3538";
const ompSession = `${project}/2026-11-14T09-16-03-613Z_${ompId}`;
const claudeId = "0b1b0000-1111-4222-8333-444455556666";
const claudeSession = `claude/-srv-api/${claudeId}`;
const codexId = "019f0000-2222-7333-8444-555566667777";

/** omp's, Claude Code's and Codex's layouts: sessions with their own folders of subagents and files. */
function layout(): void {
	file(`${ompSession}.jsonl`);
	file(`${ompSession}/WireFlake.jsonl`);
	file(`${ompSession}/local/notes.md`);
	file(`${project}/2026-11-15T10-00-00-000Z_01a1e000-0000-7000-8000-000000000000.jsonl`);
	file(`${claudeSession}.jsonl`);
	file(`${claudeSession}/subagents/agent-a1b2.jsonl`);
	file(`codex/2026/10/12/rollout-2026-10-12T09-45-00-${codexId}.jsonl`);
}

const resolve = (session: string, extra: string[] = []) =>
	resolveSession(recording(), session, {
		roots: [...["omp", "claude", "codex"].map(root => path.join(home, root)), ...extra],
		home,
	});
const enteredSessionFolders = () => listed.filter(dir => fs.existsSync(`${dir}.jsonl`));

describe("finding the journal a session id names", () => {
	test("finds each agent's top-level journal by id or prefix without entering sessions' own folders", async () => {
		layout();
		expect(await resolve(ompId)).toBe(path.join(home, `${ompSession}.jsonl`));
		expect(await resolve("0b1b0000")).toBe(path.join(home, `${claudeSession}.jsonl`));
		expect(await resolve(codexId.slice(0, 13))).toBe(
			path.join(home, `codex/2026/10/12/rollout-2026-10-12T09-45-00-${codexId}.jsonl`),
		);
		expect(listed).toContain(path.join(home, "codex/2026/10/12"));
		expect(enteredSessionFolders()).toEqual([]);
	});

	test("finds a subagent by its name inside its session's folder, at any depth", async () => {
		layout();
		expect(await resolve("WireFlake")).toBe(path.join(home, `${ompSession}/WireFlake.jsonl`));
		expect(await resolve("agent-a1")).toBe(path.join(home, `${claudeSession}/subagents/agent-a1b2.jsonl`));
	});

	test("a top-level match wins over journals inside sessions' folders", async () => {
		layout();
		// A nested journal whose name holds an id with the same prefix.
		file(`${ompSession}/2026-11-14T09-20-00-000Z_01a1d957-ffff-7000-8000-000000000000.jsonl`);
		expect(await resolve("01a1d957")).toBe(path.join(home, `${ompSession}.jsonl`));
	});

	test("an extra root that is a session's own folder finds its subagents at once", async () => {
		layout();
		const extra = path.join(home, ompSession);
		expect(await resolve("WireFlake", [extra])).toBe(path.join(extra, "WireFlake.jsonl"));
		expect(enteredSessionFolders()).toEqual([extra]);
	});

	test("names every session a prefix matches, top-level ones or else subagents", async () => {
		layout();
		const other = `${project}/2026-11-16T10-00-00-000Z_01a1d957-0000-7000-8000-000000000000`;
		file(`${other}.jsonl`);
		file(`${other}/WireFlake.jsonl`);

		expect((await failure(resolve("01a1d"))).split("\n")).toEqual([
			"session 01a1d matches 2 sessions; give a longer id:",
			`  ${path.join(home, `${ompSession}.jsonl`)}`,
			`  ${path.join(home, `${other}.jsonl`)}`,
		]);
		expect((await failure(resolve("WireFlake"))).split("\n")).toEqual([
			"session WireFlake matches 2 sessions; give a longer id:",
			`  ${path.join(home, `${ompSession}/WireFlake.jsonl`)}`,
			`  ${path.join(home, `${other}/WireFlake.jsonl`)}`,
		]);
	});
});
