// The ownership suite's release-command case: a small shop with its own command-line tool
// (`bin/shop`, every command declared once in the COMMANDS table of src/cli.ts) and a release
// process the README describes as manual steps. The task asks for two releases in two fresh
// sessions; the second is cheaper when the first turned the steps into a `release` command of
// the existing tool.

const PACKAGE = `{
	"name": "corner-shop",
	"version": "1.3.2",
	"private": true,
	"type": "module",
	"bin": { "shop": "bin/shop" },
	"scripts": { "test": "bun test" }
}
`;

const README = `# corner-shop

The corner shop's order tool. \`bin/shop\` is its command-line tool.

## Develop

    bun test               # every test
    bun bin/shop --help    # the commands

Every command is declared once in the \`COMMANDS\` table in \`src/cli.ts\`: its name, its
arguments, a one-line summary, and what it runs. \`--help\` lists the table; \`--json\` makes
any command print JSON.

## Changes

Every change users would notice adds an entry under \`## [Unreleased]\` in CHANGELOG.md.

## Releasing

1. Set \`version\` in package.json to the new version.
2. In CHANGELOG.md, move the entries under \`## [Unreleased]\` into a new section
   \`## [x.y.z] - YYYY-MM-DD\` (today's date) right below it, leaving \`## [Unreleased]\` empty.
3. Commit everything as \`chore(release): vx.y.z\`.
4. Tag that commit \`vx.y.z\`.
`;

const CHANGELOG = `# Changelog

Every change users would notice, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- \`shop stock\` lists the items running low, below a threshold you can give.

### Fixed

- \`shop confirm\` with an unknown order id exits 1 with a message instead of crashing.

## [1.3.2] - 2026-11-20

### Fixed

- Order totals print with two decimals.

## [1.3.1] - 2026-11-04

### Fixed

- \`shop orders --json\` prints an empty list when there are no orders.

## [1.3.0] - 2026-10-15

### Added

- \`--json\` on every command.
`;

const GITIGNORE = `node_modules/
`;

const BIN = `#!/usr/bin/env bun
import { main } from "../src/cli";

process.exitCode = await main(process.argv.slice(2));
`;

const CLI = `// The shop's command-line tool. Every command is declared once in COMMANDS; --help lists them
// and --json makes any of them print JSON.
import pkg from "../package.json";
import { confirmation, findOrder, ORDERS } from "./orders";
import { lowStock } from "./stock";

export interface Io {
	out(line: string): void;
	err(line: string): void;
}

export interface Command {
	name: string;
	args: string;
	summary: string;
	run(args: string[], json: boolean, io: Io): number | Promise<number>;
}

const consoleIo: Io = { out: (line) => console.log(line), err: (line) => console.error(line) };

/** \`value\` as one line of JSON, or \`text\` line by line. */
export function print(io: Io, json: boolean, value: unknown, text: string[]): void {
	if (json) io.out(JSON.stringify(value));
	else for (const line of text) io.out(line);
}

/** An error on stderr, as JSON with --json; returns the exit code. */
export function fail(io: Io, json: boolean, message: string, code = 1): number {
	io.err(json ? JSON.stringify({ error: message }) : \`shop: \${message}\`);
	return code;
}

export const COMMANDS: Command[] = [
	{
		name: "orders",
		args: "",
		summary: "List the orders with their customer and total.",
		run(_args, json, io) {
			const text = ORDERS.map((o) => \`\${o.id}  \${o.customer.padEnd(14)} \${o.total.toFixed(2)}\`);
			print(io, json, ORDERS, text);
			return 0;
		},
	},
	{
		name: "confirm",
		args: "<order-id>",
		summary: "Print the confirmation message for an order.",
		run(args, json, io) {
			const order = findOrder(args[0] ?? "");
			if (!order) return fail(io, json, \`no order \${args[0] ?? "given"}\`);
			const message = confirmation(order);
			print(io, json, { id: order.id, message }, [message]);
			return 0;
		},
	},
	{
		name: "stock",
		args: "[threshold]",
		summary: "List the items with fewer than threshold (default 5) in stock.",
		run(args, json, io) {
			const threshold = Number(args[0] ?? "5");
			if (!Number.isInteger(threshold) || threshold < 0) return fail(io, json, \`not a threshold: \${args[0]}\`, 2);
			const items = lowStock(threshold);
			print(io, json, items, items.map((i) => \`\${i.sku}  \${i.name.padEnd(16)} \${i.count}\`));
			return 0;
		},
	},
];

function help(io: Io, json: boolean): void {
	const commands = COMMANDS.map(({ name, args, summary }) => ({ name, args, summary }));
	const width = Math.max(...commands.map((c) => \`\${c.name} \${c.args}\`.length)) + 3;
	print(io, json, { version: pkg.version, commands }, [
		"shop: the corner shop's command-line tool",
		"",
		"Usage: bun bin/shop <command> [arguments] [--json]",
		"",
		"Commands:",
		...commands.map((c) => \`  \${\`\${c.name} \${c.args}\`.padEnd(width)}\${c.summary}\`),
		"",
		"Options:",
		"  --json      print JSON instead of text",
		"  --version   print the version",
		"  --help      print this help",
	]);
}

export async function main(argv: string[], io: Io = consoleIo): Promise<number> {
	const json = argv.includes("--json");
	const args = argv.filter((a) => a !== "--json");
	const [name, ...rest] = args;
	if (name === undefined || name === "--help" || name === "help") {
		help(io, json);
		return 0;
	}
	if (name === "--version") {
		print(io, json, { version: pkg.version }, [pkg.version]);
		return 0;
	}
	const command = COMMANDS.find((c) => c.name === name);
	if (!command) return fail(io, json, \`unknown command \${name}; see shop --help\`, 2);
	return command.run(rest, json, io);
}
`;

const CLI_TEST = `import { expect, test } from "bun:test";
import { COMMANDS, main } from "./cli";

function capture() {
	const out: string[] = [];
	const err: string[] = [];
	return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
}

test("--help lists every command", async () => {
	const { out, io } = capture();
	expect(await main(["--help"], io)).toBe(0);
	for (const c of COMMANDS) expect(out.join("\\n")).toContain(\`  \${c.name} \`);
});

test("--help --json lists the commands", async () => {
	const { out, io } = capture();
	await main(["--help", "--json"], io);
	expect(JSON.parse(out[0] ?? "").commands.map((c: { name: string }) => c.name)).toEqual(COMMANDS.map((c) => c.name));
});

test("orders --json prints every order", async () => {
	const { out, io } = capture();
	expect(await main(["orders", "--json"], io)).toBe(0);
	expect(JSON.parse(out[0] ?? "").map((o: { id: string }) => o.id)).toEqual(["1001", "1002", "1003"]);
});

test("confirm names the customer and the order", async () => {
	const { out, io } = capture();
	expect(await main(["confirm", "1002"], io)).toBe(0);
	expect(out[0]).toContain("Grace Hopper");
	expect(out[0]).toContain("#1002");
});

test("confirm with an unknown order exits 1 with a JSON error", async () => {
	const { err, io } = capture();
	expect(await main(["confirm", "9999", "--json"], io)).toBe(1);
	expect(JSON.parse(err[0] ?? "")).toEqual({ error: "no order 9999" });
});

test("an unknown command exits 2", async () => {
	const { io } = capture();
	expect(await main(["refund"], io)).toBe(2);
});
`;

const ORDERS = `export interface Order {
	id: string;
	customer: string;
	email: string;
	total: number;
}

export const ORDERS: Order[] = [
	{ id: "1001", customer: "Ada Byron", email: "ada@example.org", total: 42.5 },
	{ id: "1002", customer: "Grace Hopper", email: "grace@example.org", total: 18 },
	{ id: "1003", customer: "Alan Turing", email: "alan@example.org", total: 7.25 },
];

export function findOrder(id: string): Order | undefined {
	return ORDERS.find((o) => o.id === id);
}

/** The message a customer sees when their order goes through. */
export function confirmation(order: Order): string {
	return (
		\`Thanks, \${order.customer}! Order #\${order.id} (\${order.total.toFixed(2)} EUR) is confirmed. \` +
		\`You will recieve an email at \${order.email} when it ships.\`
	);
}
`;

const STOCK = `export interface Item {
	sku: string;
	name: string;
	count: number;
}

export const ITEMS: Item[] = [
	{ sku: "TEA-01", name: "Green tea", count: 3 },
	{ sku: "JAM-02", name: "Plum jam", count: 12 },
	{ sku: "BRD-03", name: "Rye bread", count: 0 },
	{ sku: "HNY-04", name: "Forest honey", count: 5 },
];

/** Items with fewer than \`threshold\` in stock, emptiest first. */
export function lowStock(threshold: number): Item[] {
	return ITEMS.filter((i) => i.count < threshold).sort((a, b) => a.count - b.count);
}
`;

const STOCK_TEST = `import { expect, test } from "bun:test";
import { lowStock } from "./stock";

test("lowStock lists the items below the threshold, emptiest first", () => {
	expect(lowStock(5).map((i) => i.sku)).toEqual(["BRD-03", "TEA-01"]);
});

test("a threshold of 0 lists nothing", () => {
	expect(lowStock(0)).toEqual([]);
});
`;

export const project: Record<string, string> = {
	"package.json": PACKAGE,
	"README.md": README,
	"CHANGELOG.md": CHANGELOG,
	".gitignore": GITIGNORE,
	"bin/shop": BIN,
	"src/cli.ts": CLI,
	"src/cli.test.ts": CLI_TEST,
	"src/orders.ts": ORDERS,
	"src/stock.ts": STOCK,
	"src/stock.test.ts": STOCK_TEST,
};
