import { describe, expect, test } from "bun:test";
import { formLines } from "../core/form";

// Every kind of control and context omp's ask tool offers, as a model writes them.
const FORM = `<form>
<p><b>Why:</b> every request hits the database &amp; the <code>/products</code> page takes 2&nbsp;s.</p>
<ol><li>Add a read-through cache.</li><li>Skip it for logged-in users.</li></ol>
<fieldset>
<legend>Where should the cache live?</legend>
<label><input type="radio" name="store" value="memory"> In memory: fastest, lost on restart</label>
<label><input type="radio" name="store" value="redis" checked> Redis: shared across instances</label>
</fieldset>
<fieldset><legend>Which pages?</legend>
<label><input type="checkbox" name="pages" value="list" checked> Product list</label>
<label><input type="checkbox" name="pages" value="detail"> Product detail</label>
</fieldset>
<label>Region <select name="region"><option value="eu">EU</option><option value="us" selected>US</option></select></label>
<label>TTL in seconds <input type="number" name="ttl" value="60"></label>
<label>Anything else? <textarea name="notes" placeholder="optional"></textarea></label>
<input type="hidden" name="v" value="1">
<svg viewBox="0 0 10 10"><title>flow</title><rect/></svg>
<img src="x.png" alt="current latency">
<table><tr><th>Page</th><th>p95</th></tr><tr><td>list</td><td>2.1 s</td></tr></table>
<pre>GET /products
  200 2.1s</pre>
<!-- left out -->
</form>`;

describe("an ask's form as text", () => {
	test("keeps the context and every question, marks each choice and what the agent preselected", () => {
		expect(formLines(FORM)).toEqual([
			"Why: every request hits the database & the `/products` page takes 2 s.",
			"1. Add a read-through cache.",
			"2. Skip it for logged-in users.",
			"Where should the cache live?",
			"  - In memory: fastest, lost on restart",
			"  - Redis: shared across instances (preselected)",
			"Which pages?",
			"  - Product list (preselected)",
			"  - Product detail",
			"Region",
			"  - EU",
			"  - US (preselected)",
			"TTL in seconds [number, prefilled: 60]",
			"Anything else? [text]",
			"[diagram] [image: current latency]",
			"Page | p95",
			"list | 2.1 s",
			"GET /products",
			"  200 2.1s",
		]);
	});

	test("choices outside labels, labels before their box, prefilled text, nested lists, scripts", () => {
		const html = [
			'<input type="radio" name="a" value="1" checked> One<br><input type="radio" name="a" value="2"> Two',
			'<label>Keep it <input type="checkbox" name="keep" checked></label>',
			"<label>Notes <textarea name='n'>ship &#8212; then &#x2014; watch &bogus;</textarea></label>",
			"<ul><li>Outer<ul><li>Inner</li></ul></li><li>Second</li></ul>",
			"<select name='s' multiple><option selected>A<option>B</select>",
			"<script>alert('<p>x</p>')</script><style>p{}</style>",
		].join("\n");
		expect(formLines(`<form>${html}</form>`)).toEqual([
			"  - One (preselected)",
			"  - Two",
			"  - Keep it (preselected)",
			"Notes [text, prefilled: ship — then — watch &bogus;]",
			"- Outer",
			"  - Inner",
			"- Second",
			"  - A (preselected)",
			"  - B",
		]);
	});
});
