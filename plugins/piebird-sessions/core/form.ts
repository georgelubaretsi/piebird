// An ask's HTML form (omp 18.18.3 and later: the `ask` call's `html`) as plain lines: the text
// around the questions, each question, and each choice (radio button, checkbox, dropdown option)
// on a line of its own as `  - label`, with `(preselected)` after the ones the agent checked as its
// recommendation: the user's answers are elsewhere (the answer entry), and the form's checks are
// not them. Text fields read `[text]`, or `[text, prefilled: value]`. Models write these forms from
// the few tags omp's ask tool lists, so this walks the tags instead of building a document: any
// other tag keeps its text, scripts and styles are dropped, a picture or diagram leaves a marker.

const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Tags that start and end a line of their own. */
const BLOCK = new Set(
	"address article aside blockquote br caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend main nav p section summary table tbody tfoot thead".split(
		" ",
	),
);
/** Tags whose content never shows: `[diagram]` stands in for an SVG. */
const SKIPPED = new Set(["script", "style", "template", "head", "title", "svg"]);
/** Inputs that hold no answer the user gives. */
const NOT_ANSWERS = new Set(["hidden", "submit", "button", "reset", "image"]);

function decode(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
		if (!name.startsWith("#")) return ENTITIES[name.toLowerCase()] ?? whole;
		const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
		return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});
}

type Attributes = Map<string, string>;

function attributesOf(source: string): Attributes {
	const found = new Map<string, string>();
	for (const m of source.matchAll(ATTRIBUTE))
		found.set((m[1] ?? "").toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? ""));
	return found;
}

/** The lines written so far and the one being built: its mark (bullet), its text, what follows it. */
class Lines {
	readonly lines: string[] = [];
	#mark = "";
	#text = "";
	#suffix = "";
	preformatted = 0;

	add(text: string): void {
		this.#text += text;
	}

	hasText(): boolean {
		return this.#text.trim() !== "";
	}

	mark(mark: string, suffix = ""): void {
		this.#mark = mark;
		this.#suffix = suffix;
	}

	end(): void {
		const text = this.preformatted > 0 ? this.#text.trimEnd() : this.#text.replace(/\s+/g, " ").trim();
		if (text !== "" || this.#mark !== "") this.lines.push(`${this.#mark}${text}${this.#suffix}`.trimEnd());
		this.#mark = "";
		this.#text = "";
		this.#suffix = "";
	}
}

/** The form's reading state: the line being built, open lists and labels, and what is skipped. */
class FormText {
	readonly out = new Lines();
	#lists: { ordered: boolean; count: number }[] = [];
	#label = 0;
	#textarea: { value: string } | undefined;
	#skip: { tag: string; depth: number } | undefined;

	text(raw: string): void {
		if (this.#skip !== undefined) return;
		const text = decode(raw);
		if (this.#textarea !== undefined) {
			this.#textarea.value += text;
			return;
		}
		if (this.out.preformatted === 0) {
			this.out.add(text);
			return;
		}
		const [first = "", ...rest] = text.split("\n");
		this.out.add(first);
		for (const line of rest) {
			this.out.end();
			this.out.add(line);
		}
	}

	/** What an opening tag does; any other keeps its text. Maps, as the tag names come from the form. */
	readonly #opens = new Map<string, (attributes: Attributes) => void>([
		["ul", () => this.#openList(false)],
		["ol", () => this.#openList(true)],
		["li", () => this.#item()],
		["pre", () => this.#preformat(1)],
		["code", () => this.#code()],
		["tr", () => this.out.end()],
		["td", () => this.#cell()],
		["th", () => this.#cell()],
		["label", () => this.#openLabel()],
		["img", attributes => this.#image(attributes)],
		["input", attributes => this.#input(attributes)],
		["select", () => this.out.end()],
		["option", attributes => this.#option(attributes)],
		["textarea", () => this.#openTextarea()],
	]);

	readonly #closes = new Map<string, () => void>([
		["ul", () => this.#closeList()],
		["ol", () => this.#closeList()],
		["li", () => this.out.end()],
		["tr", () => this.out.end()],
		["option", () => this.out.end()],
		["select", () => this.out.end()],
		["pre", () => this.#preformat(-1)],
		["code", () => this.#code()],
		["label", () => this.#closeLabel()],
		["textarea", () => this.#closeTextarea()],
	]);

	open(tag: string, attributes: Attributes): void {
		if (this.#skip !== undefined) {
			if (tag === this.#skip.tag) this.#skip.depth++;
			return;
		}
		if (SKIPPED.has(tag)) {
			this.#skip = { tag, depth: 1 };
			if (tag === "svg") this.out.add(" [diagram] ");
			return;
		}
		if (BLOCK.has(tag)) return this.out.end();
		this.#opens.get(tag)?.(attributes);
	}

	close(tag: string): void {
		if (this.#skip !== undefined) {
			if (tag === this.#skip.tag && --this.#skip.depth === 0) this.#skip = undefined;
			return;
		}
		if (BLOCK.has(tag)) return this.out.end();
		this.#closes.get(tag)?.();
	}

	#openList(ordered: boolean): void {
		this.out.end();
		this.#lists.push({ ordered, count: 0 });
	}

	#closeList(): void {
		this.out.end();
		this.#lists.pop();
	}

	#preformat(step: 1 | -1): void {
		this.out.end();
		this.out.preformatted = Math.max(0, this.out.preformatted + step);
	}

	/** Inline code keeps its backticks; a preformatted block needs none. */
	#code(): void {
		if (this.out.preformatted === 0) this.out.add("`");
	}

	#cell(): void {
		if (this.out.hasText()) this.out.add(" | ");
	}

	/** A label is a line of its own: a choice with its text, or a question with its field. */
	#openLabel(): void {
		this.out.end();
		this.#label++;
	}

	#closeLabel(): void {
		this.#label = Math.max(0, this.#label - 1);
		this.out.end();
	}

	#image(attributes: Attributes): void {
		const alt = attributes.get("alt")?.trim();
		this.out.add(alt ? ` [image: ${alt}] ` : " [image] ");
	}

	#option(attributes: Attributes): void {
		this.out.end();
		this.#choice(attributes.has("selected"));
	}

	#openTextarea(): void {
		this.#textarea = { value: "" };
	}

	#closeTextarea(): void {
		const value = this.#textarea?.value.trim() ?? "";
		this.#textarea = undefined;
		this.out.add(value ? ` [text, prefilled: ${value}] ` : " [text] ");
	}

	#item(): void {
		this.out.end();
		const list = this.#lists.at(-1);
		const indent = "  ".repeat(Math.max(0, this.#lists.length - 1));
		if (list === undefined) return this.out.mark("- ");
		list.count++;
		this.out.mark(`${indent}${list.ordered ? `${list.count}.` : "-"} `);
	}

	/** A choice's line: a bullet, and `(preselected)` after its label when the agent checked it. */
	#choice(preselected: boolean): void {
		this.out.mark("  - ", preselected ? " (preselected)" : "");
	}

	#input(attributes: Attributes): void {
		const type = (attributes.get("type") ?? "text").toLowerCase();
		if (NOT_ANSWERS.has(type)) return;
		if (type === "radio" || type === "checkbox") {
			// A choice outside a label starts its own line; inside one, its label is the line.
			if (this.#label === 0) this.out.end();
			return this.#choice(attributes.has("checked"));
		}
		const value = attributes.get("value")?.trim();
		this.out.add(value ? ` [${type}, prefilled: ${value}] ` : ` [${type}] `);
	}
}

/** The form as lines of plain text, in the order it shows them. */
export function formLines(html: string): string[] {
	const form = new FormText();
	for (const m of html.matchAll(TOKEN)) {
		const [whole, closing, name, attributes] = m;
		if (whole.startsWith("<!--")) continue;
		if (name === undefined) form.text(whole);
		else if (closing === "/") form.close(name.toLowerCase());
		else form.open(name.toLowerCase(), attributesOf(attributes ?? ""));
	}
	form.out.end();
	return form.out.lines;
}
