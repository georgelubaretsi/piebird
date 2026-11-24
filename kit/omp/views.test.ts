// The pieces a plugin's tool views are built from: text from outside loses what a terminal would
// act on, rows fit their width whatever the characters, and a view's rows are kept per width.
import { describe, expect, test } from "bun:test";
import { errorBody, fit, lines, plain, resultText, span } from "./views";

// Escape sequences, a bell, a C1 control, DEL: each would act in a terminal.
const HOSTILE = "a\u001b]8;;https://evil.example\u0007b\u001b[2Jc\u009bd\u007fe";

describe("plain", () => {
	test("drops control characters a terminal would act on, keeping tabs, newlines and the text", () => {
		expect(plain(HOSTILE)).toBe("a]8;;https://evil.exampleb[2Jcde");
		expect(plain("one\ttwo\nthree")).toBe("one\ttwo\nthree");
	});

	test("every span and error body carries plain text", () => {
		// oxlint-disable-next-line no-control-regex -- finding control characters is the point
		expect(span(HOSTILE, "muted").t).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
		const [body] = errorBody({ content: [{ type: "text", text: HOSTILE }], isError: true }, "failed");
		expect(JSON.stringify(body)).not.toContain("\\u001b");
		expect(resultText({ content: [{ type: "image" }, { type: "text", text: " x " }] })).toBe("x");
	});
});

describe("fit", () => {
	const samples = [
		"plain ascii text that runs long",
		"日本語のタイトルがとても長い",
		"emoji 🧭🧭🧭 and text",
		"",
		"x",
	];

	test("never exceeds the width, whatever the characters, and marks a cut with an ellipsis", () => {
		for (const sample of samples)
			for (let width = 0; width <= 40; width++) {
				const out = fit(sample, width);
				expect(Bun.stringWidth(out)).toBeLessThanOrEqual(width);
				if (width > 0 && Bun.stringWidth(sample) > width) expect(out).toEndWith("…");
			}
	});

	test("leaves text that fits alone", () => {
		expect(fit("short", 10)).toBe("short");
	});
});

describe("lines", () => {
	test("keeps the rows for a width, makes them again for another width or once invalidated", () => {
		let made = 0;
		const view = lines(width => {
			made++;
			return [`${width}`];
		});
		expect(view.render(10)).toBe(view.render(10));
		expect(made).toBe(1);
		expect(view.render(20)).toEqual(["20"]);
		view.invalidate();
		view.render(20);
		expect(made).toBe(3);
	});
});
