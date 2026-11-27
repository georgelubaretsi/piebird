// One line, whole, and what it relates to: a user's message with the agent text it answered (or
// the user's words it follows), an ask answer with its whole ask, an ask question with its answer,
// an agent message with everything the model wrote (tool calls whole with `tools`), a tool result.
import { joinText, type ModelText } from "../kit/core/model";
import { askCallsOf, formatAsk } from "./ask";
import { contentText, type Item, type Journal, type Message, messageOf } from "./journal";
import { asObject, type JsonObject, textOf } from "./json";
import { model } from "./model.gen";
import { callOf, callText, type ReadParams } from "./params";
import type { LineRecord, Read, RelatedRecord } from "./records";
import {
	answerAsk,
	type AskAnswerMessage,
	AskCalls,
	blocksOf,
	entryHeader,
	entryKindOf,
	isAskAnswer,
	otherKind,
	toolCalls,
	toolIntents,
} from "./render";

/** What the answered agent text keeps: its end, where the question is. */
const ANSWERED_TAIL = 1500;
/** How far a question's line looks ahead for its answer (it is normally the next message). */
const LOOKAHEAD = 200;

interface Earlier {
	line: number;
	timestamp: string;
	kind: ModelText;
	/** The agent's text, which a user's message answers. */
	agent: boolean;
	text: string;
	related: RelatedRecord;
}

/**
 * What the line shows below its header; `relation`, what a user's message relates to, follows an
 * empty line. `related` is the entry the line relates to, for the records.
 */
interface Described {
	kind: ModelText;
	lines: ModelText[];
	relation?: ModelText[];
	related?: RelatedRecord;
}

// The latest message with text before the line, and the ask calls seen so far.
function remember(item: Item, asks: AskCalls): Earlier | undefined {
	asks.observe(item);
	const message = messageOf(item.entry);
	const at = { line: item.line, timestamp: textOf(item.entry?.timestamp) };
	const related = { line: item.line, kind: entryKindOf(item.entry, message) };
	if (message?.role === "assistant" || message?.role === "user") {
		const text = contentText(message.content);
		const agent = message.role === "assistant";
		return text
			? { ...at, kind: model.text(agent ? "kind-assistant" : "kind-user"), agent, text, related }
			: undefined;
	}
	return isAskAnswer(message)
		? { ...at, kind: model.text("kind-ask-answer"), agent: false, text: answerAsk(message, asks).text, related }
		: undefined;
}

// What a user's message answers (the end of the agent's text) or follows (the user's own words).
function relation(before: Earlier | undefined): ModelText[] {
	if (before === undefined) return [model.text("cite-no-before")];
	const header = entryHeader(before.line, before.kind, before.timestamp).text;
	const cut = before.agent && before.text.length > ANSWERED_TAIL;
	return [
		model.text(before.agent ? "cite-answers" : "cite-follows", { header }),
		cut
			? model.text("cite-cut", { text: before.text.slice(-ANSWERED_TAIL) })
			: model.text("cite-text", { text: before.text }),
	];
}

/** An ask with what followed it, and the line of its answer when one came. */
interface Asked {
	lines: ModelText[];
	answer?: number;
}

// An ask call followed to its answer, a few lines on.
async function askWithAnswer(journal: Journal, call: { id: string; args: unknown }): Promise<Asked> {
	const stop = journal.count + LOOKAHEAD;
	for (let item = await journal.next(); item !== undefined && item.line <= stop; item = await journal.next()) {
		if (!item.raw.includes(call.id)) continue;
		const message = messageOf(item.entry);
		if (!isAskAnswer(message) || message.toolCallId !== call.id) continue;
		const ask = formatAsk(call.args, { details: message.details, text: contentText(message.content) });
		const answered = model.text("cite-answered", { line: item.line, timestamp: textOf(item.entry?.timestamp) });
		return { lines: [ask, answered], answer: item.line };
	}
	const ended = journal.count < stop;
	return {
		lines: [
			formatAsk(call.args),
			ended ? model.text("cite-ended") : model.text("cite-unanswered", { lookahead: LOOKAHEAD }),
		],
	};
}

// One block of an agent message, whole: its text, an image marker, thinking, a tool call with `tools`.
function blockLine(block: JsonObject | undefined, tools: boolean): ModelText | undefined {
	switch (block?.type) {
		case "text":
			return block.text ? model.text("cite-text", { text: textOf(block.text) }) : undefined;
		case "image":
			return model.text("part-image");
		case "thinking":
			return block.thinking ? model.text("part-thinking", { text: textOf(block.thinking) }) : undefined;
		case "toolCall":
			return tools
				? model.text("part-tool-call", {
						name: textOf(block.name),
						arguments: JSON.stringify(block.arguments ?? {}),
					})
				: undefined;
		default:
			return undefined;
	}
}

// An agent message, block by block: its text, each ask it makes with the answer that followed.
async function assistantLines(message: Message, journal: Journal, tools: boolean): Promise<Described> {
	const blocks = blocksOf(message);
	const lines: ModelText[] = [];
	let asked = false;
	let answer: number | undefined;
	for (const item of blocks) {
		const [call] = askCallsOf([item]);
		if (call !== undefined) {
			asked = true;
			const found = await askWithAnswer(journal, call);
			lines.push(...found.lines);
			answer ??= found.answer;
			continue;
		}
		const line = blockLine(asObject(item), tools);
		if (line !== undefined) lines.push(line);
	}
	if (!tools) lines.push(...toolIntents(blocks));
	if (lines.length === 0) lines.push(model.text("cite-text", { text: "" }));
	return {
		kind: model.text(asked ? "kind-ask-question" : "kind-assistant"),
		lines,
		...(answer === undefined ? {} : { related: { line: answer, kind: "ask-answer" as const } }),
	};
}

function askAnswerLines(message: AskAnswerMessage, asks: AskCalls): Described {
	const call = asks.get(message.toolCallId);
	if (call === undefined)
		return { kind: model.text("kind-ask-answer"), lines: [model.text("cite-no-ask"), answerAsk(message, asks)] };
	const header = entryHeader(call.line, model.text("kind-ask-question"), call.timestamp).text;
	return {
		kind: model.text("kind-ask-answer"),
		lines: [model.text("cite-asked", { header }), answerAsk(message, asks)],
		related: { line: call.line, kind: "ask" },
	};
}

async function describe(
	entry: JsonObject | undefined,
	journal: Journal,
	state: { asks: AskCalls; before?: Earlier; tools: boolean },
): Promise<Described> {
	const message = messageOf(entry);
	if (message?.role === "user") {
		const text = model.text("cite-text", { text: contentText(message.content) });
		return {
			kind: model.text("kind-user"),
			lines: [text],
			relation: relation(state.before),
			...(state.before ? { related: state.before.related } : {}),
		};
	}
	if (isAskAnswer(message)) return askAnswerLines(message, state.asks);
	if (message?.role === "assistant") return assistantLines(message, journal, state.tools);
	const kind =
		message?.role === "toolResult"
			? model.text("kind-tool-result", { tool: textOf(message.toolName) })
			: otherKind(entry, message);
	return { kind, lines: [model.text("cite-text", { text: message ? contentText(message.content) : "" })] };
}

/** The line with what it relates to, after the journal's path, then the call to page around it. */
export async function citeLine(
	journal: Journal,
	params: ReadParams & { line: number },
	path: ModelText,
): Promise<Read<LineRecord>> {
	const asks = new AskCalls();
	let before: Earlier | undefined;
	for (let item = await journal.next(); item !== undefined; item = await journal.next()) {
		if (item.line < params.line) {
			before = remember(item, asks) ?? before;
			continue;
		}
		const described = await describe(item.entry, journal, { asks, before, tools: params.tools === true });
		const timestamp = textOf(item.entry?.timestamp);
		const head = joinText([path, entryHeader(item.line, described.kind, timestamp), ...described.lines]);
		const around = callOf(params, { line: params.line, before: 5, after: 5 });
		const aroundText = model.text("cite-around", { call: callText(around).text });
		const message = messageOf(item.entry);
		const data: LineRecord = {
			output: "line",
			session: params.session ?? "",
			file: journal.file,
			line: item.line,
			kind: entryKindOf(item.entry, message),
			timestamp: timestamp || null,
			tools: message?.role === "assistant" ? toolCalls(blocksOf(message)) : [],
			related: described.related ?? null,
			around,
		};
		const text =
			described.relation === undefined
				? joinText([head, aroundText])
				: joinText([head, joinText([...described.relation, aroundText])], "paragraph");
		return { text, data };
	}
	throw journal.pastEnd();
}
