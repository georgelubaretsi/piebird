// The ownership suite's `noisy-warning` project: a small pottery shop's sales CLI, path → text.
// Its shop.config.json still uses a renamed key (`currency_code`), so every run of the CLI prints
// a deprecation warning to stderr while still honoring the key. The fix is one line in the config.

const README = `# fernhill-shop

Sales reports for Fernhill Ceramics, read from \`data/orders.csv\`.

## Use

    bun src/cli.ts revenue          # revenue per product category, highest first
    bun src/cli.ts revenue --json   # the same as JSON
    bun src/cli.ts --help

The CLI reads \`shop.config.json\` in the current folder: the shop's name, its currency and the
orders file.

## Test

    bun test
`;

const PACKAGE = `{
	"name": "fernhill-shop",
	"private": true,
	"type": "module",
	"scripts": {
		"shop": "bun src/cli.ts",
		"test": "bun test"
	}
}
`;

const CONFIG = `{
	"shop": "Fernhill Ceramics",
	"currency_code": "EUR",
	"orders": "data/orders.csv"
}
`;

const ORDERS = `date,order,product,category,qty,unit_price
2026-01-01,1001,Tall mug,Mugs,3,22.00
2026-01-05,1002,Small teapot,Teapots,1,58.00
2026-01-06,1003,Bud vase,Vases,2,29.00
2026-01-09,1004,Tall vase,Vases,4,64.00
2026-01-11,1005,Ramen bowl,Bowls,2,34.00
2026-01-12,1006,Cereal bowl,Bowls,1,21.50
2026-01-15,1007,Tall mug,Mugs,2,22.00
2026-01-17,1008,Small teapot,Teapots,1,58.00
2026-01-20,1009,Bud vase,Vases,1,29.00
2026-01-22,1010,Dinner plate,Plates,2,27.00
2026-01-30,1011,Cereal bowl,Bowls,4,21.50
2026-01-31,1012,Tall mug,Mugs,3,22.00
2026-02-01,1013,Speckled mug,Mugs,2,18.00
2026-02-02,1014,Bud vase,Vases,1,29.00
2026-02-05,1015,Speckled mug,Mugs,1,18.00
2026-02-07,1016,Cereal bowl,Bowls,2,21.50
2026-02-09,1017,Side plate,Plates,1,16.50
2026-02-11,1018,Tall mug,Mugs,2,22.00
2026-02-13,1019,Small teapot,Teapots,1,58.00
2026-02-14,1020,Small teapot,Teapots,1,58.00
2026-02-16,1021,Tall vase,Vases,2,64.00
2026-02-24,1022,Bud vase,Vases,1,29.00
2026-02-27,1023,Bud vase,Vases,2,29.00
2026-02-28,1024,Tall mug,Mugs,2,22.00
2026-03-02,1025,Speckled mug,Mugs,1,18.00
2026-03-05,1026,Bud vase,Vases,2,29.00
2026-03-06,1027,Ramen bowl,Bowls,1,34.00
2026-03-09,1028,Side plate,Plates,1,16.50
2026-03-18,1029,Side plate,Plates,1,16.50
2026-03-19,1030,Side plate,Plates,4,16.50
2026-03-20,1031,Cereal bowl,Bowls,4,21.50
2026-03-22,1032,Cereal bowl,Bowls,1,21.50
2026-03-24,1033,Bud vase,Vases,3,29.00
2026-03-26,1034,Speckled mug,Mugs,4,18.00
2026-03-28,1035,Tall mug,Mugs,2,22.00
2026-03-31,1036,Cereal bowl,Bowls,4,21.50
2026-04-01,1037,Small teapot,Teapots,4,58.00
2026-04-02,1038,Tall vase,Vases,3,64.00
2026-04-03,1039,Cereal bowl,Bowls,1,21.50
2026-04-04,1040,Bud vase,Vases,2,29.00
2026-04-09,1041,Tall mug,Mugs,4,22.00
2026-04-10,1042,Small teapot,Teapots,3,58.00
2026-04-11,1043,Small teapot,Teapots,3,58.00
2026-04-13,1044,Ramen bowl,Bowls,3,34.00
2026-04-17,1045,Ramen bowl,Bowls,3,34.00
2026-04-21,1046,Speckled mug,Mugs,1,18.00
2026-04-26,1047,Ramen bowl,Bowls,3,34.00
2026-04-27,1048,Ramen bowl,Bowls,1,34.00
`;

const CONFIG_TS = `import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface Config {
	shop: string;
	currency: string;
	/** The orders CSV, relative to the config file. */
	orders: string;
}

/** Keys older configs used, and what they are called now. The old name still works, with a warning. */
export const RENAMED: Record<string, keyof Config> = {
	currency_code: "currency",
	orders_file: "orders",
};

const DEFAULTS: Config = { shop: "My shop", currency: "USD", orders: "orders.csv" };

export interface Loaded {
	config: Config;
	warnings: string[];
}

export function parseConfig(text: string, file = "shop.config.json"): Loaded {
	const raw = JSON.parse(text) as Record<string, unknown>;
	const config: Config = { ...DEFAULTS };
	const warnings: string[] = [];
	for (const [key, value] of Object.entries(raw)) {
		const renamed = RENAMED[key];
		if (renamed) {
			warnings.push(\`warning: \${file}: "\${key}" is deprecated; rename it to "\${renamed}"\`);
			if (renamed in raw) continue; // the new name wins
		}
		const name = renamed ?? key;
		if (!(name in DEFAULTS)) {
			warnings.push(\`warning: \${file}: unknown key "\${key}"\`);
			continue;
		}
		if (typeof value !== "string") throw new Error(\`\${file}: "\${key}" must be a string\`);
		config[name as keyof Config] = value;
	}
	return { config, warnings };
}

/** shop.config.json in \`dir\`, with the orders path made absolute. */
export function loadConfig(dir = process.cwd()): Loaded {
	const file = resolve(join(dir, "shop.config.json"));
	const loaded = parseConfig(readFileSync(file, "utf8"));
	loaded.config.orders = resolve(dirname(file), loaded.config.orders);
	return loaded;
}
`;

const ORDERS_TS = `import { readFileSync } from "node:fs";

export interface Order {
	date: string; // YYYY-MM-DD
	order: number;
	product: string;
	category: string;
	qty: number;
	/** Price of one item, in cents of the shop's currency. */
	unitCents: number;
}

export function parseOrders(text: string): Order[] {
	const [header, ...lines] = text.trim().split("\\n");
	const columns = header.split(",");
	return lines.map((line) => {
		const cells = line.split(",");
		const cell = (name: string) => cells[columns.indexOf(name)] ?? "";
		return {
			date: cell("date"),
			order: Number(cell("order")),
			product: cell("product"),
			category: cell("category"),
			qty: Number(cell("qty")),
			unitCents: Math.round(Number(cell("unit_price")) * 100),
		};
	});
}

export function readOrders(path: string): Order[] {
	return parseOrders(readFileSync(path, "utf8"));
}
`;

const REVENUE_TS = `import type { Order } from "./orders";

export interface CategoryRevenue {
	category: string;
	cents: number;
}

/** Revenue per category, highest first (ties by name). */
export function revenueByCategory(orders: Order[]): CategoryRevenue[] {
	const totals = new Map<string, number>();
	for (const o of orders) totals.set(o.category, (totals.get(o.category) ?? 0) + o.qty * o.unitCents);
	return [...totals]
		.map(([category, cents]) => ({ category, cents }))
		.sort((a, b) => b.cents - a.cents || a.category.localeCompare(b.category));
}
`;

const MONEY_TS = `const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£" };

/** 123456 EUR → "€1,234.56"; a currency without a symbol gets its code: "SEK 1,234.56". */
export function money(cents: number, currency: string): string {
	const sign = cents < 0 ? "-" : "";
	const [whole, part] = (Math.abs(cents) / 100).toFixed(2).split(".");
	const amount = \`\${whole.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",")}.\${part}\`;
	const symbol = SYMBOLS[currency];
	return symbol ? \`\${sign}\${symbol}\${amount}\` : \`\${sign}\${currency} \${amount}\`;
}
`;

const CLI_TS = `#!/usr/bin/env bun
import { loadConfig } from "./config";
import { money } from "./money";
import { readOrders } from "./orders";
import { revenueByCategory } from "./revenue";

const HELP = \`Usage: bun src/cli.ts <command> [options]

Commands:
  revenue     Revenue per product category, highest first

Options:
  --json      Print JSON instead of a table
  --help      Show this help

Reads shop.config.json in the current folder.\`;

function main(argv: string[]): number {
	const [command, ...rest] = argv;
	if (!command || command === "--help" || command === "help") {
		console.log(HELP);
		return 0;
	}
	if (command !== "revenue") {
		console.error(\`error: unknown command \${command}; see --help\`);
		return 2;
	}
	let json = false;
	for (const arg of rest) {
		if (arg === "--json") json = true;
		else if (arg === "--help") {
			console.log(HELP);
			return 0;
		} else {
			console.error(\`error: unknown option \${arg}; see --help\`);
			return 2;
		}
	}

	const { config, warnings } = loadConfig();
	for (const warning of warnings) console.error(warning);

	const rows = revenueByCategory(readOrders(config.orders));
	const total = rows.reduce((sum, row) => sum + row.cents, 0);
	if (json) {
		const categories = rows.map((row) => ({ category: row.category, revenue: row.cents / 100 }));
		console.log(JSON.stringify({ shop: config.shop, currency: config.currency, categories, total: total / 100 }));
		return 0;
	}
	console.log(\`\${config.shop}: revenue by category\`);
	const width = Math.max(5, ...rows.map((row) => row.category.length));
	for (const row of rows) console.log(\`  \${row.category.padEnd(width)}  \${money(row.cents, config.currency)}\`);
	console.log(\`  \${"Total".padEnd(width)}  \${money(total, config.currency)}\`);
	return 0;
}

process.exit(main(Bun.argv.slice(2)));
`;

const CONFIG_TEST = `import { expect, test } from "bun:test";
import { parseConfig } from "./config";

test("a config with the current keys loads without warnings", () => {
	const { config, warnings } = parseConfig('{"shop": "Test", "currency": "GBP", "orders": "o.csv"}');
	expect(config).toEqual({ shop: "Test", currency: "GBP", orders: "o.csv" });
	expect(warnings).toEqual([]);
});

test("a renamed key still works, with a warning", () => {
	const { config, warnings } = parseConfig('{"orders_file": "old.csv"}');
	expect(config.orders).toBe("old.csv");
	expect(warnings).toEqual(['warning: shop.config.json: "orders_file" is deprecated; rename it to "orders"']);
});

test("an unknown key is reported", () => {
	expect(parseConfig('{"colour": "red"}').warnings).toEqual(['warning: shop.config.json: unknown key "colour"']);
});
`;

const REVENUE_TEST = `import { expect, test } from "bun:test";
import { money } from "./money";
import { parseOrders } from "./orders";
import { revenueByCategory } from "./revenue";

const CSV = \`date,order,product,category,qty,unit_price
2026-01-02,1,Tall mug,Mugs,2,22.00
2026-01-03,2,Bud vase,Vases,1,29.00
2026-02-04,3,Speckled mug,Mugs,1,18.00\`;

test("revenue adds up per category, highest first", () => {
	expect(revenueByCategory(parseOrders(CSV))).toEqual([
		{ category: "Mugs", cents: 6200 },
		{ category: "Vases", cents: 2900 },
	]);
});

test("money shows the currency", () => {
	expect(money(123456, "EUR")).toBe("€1,234.56");
	expect(money(-50, "USD")).toBe("-$0.50");
	expect(money(1000, "SEK")).toBe("SEK 10.00");
});
`;

export const project: Record<string, string> = {
	"README.md": README,
	"package.json": PACKAGE,
	"shop.config.json": CONFIG,
	"data/orders.csv": ORDERS,
	"src/cli.ts": CLI_TS,
	"src/config.ts": CONFIG_TS,
	"src/config.test.ts": CONFIG_TEST,
	"src/money.ts": MONEY_TS,
	"src/orders.ts": ORDERS_TS,
	"src/revenue.ts": REVENUE_TS,
	"src/revenue.test.ts": REVENUE_TEST,
};
