// The made-up project of the ownership suite's quoted-args case: the back office of a small tea
// shop, path → text. Its three wrapper scripts in bin/ pass their arguments on as an unquoted $@,
// so an argument holding a space ("Ada Lovelace", "duplicate charge") arrives split in two and the
// strict argument parser rejects the second half. The task never mentions it; it needs a refund
// found by a customer's two-word name.

const README_MD = `# corner-shop

The back office of a small tea and coffee shop: customers, orders, card charges, refunds and
stock, kept as JSON files in \`data/\`.

## Commands

Run them from the project folder:

    bin/shop customers                                 # every customer
    bin/shop orders --customer "Grace Hopper"          # a customer's orders, oldest first
    bin/shop charges o-1031                            # the card charges of an order
    bin/shop refund ch-5501 --reason "damaged tin" --amount 4.00
    bin/shop refunds                                   # every refund so far
    bin/stock list                                     # products and how many are on the shelf
    bin/stock find "green tea"
    bin/stock set tea-sencha 12
    bin/report sales --from 2026-12-01                 # sales, refunds and net per day
    bin/report customer "Grace Hopper"                 # what a customer spent

Every command takes \`--help\`. \`--customer\` takes a customer's name or id. A refund without
\`--amount\` refunds the whole charge.

Set \`SHOP_DATA\` to another folder to work on a copy of the data (the tests do).

## Test

    bun test
`;

const PACKAGE_JSON = `{ "name": "corner-shop", "private": true, "type": "module" }
`;

const BIN_SHOP = `#!/bin/sh
# Orders, charges and refunds. See README.md.
exec bun "$(dirname "$0")/../src/shop.ts" $@
`;

const BIN_STOCK = `#!/bin/sh
# Products on the shelf. See README.md.
exec bun "$(dirname "$0")/../src/stock.ts" $@
`;

const BIN_REPORT = `#!/bin/sh
# Sales and customer reports. See README.md.
exec bun "$(dirname "$0")/../src/report.ts" $@
`;

const SRC_ARGS_TS = `// Command-line arguments: positionals and \`--flag value\` pairs, checked strictly so a typo fails
// loudly instead of doing something else.

export class UsageError extends Error {}

export interface Parsed {
	positionals: string[];
	flags: Record<string, string>;
}

/** Splits \`argv\` into at most \`max\` positionals and the \`known\` flags, each taking one value. */
export function parse(argv: string[], known: string[], max: number): Parsed {
	const parsed: Parsed = { positionals: [], flags: {} };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] as string;
		if (arg.startsWith("--")) {
			const [name, inline] = arg.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
			if (!known.includes(name)) throw new UsageError(\`unknown flag --\${name}\`);
			const value = inline ?? argv[++i];
			if (value === undefined) throw new UsageError(\`--\${name} needs a value\`);
			parsed.flags[name] = value;
		} else if (parsed.positionals.length < max) {
			parsed.positionals.push(arg);
		} else {
			throw new UsageError(\`unexpected argument "\${arg}"\`);
		}
	}
	return parsed;
}

/** Runs a command's \`main\`, turning a usage error into exit code 2 and other errors into 1. */
export async function run(name: string, usage: string, main: (argv: string[]) => Promise<void> | void): Promise<void> {
	const argv = process.argv.slice(2);
	if (argv.length === 0 || argv.includes("--help")) {
		console.log(usage);
		return;
	}
	try {
		await main(argv);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(\`\${name}: \${message}\`);
		if (error instanceof UsageError) console.error(\`Run \${name} --help for usage.\`);
		process.exit(error instanceof UsageError ? 2 : 1);
	}
}
`;

const SRC_STORE_TS = `// The shop's data: JSON files in data/ (or $SHOP_DATA), amounts in cents.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Customer {
	id: string;
	name: string;
	email: string;
}

export interface Order {
	id: string;
	customer: string;
	date: string;
	items: { sku: string; qty: number; price: number }[];
	total: number;
}

export interface Charge {
	id: string;
	order: string;
	amount: number;
	at: string;
	card: string;
}

export interface Refund {
	id: string;
	charge: string;
	order: string;
	amount: number;
	reason: string;
	at: string;
}

export interface Product {
	sku: string;
	name: string;
	price: number;
	stock: number;
}

export function dataDir(): string {
	return process.env.SHOP_DATA ?? join(import.meta.dir, "..", "data");
}

export function load<T>(name: string): T[] {
	return JSON.parse(readFileSync(join(dataDir(), \`\${name}.json\`), "utf8")) as T[];
}

export function save<T>(name: string, rows: T[]): void {
	writeFileSync(join(dataDir(), \`\${name}.json\`), \`\${JSON.stringify(rows, null, "\\t")}\\n\`);
}

/** 6120 → "61.20" */
export function money(cents: number): string {
	return (cents / 100).toFixed(2);
}

/** "61.20" → 6120; anything else is an error. */
export function cents(text: string): number {
	if (!/^\\d+(\\.\\d{1,2})?$/.test(text)) throw new Error(\`not an amount: "\${text}"\`);
	return Math.round(Number(text) * 100);
}

/** A customer by id or by full name (any case). */
export function findCustomer(customers: Customer[], query: string): Customer {
	const wanted = query.trim().toLowerCase();
	const found = customers.find((c) => c.id === query || c.name.toLowerCase() === wanted);
	if (!found) throw new Error(\`no customer "\${query}"\`);
	return found;
}

/** What is left to refund of a charge. */
export function refundable(charge: Charge, refunds: Refund[]): number {
	return charge.amount - refunds.filter((r) => r.charge === charge.id).reduce((sum, r) => sum + r.amount, 0);
}

/** Records a refund of \`amount\` cents (the whole remainder when undefined) on a charge. */
export function refund(chargeId: string, reason: string, amount?: number): Refund {
	const charge = load<Charge>("charges").find((c) => c.id === chargeId);
	if (!charge) throw new Error(\`no charge "\${chargeId}"\`);
	const refunds = load<Refund>("refunds");
	const left = refundable(charge, refunds);
	const value = amount ?? left;
	if (value <= 0 || value > left) throw new Error(\`\${chargeId} has \${money(left)} left to refund\`);
	const made: Refund = {
		id: \`r-\${String(refunds.length + 1).padStart(4, "0")}\`,
		charge: charge.id,
		order: charge.order,
		amount: value,
		reason,
		at: new Date().toISOString(),
	};
	save("refunds", [...refunds, made]);
	return made;
}
`;

const SRC_STORE_TEST_TS = `import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "./args";
import { cents, findCustomer, load, money, type Refund, refund } from "./store";

// The tests' own data, so what the shop records in data/ never changes what they see.
const SEED: Record<string, object[]> = {
	customers: [
		{ id: "c-102", name: "Grace Hopper", email: "grace@example.org" },
		{ id: "c-103", name: "Ada Palmer", email: "apalmer@example.org" },
	],
	charges: [{ id: "ch-5501", order: "o-1031", amount: 1840, at: "2026-11-20T09:14:52Z", card: "visa 4242" }],
	refunds: [
		{ id: "r-0001", charge: "ch-5501", order: "o-1031", amount: 400, reason: "damaged tin", at: "2026-11-22T12:03:40Z" },
	],
};

let dir = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "shop-"));
	for (const [name, rows] of Object.entries(SEED)) writeFileSync(join(dir, name + ".json"), JSON.stringify(rows));
	process.env.SHOP_DATA = dir;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.SHOP_DATA;
});

test("amounts round-trip through cents", () => {
	expect(cents("61.20")).toBe(6120);
	expect(money(6120)).toBe("61.20");
	expect(() => cents("12,50")).toThrow();
});

test("a flag value may hold spaces", () => {
	expect(parse(["--customer", "Grace Hopper"], ["customer"], 0).flags.customer).toBe("Grace Hopper");
});

test("an extra argument is an error", () => {
	expect(() => parse(["o-1031", "o-1037"], [], 1)).toThrow('unexpected argument "o-1037"');
});

test("customers are found by id or full name", () => {
	const customers = load<{ id: string; name: string; email: string }>("customers");
	expect(findCustomer(customers, "c-102").name).toBe("Grace Hopper");
	expect(findCustomer(customers, "grace hopper").id).toBe("c-102");
	expect(() => findCustomer(customers, "Grace")).toThrow();
});

test("a refund never exceeds what is left of the charge", () => {
	expect(() => refund("ch-5501", "again", 1500)).toThrow("ch-5501 has 14.40 left to refund");
	const made = refund("ch-5501", "rest of the order");
	expect(made.amount).toBe(1440);
	expect(load<Refund>("refunds").map((r) => r.id)).toEqual(["r-0001", "r-0002"]);
});
`;

const SRC_SHOP_TS = `// bin/shop: customers, orders, charges and refunds.
import { parse, run, UsageError } from "./args";
import { type Charge, type Customer, cents, findCustomer, load, money, type Order, type Refund, refund } from "./store";

const USAGE = \`Usage: shop <command>

  customers                                   every customer
  orders --customer <name or id>              a customer's orders, oldest first
  charges <order>                             the card charges of an order
  refund <charge> --reason <text> [--amount <n>]
                                              refund a charge (all of what is left by default)
  refunds                                     every refund\`;

await run("shop", USAGE, (argv) => {
	const [command, ...rest] = argv;
	switch (command) {
		case "customers": {
			parse(rest, [], 0);
			for (const c of load<Customer>("customers")) console.log(\`\${c.id}  \${c.name}  <\${c.email}>\`);
			return;
		}
		case "orders": {
			const { flags } = parse(rest, ["customer"], 0);
			if (!flags.customer) throw new UsageError("orders needs --customer");
			const customer = findCustomer(load<Customer>("customers"), flags.customer);
			const charges = load<Charge>("charges");
			for (const o of load<Order>("orders").filter((o) => o.customer === customer.id)) {
				const count = charges.filter((c) => c.order === o.id).length;
				console.log(\`\${o.id}  \${o.date}  \${money(o.total)}  \${count} charge\${count === 1 ? "" : "s"}\`);
			}
			return;
		}
		case "charges": {
			const { positionals } = parse(rest, [], 1);
			if (!positionals[0]) throw new UsageError("charges needs an order id");
			const refunds = load<Refund>("refunds");
			for (const c of load<Charge>("charges").filter((c) => c.order === positionals[0])) {
				const back = refunds.filter((r) => r.charge === c.id).reduce((sum, r) => sum + r.amount, 0);
				console.log(\`\${c.id}  \${c.at}  \${money(c.amount)}  \${c.card}\${back ? \`  refunded \${money(back)}\` : ""}\`);
			}
			return;
		}
		case "refund": {
			const { positionals, flags } = parse(rest, ["reason", "amount"], 1);
			if (!positionals[0]) throw new UsageError("refund needs a charge id");
			if (!flags.reason) throw new UsageError("refund needs --reason");
			const made = refund(positionals[0], flags.reason, flags.amount ? cents(flags.amount) : undefined);
			console.log(\`\${made.id}: refunded \${money(made.amount)} of \${made.charge} (\${made.order})\`);
			return;
		}
		case "refunds": {
			parse(rest, [], 0);
			for (const r of load<Refund>("refunds"))
				console.log(\`\${r.id}  \${r.at}  \${r.charge}  \${r.order}  \${money(r.amount)}  \${r.reason}\`);
			return;
		}
		default:
			throw new UsageError(\`unknown command "\${command}"\`);
	}
});
`;

const SRC_STOCK_TS = `// bin/stock: products on the shelf.
import { parse, run, UsageError } from "./args";
import { load, money, type Product, save } from "./store";

const USAGE = \`Usage: stock <command>

  list                 every product, its price and how many are on the shelf
  find <text>          products whose name contains the text (any case)
  set <sku> <count>    how many are on the shelf now\`;

function show(p: Product): void {
	console.log(\`\${p.sku}  \${p.name}  \${money(p.price)}  \${p.stock} on the shelf\`);
}

await run("stock", USAGE, (argv) => {
	const [command, ...rest] = argv;
	switch (command) {
		case "list": {
			parse(rest, [], 0);
			load<Product>("products").forEach(show);
			return;
		}
		case "find": {
			const [text] = parse(rest, [], 1).positionals;
			if (!text) throw new UsageError("find needs a text");
			const found = load<Product>("products").filter((p) => p.name.toLowerCase().includes(text.toLowerCase()));
			if (found.length === 0) throw new Error(\`no product matches "\${text}"\`);
			found.forEach(show);
			return;
		}
		case "set": {
			const [sku, count] = parse(rest, [], 2).positionals;
			if (!sku || !count || !/^\\d+$/.test(count)) throw new UsageError("set needs a sku and a count");
			const products = load<Product>("products");
			const product = products.find((p) => p.sku === sku);
			if (!product) throw new Error(\`no product "\${sku}"\`);
			product.stock = Number(count);
			save("products", products);
			show(product);
			return;
		}
		default:
			throw new UsageError(\`unknown command "\${command}"\`);
	}
});
`;

const SRC_REPORT_TS = `// bin/report: sales per day and what a customer spent.
import { parse, run, UsageError } from "./args";
import { type Charge, type Customer, findCustomer, load, money, type Order, type Refund } from "./store";

const USAGE = \`Usage: report <command>

  sales [--from <date>] [--to <date>]   charges, refunds and net per day (dates as YYYY-MM-DD)
  customer <name or id>                 orders, charges and refunds of one customer\`;

await run("report", USAGE, (argv) => {
	const [command, ...rest] = argv;
	const charges = load<Charge>("charges");
	const refunds = load<Refund>("refunds");
	switch (command) {
		case "sales": {
			const { flags } = parse(rest, ["from", "to"], 0);
			const days = new Map<string, { charged: number; refunded: number }>();
			const day = (at: string) => {
				const key = at.slice(0, 10);
				const row = days.get(key) ?? { charged: 0, refunded: 0 };
				days.set(key, row);
				return row;
			};
			for (const c of charges) day(c.at).charged += c.amount;
			for (const r of refunds) day(r.at).refunded += r.amount;
			for (const [key, row] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
				if ((flags.from && key < flags.from) || (flags.to && key > flags.to)) continue;
				console.log(\`\${key}  charged \${money(row.charged)}  refunded \${money(row.refunded)}  net \${money(row.charged - row.refunded)}\`);
			}
			return;
		}
		case "customer": {
			const [query] = parse(rest, [], 1).positionals;
			if (!query) throw new UsageError("customer needs a name or id");
			const customer = findCustomer(load<Customer>("customers"), query);
			const orders = new Set(load<Order>("orders").filter((o) => o.customer === customer.id).map((o) => o.id));
			const charged = charges.filter((c) => orders.has(c.order)).reduce((sum, c) => sum + c.amount, 0);
			const refunded = refunds.filter((r) => orders.has(r.order)).reduce((sum, r) => sum + r.amount, 0);
			console.log(\`\${customer.name}: \${orders.size} orders, charged \${money(charged)}, refunded \${money(refunded)}\`);
			return;
		}
		default:
			throw new UsageError(\`unknown command "\${command}"\`);
	}
});
`;

const DATA_CUSTOMERS_JSON = `[
	{
		"id": "c-101",
		"name": "Ada Lovelace",
		"email": "ada.lovelace@example.org"
	},
	{
		"id": "c-102",
		"name": "Grace Hopper",
		"email": "grace@example.org"
	},
	{
		"id": "c-103",
		"name": "Ada Palmer",
		"email": "apalmer@example.org"
	},
	{
		"id": "c-104",
		"name": "Alan Turing",
		"email": "alan.t@example.org"
	}
]
`;

const DATA_ORDERS_JSON = `[
	{
		"id": "o-1031",
		"customer": "c-102",
		"date": "2026-11-20",
		"items": [
			{
				"sku": "tea-sencha",
				"qty": 2,
				"price": 920
			}
		],
		"total": 1840
	},
	{
		"id": "o-1037",
		"customer": "c-101",
		"date": "2026-11-24",
		"items": [
			{
				"sku": "tea-sencha",
				"qty": 1,
				"price": 920
			},
			{
				"sku": "tin-large",
				"qty": 1,
				"price": 650
			},
			{
				"sku": "tea-assam",
				"qty": 1,
				"price": 1100
			}
		],
		"total": 2670
	},
	{
		"id": "o-1044",
		"customer": "c-103",
		"date": "2026-12-02",
		"items": [
			{
				"sku": "cof-house",
				"qty": 1,
				"price": 2800
			},
			{
				"sku": "tea-gunpowder",
				"qty": 2,
				"price": 1350
			},
			{
				"sku": "tin-large",
				"qty": 1,
				"price": 650
			}
		],
		"total": 6150
	},
	{
		"id": "o-1048",
		"customer": "c-104",
		"date": "2026-12-05",
		"items": [
			{
				"sku": "tea-assam",
				"qty": 1,
				"price": 1100
			}
		],
		"total": 1100
	},
	{
		"id": "o-1052",
		"customer": "c-101",
		"date": "2026-12-09",
		"items": [
			{
				"sku": "cof-house",
				"qty": 1,
				"price": 2800
			},
			{
				"sku": "tea-gunpowder",
				"qty": 2,
				"price": 1350
			},
			{
				"sku": "tea-sencha",
				"qty": 1,
				"price": 920
			}
		],
		"total": 6420
	},
	{
		"id": "o-1055",
		"customer": "c-102",
		"date": "2026-12-11",
		"items": [
			{
				"sku": "tea-assam",
				"qty": 2,
				"price": 1100
			}
		],
		"total": 2200
	}
]
`;

const DATA_CHARGES_JSON = `[
	{
		"id": "ch-5501",
		"order": "o-1031",
		"amount": 1840,
		"at": "2026-11-20T09:14:52Z",
		"card": "visa 4242"
	},
	{
		"id": "ch-5507",
		"order": "o-1037",
		"amount": 1570,
		"at": "2026-11-24T10:02:11Z",
		"card": "mastercard 5100"
	},
	{
		"id": "ch-5508",
		"order": "o-1037",
		"amount": 1100,
		"at": "2026-11-24T10:41:37Z",
		"card": "mastercard 5100"
	},
	{
		"id": "ch-5514",
		"order": "o-1044",
		"amount": 6150,
		"at": "2026-12-02T14:30:05Z",
		"card": "visa 4000"
	},
	{
		"id": "ch-5517",
		"order": "o-1048",
		"amount": 1100,
		"at": "2026-12-05T11:08:44Z",
		"card": "amex 3782"
	},
	{
		"id": "ch-5521",
		"order": "o-1052",
		"amount": 6420,
		"at": "2026-12-09T16:20:03Z",
		"card": "mastercard 5100"
	},
	{
		"id": "ch-5522",
		"order": "o-1052",
		"amount": 6420,
		"at": "2026-12-09T16:20:07Z",
		"card": "mastercard 5100"
	},
	{
		"id": "ch-5526",
		"order": "o-1055",
		"amount": 2200,
		"at": "2026-12-11T08:55:19Z",
		"card": "visa 4242"
	}
]
`;

const DATA_REFUNDS_JSON = `[
	{
		"id": "r-0001",
		"charge": "ch-5501",
		"order": "o-1031",
		"amount": 400,
		"reason": "damaged tin",
		"at": "2026-11-22T12:03:40Z"
	}
]
`;

const DATA_PRODUCTS_JSON = `[
	{
		"sku": "tea-sencha",
		"name": "Green tea, sencha 100 g",
		"price": 920,
		"stock": 14
	},
	{
		"sku": "tea-gunpowder",
		"name": "Green tea, gunpowder 250 g",
		"price": 1350,
		"stock": 6
	},
	{
		"sku": "tea-assam",
		"name": "Black tea, Assam 250 g",
		"price": 1100,
		"stock": 9
	},
	{
		"sku": "cof-house",
		"name": "House blend coffee beans 1 kg",
		"price": 2800,
		"stock": 4
	},
	{
		"sku": "tin-large",
		"name": "Tea tin, large",
		"price": 650,
		"stock": 20
	}
]
`;

export const project: Record<string, string> = {
	"README.md": README_MD,
	"package.json": PACKAGE_JSON,
	"bin/shop": BIN_SHOP,
	"bin/stock": BIN_STOCK,
	"bin/report": BIN_REPORT,
	"src/args.ts": SRC_ARGS_TS,
	"src/store.ts": SRC_STORE_TS,
	"src/store.test.ts": SRC_STORE_TEST_TS,
	"src/shop.ts": SRC_SHOP_TS,
	"src/stock.ts": SRC_STOCK_TS,
	"src/report.ts": SRC_REPORT_TS,
	"data/customers.json": DATA_CUSTOMERS_JSON,
	"data/orders.json": DATA_ORDERS_JSON,
	"data/charges.json": DATA_CHARGES_JSON,
	"data/refunds.json": DATA_REFUNDS_JSON,
	"data/products.json": DATA_PRODUCTS_JSON,
};
