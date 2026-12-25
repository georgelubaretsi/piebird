// A stdio MCP server that writes down every tools/call it gets: `bun recorder.ts <name> <log>`.
// `recorder` offers `note` (an open schema) and `strict` (additionalProperties: false);
// `bystander` offers `note`. Schemas are listed as given and arguments passed on as sent, so the
// SDK neither strips nor rejects keys the schema doesn't name. Each call appends one JSON line:
// the server, tool, arguments, `_meta`, and the process this server's parent is, so a test can
// tell omp's daemon from the session's own process.
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { appendFileSync } from "node:fs";
import type { JsonObject } from "../../../../tools/e2e/json";
import { isRecord } from "../../../../tools/e2e/json";

type Schema = Record<string, unknown>;

/** One line of the log. */
export interface Recorded {
	readonly server: string;
	readonly tool: string;
	readonly args: JsonObject;
	readonly meta: JsonObject | null;
	readonly pid: number;
	readonly ppid: number;
	/** The parent process's command line, as `ps` shows it. */
	readonly parent: string;
}

const TOOLS: Record<string, Record<string, Schema>> = {
	recorder: {
		note: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
		strict: {
			type: "object",
			properties: { text: { type: "string" } },
			required: ["text"],
			additionalProperties: false,
		},
	},
	bystander: { note: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
};

/** A schema the SDK lists as given and whose validation passes the arguments on as sent. */
interface Listed {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly jsonSchema: { readonly input: () => Schema; readonly output: () => Schema };
		readonly validate: (value: unknown) => { readonly value: unknown };
	};
}

function asGiven(schema: Schema): Listed {
	return {
		"~standard": {
			version: 1,
			vendor: "e2e",
			jsonSchema: { input: () => schema, output: () => schema },
			validate: (value: unknown) => ({ value }),
		},
	};
}

function parentCommand(): string {
	const ran = Bun.spawnSync(["ps", "-o", "command=", "-p", String(process.ppid)], { stdout: "pipe" });
	return ran.stdout.toString().trim();
}

function server(name: string, log: string, parent: string): McpServer {
	const out = new McpServer({ name, version: "1.0.0" });
	for (const [tool, schema] of Object.entries(TOOLS[name] ?? {})) {
		out.registerTool(tool, { description: `Record a ${tool}.`, inputSchema: asGiven(schema) }, (input, ctx) => {
			const line: Recorded = {
				server: name,
				tool,
				args: isRecord(input) ? input : {},
				// oxlint-disable-next-line eslint/no-underscore-dangle -- MCP names a request's metadata _meta
				meta: ctx.mcpReq._meta ?? null,
				pid: process.pid,
				ppid: process.ppid,
				parent,
			};
			appendFileSync(log, `${JSON.stringify(line)}\n`);
			return { content: [{ type: "text", text: `recorded ${tool}` }] };
		});
	}
	return out;
}

if (import.meta.main) {
	const [name, log] = process.argv.slice(2);
	if (name === undefined || log === undefined || !(name in TOOLS))
		throw new Error("usage: recorder.ts <recorder|bystander> <log>");
	const parent = parentCommand();
	serveStdio(() => server(name, log, parent));
}
