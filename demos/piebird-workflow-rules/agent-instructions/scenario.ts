// piebird-workflow-rules: where what later agents must know goes. Asked to make sure later agents
// know a cart's total and shipping never go below zero, omp keeps it as a test that fails when
// someone breaks it, fixes the code that breaks it today, and gives AGENTS.md a pointer at most.
import type { Scenario } from "../../../tools/demo/record";
import { writeProject } from "../../../tools/demo/project";
import { intro, outro } from "../../feature";
import { shopApiWithAgents } from "../../shop-api";

export default {
	plugins: ["piebird-workflow-rules"],
	projectName: "shop-api",
	async setup(s) {
		await writeProject(s.project, shopApiWithAgents, "Cart, shipping and agent instructions");
	},
	async run(d) {
		await intro(d, "piebird-workflow-rules", "where an instruction goes");
		await d.prompt(
			"Make sure agents who work on this project later know that a cart's total and shipping must never go below zero.",
			{ fast: 3, timeoutMs: 300_000 },
		);
		d.caption("A test with the fix, not a note", "what every later agent must know, kept where a check enforces it");
		await d.wait(5000);
		await outro(d, "piebird-workflow-rules");
	},
} satisfies Scenario;
