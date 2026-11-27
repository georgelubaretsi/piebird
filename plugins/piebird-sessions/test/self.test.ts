import { describe, expect, test } from "bun:test";
import { isNewIn, SELF_TYPE, selfLine } from "../core/self";

const home = "/home/ada";
const id = "01a12345-6789-7abc-8def-0123456789ab";
/** The line shows a UUID by its first 13 characters, which session_read resolves as a prefix. */
const short = "01a12345-6789";
const file = `${home}/.omp/agent/sessions/-project/2026-10-10T10-00-00-000Z_${id}.jsonl`;
const line = `The session you are in now: ${short} (~/.omp/agent/sessions/-project/2026-10-10T10-00-00-000Z_${id}.jsonl)`;

const sent = (content: string) => ({ type: "custom_message", customType: SELF_TYPE, content });

describe("the agent's own session line", () => {
	test("names the session and its journal, under ~ when it is in the home folder", () => {
		expect(selfLine({ id, file }, home).text).toBe(line);
		expect(selfLine({ id, file: `/srv/s/${id}.jsonl` }, home).text).toBe(
			`The session you are in now: ${short} (/srv/s/${id}.jsonl)`,
		);
	});

	test("names the session it was forked from, by id or from the source journal's path", () => {
		const parent = "01a00000-1111-7222-8333-444455556666";
		const forked = `${line}, forked from 01a00000-1111`;
		expect(selfLine({ id, file, parent }, home).text).toBe(forked);
		const fromFile = selfLine({ id, file, parent: `/elsewhere/2026-10-09T09-00-00-000Z_${parent}.jsonl` }, home);
		expect(fromFile.text).toBe(forked);
		const fromWindows = selfLine(
			{ id, file, parent: `C:\\Users\\u\\s\\2026-10-09T09-00-00-000Z_${parent}.jsonl` },
			home,
		);
		expect(fromWindows.text).toBe(forked);
	});

	test("names a subagent by its journal's name, with the session it runs under", () => {
		const folder = `${home}/.omp/agent/sessions/-project/2026-10-10T10-00-00-000Z_${id}`;
		const sub = { id: "01a1ec02-57f0-71c7-b239-3e9edac3ba41", file: `${folder}/WireFlake.jsonl`, subagent: true };
		const shown = `~/.omp/agent/sessions/-project/2026-10-10T10-00-00-000Z_${id}/WireFlake.jsonl`;
		const expected = `The session you are in now: WireFlake (${shown}), a subagent of ${short}`;
		expect(selfLine({ ...sub, parent: file }, home).text).toBe(expected);
		expect(selfLine({ ...sub, parent: id }, home).text).toBe(expected);
		// A nested subagent's parent is the subagent it runs under.
		const nested = selfLine({ ...sub, file: `${folder}/WireFlake/Probe.jsonl`, parent: sub.file }, home);
		expect(nested.text).toBe(
			`The session you are in now: Probe (${shown.slice(0, -".jsonl".length)}/Probe.jsonl), a subagent of WireFlake`,
		);
		// Asked again in the same branch, the line isn't repeated.
		expect(isNewIn(selfLine({ ...sub, parent: file }, home), [sent(expected)])).toBe(false);
	});

	test("is new until the branch's last one says the same, and again after a compaction drops it", () => {
		const text = selfLine({ id, file }, home);
		expect(isNewIn(text, [])).toBe(true);
		expect(isNewIn(text, [sent(line), { type: "message" }])).toBe(false);
		expect(isNewIn(text, [sent(line), { type: "compaction" }])).toBe(true);
		expect(isNewIn(text, [sent(`${line}, forked from x`)])).toBe(true);
	});
});
