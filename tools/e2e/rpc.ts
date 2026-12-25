// omp in RPC mode (modes/rpc/rpc-mode.ts), driven over JSON lines: commands answered by id,
// prompts followed to their `prompt_result` and the `session_settled` after it, and every frame
// kept in order so a test can look at the events a step produced.
import type { Subprocess } from "bun";
import type { Profile } from "./profile";
import { isRecord, parseAs } from "./json";
import { ompCommand } from "./profile";

export type Frame = Readonly<Record<string, unknown>> & { readonly type: string };

/** Extension UI requests omp waits on for an answer; answered as cancelled, since no person is there. */
const DIALOGS: Record<string, true> = { select: true, confirm: true, input: true, editor: true, ask: true, form: true };

const STEP_MS = 30_000;

export class Rpc {
	readonly frames: Frame[] = [];
	readonly stderr: string[] = [];
	readonly #proc: Subprocess<"pipe", "pipe", "pipe">;
	#waiters: Array<() => void> = [];
	#next = 0;

	/** Starts the omp pinned by the plugin in folder `plugin`, with `extensions` loaded. */
	constructor(plugin: string, profile: Profile, extensions: readonly string[]) {
		const cmd = [...ompCommand(plugin), "--mode", "rpc", "--model", "fake/scripted"];
		for (const extension of extensions) cmd.push("-e", extension);
		this.#proc = Bun.spawn(cmd, {
			cwd: profile.project,
			env: profile.env,
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});
		void this.#read(this.#proc.stdout, line => this.#take(line));
		void this.#read(this.#proc.stderr, line => this.stderr.push(line));
		void this.#watchExit();
	}

	async #watchExit(): Promise<void> {
		this.#exit = await this.#proc.exited;
		this.#wake();
	}

	#exit: number | undefined;

	#wake(): void {
		const waiters = this.#waiters;
		this.#waiters = [];
		for (const wake of waiters) wake();
	}

	get pid(): number {
		return this.#proc.pid;
	}

	async #read(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
		const decoder = new TextDecoder();
		let rest = "";
		for await (const bytes of stream) {
			rest += decoder.decode(bytes, { stream: true });
			const lines = rest.split("\n");
			rest = lines.pop() ?? "";
			for (const line of lines) if (line.trim() !== "") onLine(line);
		}
	}

	#take(line: string): void {
		let frame: Frame;
		try {
			frame = parseAs<Frame>(line);
		} catch {
			this.stderr.push(`stdout: ${line}`);
			return;
		}
		this.frames.push(frame);
		if (frame.type === "extension_ui_request" && Object.hasOwn(DIALOGS, String(frame.method))) {
			this.#send({ type: "extension_ui_response", id: frame.id, cancelled: true });
		}
		this.#wake();
	}

	#send(command: Record<string, unknown>): void {
		void this.#proc.stdin.write(`${JSON.stringify(command)}\n`);
		void this.#proc.stdin.flush();
	}

	/** The first frame from index `from` on that `match` accepts, waiting for it. */
	async waitFor(match: (frame: Frame) => boolean, from = 0, ms = STEP_MS): Promise<{ frame: Frame; at: number }> {
		const deadline = Date.now() + ms;
		let at = from;
		for (;;) {
			for (; at < this.frames.length; at++) {
				const frame = this.frames[at];
				if (frame !== undefined && match(frame)) return { frame, at };
			}
			const why =
				this.#exit === undefined
					? Date.now() > deadline
						? "timed out waiting for a frame"
						: undefined
					: `omp exited ${this.#exit}`;
			if (why !== undefined) throw new Error(`${why}; stderr:\n${this.stderr.slice(-20).join("\n")}`);
			const { promise, resolve } = Promise.withResolvers<void>();
			this.#waiters.push(resolve);
			const timer = setTimeout(resolve, 250);
			await promise;
			clearTimeout(timer);
		}
	}

	/** Sends a command and returns its response's data; throws on a failed response. */
	async request(type: string, fields: Record<string, unknown> = {}, ms = STEP_MS): Promise<unknown> {
		const id = `e2e-${++this.#next}`;
		const from = this.frames.length;
		this.#send({ id, type, ...fields });
		const { frame } = await this.waitFor(f => f.type === "response" && f.id === id, from, ms);
		if (frame.success !== true) throw new Error(`${type} failed: ${String(frame.error)}`);
		return frame.data;
	}

	/**
	 * Sends a prompt and waits for its `prompt_result` (the agent yielded; background work such as a
	 * subagent may still run). Returns the frames from the prompt on and the result's index.
	 */
	async yielded(message: string, ms = STEP_MS): Promise<{ from: number; at: number; settled: boolean }> {
		const from = this.frames.length;
		const id = `e2e-${++this.#next}`;
		this.#send({ id, type: "prompt", message });
		const { frame, at } = await this.waitFor(f => f.type === "prompt_result" && f.id === id, from, ms);
		if (frame.status !== "completed") throw new Error(`prompt ended ${String(frame.status)}`);
		return { from, at, settled: frame.sessionSettled === true };
	}

	/** Runs a prompt until the session is done; returns the frames it produced. */
	async prompt(message: string, ms = STEP_MS): Promise<Frame[]> {
		const { from, at, settled } = await this.yielded(message, ms);
		const end = settled ? at : (await this.waitFor(f => f.type === "session_settled", at, ms)).at;
		return this.frames.slice(from, end + 1);
	}

	async state(): Promise<{ sessionId: string; sessionFile: string }> {
		const data = await this.request("get_state");
		if (!isRecord(data) || typeof data.sessionId !== "string" || typeof data.sessionFile !== "string") {
			throw new Error("get_state gave no session id and file");
		}
		return { sessionId: data.sessionId, sessionFile: data.sessionFile };
	}

	/** Closes stdin and waits for omp to exit; kills it if it takes too long. */
	async close(ms = 10_000): Promise<void> {
		void this.#proc.stdin.end();
		const timer = setTimeout(() => this.#proc.kill("SIGKILL"), ms);
		await this.#proc.exited;
		clearTimeout(timer);
	}
}
