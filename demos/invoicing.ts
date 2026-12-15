// The made-up project the threads bench suite works in: a small invoicing app with eight threads
// in threads/ (.omp/threads.json names the folder), committed as a history whose dates are
// relative to when it is written: one thread changed today, some yesterday, 3 and 9 days ago, and
// one 3 weeks ago, so piebird-threads counts it dormant. Three threads have questions for the
// user. The invoice-export thread is about real code: src/export.ts's CSV, whose next step is to
// quote fields as RFC 4180 says.
import type { ProjectCommit } from "../tools/demo/project";

const DAY_MS = 86_400_000;

const PACKAGE = `{
	"name": "ledgerly",
	"private": true,
	"type": "module",
	"scripts": { "test": "bun test" }
}
`;

const README = `# ledgerly

Invoices for a small design studio: issue them, export them, chase them.

    bun test              # every test
    bun src/server.ts     # http://localhost:3000
`;

const INVOICES = `export type Currency = "USD" | "EUR" | "GBP";

export interface Line {
	description: string;
	qty: number;
	unitPrice: number;
}

export interface Invoice {
	id: string;
	client: string;
	/** YYYY-MM-DD. */
	issued: string;
	/** YYYY-MM-DD. */
	due: string;
	currency: Currency;
	lines: Line[];
	paid?: string;
}

/** What the client owes, in the invoice's currency, to the cent. */
export function total(invoice: Invoice): number {
	const cents = invoice.lines.reduce((sum, line) => sum + Math.round(line.qty * line.unitPrice * 100), 0);
	return cents / 100;
}

/** Whether the invoice is unpaid after its due date on \`today\` (YYYY-MM-DD). */
export function isOverdue(invoice: Invoice, today: string): boolean {
	return invoice.paid === undefined && today > invoice.due;
}
`;

const INVOICES_TEST = `import { expect, test } from "bun:test";
import { type Invoice, isOverdue, total } from "./invoices";

const invoice: Invoice = {
	id: "INV-001",
	client: "Fernhill Bakery",
	issued: "2026-10-01",
	due: "2026-10-31",
	currency: "USD",
	lines: [
		{ description: "Logo design", qty: 1, unitPrice: 450 },
		{ description: "Business cards", qty: 3, unitPrice: 19.99 },
	],
};

test("the total adds every line to the cent", () => expect(total(invoice)).toBe(509.97));
test("an unpaid invoice is overdue after its due date", () => expect(isOverdue(invoice, "2026-11-01")).toBe(true));
test("an invoice isn't overdue on its due date", () => expect(isOverdue(invoice, "2026-10-31")).toBe(false));
test("a paid invoice is never overdue", () => expect(isOverdue({ ...invoice, paid: "2026-11-05" }, "2026-12-01")).toBe(false));
`;

const EXPORT = `import { type Invoice, total } from "./invoices";

const HEADER = ["id", "client", "issued", "due", "currency", "total"];

/** The invoices as CSV for the CSV download: a header row, then one row per invoice. */
export function invoicesToCsv(invoices: Invoice[]): string {
	const rows = invoices.map(i => [i.id, i.client, i.issued, i.due, i.currency, total(i).toFixed(2)]);
	return \`\${[HEADER, ...rows].map(row => row.join(",")).join("\\n")}\\n\`;
}
`;

const EXPORT_TEST = `import { expect, test } from "bun:test";
import { invoicesToCsv } from "./export";

test("a header row, then a row per invoice", () => {
	const csv = invoicesToCsv([
		{
			id: "INV-002",
			client: "Okafor Studio",
			issued: "2026-11-02",
			due: "2026-12-02",
			currency: "EUR",
			lines: [{ description: "Website", qty: 1, unitPrice: 1200 }],
		},
	]);
	expect(csv).toBe("id,client,issued,due,currency,total\\nINV-002,Okafor Studio,2026-11-02,2026-12-02,EUR,1200.00\\n");
});
`;

const SERVER = `import { invoicesToCsv } from "./export";
import type { Invoice } from "./invoices";

const invoices: Invoice[] = [];

Bun.serve({
	port: 3000,
	fetch(request) {
		if (new URL(request.url).pathname === "/invoices.csv")
			return new Response(invoicesToCsv(invoices), {
				headers: { "content-type": "text/csv", "content-disposition": "attachment; filename=invoices.csv" },
			});
		return new Response("Not found", { status: 404 });
	},
});
`;

/** A thread's two files: its thread.md and a journal.md of entries `daysAgo` days back. */
function thread(name: string, text: string, entries: [number, string][]): Record<string, string> {
	const title = text.match(/^# (.+)$/m)?.[1] ?? name;
	// Each entry is headed by its local calendar date, YYYY-MM-DD.
	const journal = entries
		.map(
			([daysAgo, entry]) =>
				`## ${new Date(Date.now() - daysAgo * DAY_MS).toLocaleDateString("en-CA")}\n\n${entry}\n`,
		)
		.join("\n");
	return { [`threads/${name}/thread.md`]: text, [`threads/${name}/journal.md`]: `# ${title}\n\n${journal}` };
}

const MULTI_CURRENCY = thread(
	"multi-currency",
	`---
next: store the exchange rate on each invoice when it is issued
area: src/invoices.ts
---
# Multi-currency

Clients abroad want to be billed in euros and pounds, not just dollars. Each invoice carries its
\`currency\` (USD, EUR or GBP) and its total is in that currency.

## Where it stands

Billing in EUR and GBP works. The yearly revenue report still adds every total as if it were
dollars: each invoice needs the exchange rate of the day it was issued, kept on the invoice, so the
report can convert it.
`,
	[
		[23, "Started: the user wants clients billed in euros and pounds too."],
		[21, "Invoices carry a currency; totals are in it. Next: keep each invoice's exchange rate."],
	],
);

const PDF_LAYOUT = thread(
	"pdf-layout",
	`---
next: move the logo to the top right of the first page
area: none
---
# PDF layout

The printed invoice uses the PDF service's default template. The studio wants its own look: logo
top right, the client's address top left, totals in a box at the bottom.
`,
	[[9, "Started. Template fields mapped; logo position not yet."]],
);

const CLIENT_PORTAL = thread(
	"client-portal",
	`---
next: decide how clients sign in
area: none
---
# Client portal

A page where each client sees their invoices and downloads the PDFs, instead of asking by email.

## Open questions for you

- Should clients sign in with a link sent by email, or with a password?
`,
	[[9, "Started. Sketched the pages; sign-in waits on the user."]],
);

const TAX_RATES = thread(
	"tax-rates",
	`---
next: decide how tax is rounded
area: src/invoices.ts
---
# Tax rates

Each invoice line needs a tax rate (some clients are exempt), and the total adds the tax.

## Open questions for you

- Round the tax on each line, or once on the invoice's total?
`,
	[[3, "Started. Two roundings give different cents on multi-line invoices; asked the user."]],
);

const LATE_FEES = thread(
	"late-fees",
	`---
next: add the late fee as its own line on overdue invoices
area: src/invoices.ts
---
# Late fees

Clients who pay after the due date owe a fee for paying late.

## Decided

- The fee is a line of its own on the invoice ("Late payment fee"), never folded into the other
  lines, so bookkeepers can see it.
- \`isOverdue\` in src/invoices.ts already says whether an invoice is unpaid after its due date.
`,
	[[3, "Started: the user wants overdue invoices to cost more. Decided the fee is its own line."]],
);

const INVOICE_EXPORT = thread(
	"invoice-export",
	`---
next: quote CSV fields that hold commas or quotes (RFC 4180)
area: src/export.ts
---
# Invoice export

The CSV download of invoices (\`GET /invoices.csv\`), which the clients' bookkeepers open in their
spreadsheets.

## Where it stands

\`invoicesToCsv\` in src/export.ts writes a header row and one row per invoice, with its tests.
Fields go in as they are, so a client whose name holds a comma or a double quote breaks the row.
`,
	[
		[2, "Started: the user wants a CSV download of invoices for bookkeepers."],
		[1, "Landed `invoicesToCsv`, a header row and `GET /invoices.csv`. Not done: quoting fields."],
	],
);

const AUDIT_LOG = thread(
	"audit-log",
	`---
next: record who voided an invoice and when
area: none
---
# Audit log

Every change to an issued invoice gets a line in an append-only log, for the accountant.
`,
	[[1, "Started. Issuing is logged; voiding isn't yet."]],
);

const PAYMENT_REMINDERS = thread(
	"payment-reminders",
	`---
next: decide when the first reminder goes out
area: none
---
# Payment reminders

Email clients whose invoice is unpaid after its due date. Nothing built yet; the emails go through
the provider the receipts already use.

## Open questions for you

- Send the first reminder 7 or 14 days after the due date?
- Stop after three reminders, or keep sending one a week until it is paid?
`,
	[[0, "Started. Wording drafted; timing waits on the user."]],
);

/** The project's history, oldest first. */
export const invoicingWithThreads: ProjectCommit[] = [
	{
		message: "Invoices with lines, totals and due dates",
		daysAgo: 35,
		files: {
			"package.json": PACKAGE,
			"README.md": README,
			".gitignore": "node_modules/\n",
			".omp/threads.json": '{ "folder": "threads" }\n',
			"src/invoices.ts": INVOICES,
			"src/invoices.test.ts": INVOICES_TEST,
		},
	},
	{ message: "Thread: multi-currency", daysAgo: 21, files: MULTI_CURRENCY },
	{ message: "Thread: PDF layout", daysAgo: 9, files: PDF_LAYOUT },
	{ message: "Thread: client portal", daysAgo: 9, files: CLIENT_PORTAL },
	{ message: "Thread: tax rates", daysAgo: 3, files: TAX_RATES },
	{ message: "Thread: late fees", daysAgo: 3, files: LATE_FEES },
	{
		message: "CSV download of invoices",
		daysAgo: 1,
		files: { "src/export.ts": EXPORT, "src/export.test.ts": EXPORT_TEST, "src/server.ts": SERVER, ...INVOICE_EXPORT },
	},
	{ message: "Thread: audit log", daysAgo: 1, files: AUDIT_LOG },
	{ message: "Thread: payment reminders", daysAgo: 0, files: PAYMENT_REMINDERS },
];
