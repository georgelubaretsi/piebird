// piebird-sessions: three earlier sessions in the project, one of which settled how coupons and
// shipping go together. Asked where that was, omp searches every session of the project at once,
// then quotes the user's words with the session and line.
import type { Scenario } from "../../../tools/demo/record";
import { writeProject } from "../../../tools/demo/project";
import { omp } from "../../../tools/demo/sandbox";
import { intro, outro } from "../../feature";
import { shopApi } from "../../shop-api";

export default {
	plugins: ["piebird-sessions"],
	projectName: "shop-api",
	async setup(s) {
		await writeProject(s.project, shopApi, "Cart and shipping totals");
		await omp(s, "-p", "For refunds, we refund the gift card first, then the card. Just reply: Noted.");
		await omp(s, "-p", "Coupons never make shipping negative: free shipping caps at zero. Just reply: Noted.");
		await omp(s, "-p", "Prices shown to EU customers include VAT. Just reply: Noted.");
	},
	async run(d) {
		await intro(d, "piebird-sessions", "search every earlier session at once");
		await d.prompt("In which earlier session did I settle how coupons work with shipping? Quote me, with the line.");
		d.caption("One search across the project's sessions", "then your words, with the session and line");
		await d.wait(5000);
		await outro(d, "piebird-sessions");
	},
} satisfies Scenario;
