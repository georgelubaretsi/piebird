// Who hears of an overload, and how often (src/tell.ts): the main agent once, the person once.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { Notice } from "../core/overload";
import { notification, teller } from "../src/tell";

const NOTICE: Notice = {
	omp: 1,
	at: 0,
	seconds: 130,
	cores: 16,
	parts: [{ name: "cargo", strain: "processor", used: 13 }],
};

describe("the setting", () => {
	// In a process of its own, whose home folder is a throwaway: the person's real settings never count.
	const script = `
		import { teller } from ${JSON.stringify(join(import.meta.dir, "../src/tell.ts"))};
		const heard = [];
		const pi = { sendMessage: () => heard.push("agent") };
		const mac = { run: async () => heard.push("person"), now: () => 0 };
		const ctx = { cwd: process.env.PROJECT, sessionManager: { getSessionName: () => "A session" } };
		await teller(pi, mac)(${JSON.stringify(NOTICE)}, ctx);
		console.log(JSON.stringify(heard));`;
	let home: string;
	beforeEach(async () => {
		home = await mkdtemp(join(tmpdir(), "mac-load-tell-"));
	});
	afterEach(() => rm(home, { recursive: true, force: true }));

	test.each([
		["not set: nobody hears", undefined, []],
		["only record it: nobody hears", "nobody", []],
		["the main agent asks: it and the person hear, once each", "main", ["agent", "person"]],
	])("%s", async (_name, value, heard) => {
		if (value !== undefined) {
			await mkdir(join(home, ".agents/piebird"), { recursive: true });
			const settings = { "piebird-mac-load": { tell: value } };
			await writeFile(join(home, ".agents/piebird/settings.json"), JSON.stringify(settings));
		}
		const child = Bun.spawn([process.execPath, "-e", script], {
			env: { HOME: home, PROJECT: join(home, "project"), PATH: process.env.PATH ?? "" },
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
		expect(errors).toBe("");
		expect(JSON.parse(out)).toEqual(heard);
	});
});

const yes = async (): Promise<boolean> => true;

describe("once told", () => {
	let sent: { readonly message: unknown; readonly options: unknown }[];
	let time: number;
	beforeEach(() => {
		sent = [];
		time = 1_000_000;
	});
	const pi: Pick<ExtensionAPI, "sendMessage"> = {
		sendMessage(message, options) {
			sent.push({ message, options });
		},
	};
	const mac = { run: async (): Promise<void> => undefined, now: (): number => time };
	const manager: Partial<ExtensionContext["sessionManager"]> = { getSessionName: () => "A session" };
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the one part of omp's context tell.ts reads here
	const ctx = { sessionManager: manager } as ExtensionContext;

	test("the message ends no tool but a `wait`, and wakes an idle agent", async () => {
		await teller(pi, mac, yes)(NOTICE, ctx);
		expect(sent).toMatchObject([
			{
				message: { display: true },
				options: { deliverAs: "aside", triggerTurn: true },
			},
		]);
		expect(JSON.stringify(sent[0]?.message)).toContain("`cargo` 13 of 16 cores");
	});

	test("the same session isn't told again within the hour, and is after it", async () => {
		const tell = teller(pi, mac, yes);
		for (const minutes of [0, 5, 59]) {
			time = 1_000_000 + minutes * 60_000;
			await tell(NOTICE, ctx);
		}
		expect(sent).toHaveLength(1);
		time = 1_000_000 + 60 * 60_000;
		await tell(NOTICE, ctx);
		expect(sent).toHaveLength(2);
	});

	test("turned on later, the next notice is told: one nobody heard starts no hour", async () => {
		let on = false;
		const tell = teller(pi, mac, async () => on);
		await tell(NOTICE, ctx);
		on = true;
		await tell(NOTICE, ctx);
		expect(sent).toHaveLength(1);
	});
});

test("a session's title is the script's argument, so nothing in it runs", () => {
	const title = '" & (do shell script "touch /tmp/x") & "';
	const argv = notification(title);
	expect(argv.slice(0, -1).join(" ")).not.toContain("touch");
	expect(argv.at(-1)).toStartWith(title);
});
