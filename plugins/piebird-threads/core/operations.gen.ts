// Generated from operations.json by `bun run build`; edit operations.json.
import type { ModelText } from "../kit/core/model";
import { parseOperations } from "../kit/core/operations";
import { model } from "./model.gen";

const SOURCE =
	'{"operations":{"list":{"input":{"type":"object","properties":{"search":{"type":"string"},"waiting":{"type":"boolean"}},"additionalProperties":false},"output":{"type":"object","properties":{"folder":{"type":"string"},"threads":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string"},"questions":{"type":"integer","minimum":0},"updated":{"type":"string"},"age":{"type":"string"},"uncommitted":{"type":"boolean"},"dormant":{"type":"boolean"},"next":{"type":["string","null"]},"refused":{"type":["string","null"]},"area":{"type":"string"}},"required":["name","questions","updated","age","uncommitted","dormant","next","refused","area"]}},"dormant":{"type":"integer","minimum":0},"unreadable":{"type":"array","items":{"type":"object","properties":{"source":{"type":"string"},"reason":{"type":"string"}},"required":["source","reason"]}}},"required":["folder","threads","dormant","unreadable"]},"errors":["no-folder"],"tool":{"name":"threads_list","readOnly":true,"idempotent":true}},"show":{"input":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"],"additionalProperties":false},"output":{"type":"object","properties":{"name":{"type":"string"},"path":{"type":"string"},"age":{"type":["string","null"]},"updated":{"type":["string","null"]},"thread":{"type":"string"},"journal":{"type":["object","null"],"properties":{"path":{"type":"string"},"text":{"type":"string"},"earlier":{"type":"integer","minimum":0},"entries":{"type":["array","null"],"items":{"type":"object","properties":{"heading":{"type":"string"},"line":{"type":"integer","minimum":1},"commit":{"type":["string","null"]},"sessions":{"type":"array","items":{"type":"string"}}},"required":["heading","line","commit","sessions"]}},"unknown":{"type":["string","null"]}},"required":["path","text","earlier","entries","unknown"]}},"required":["name","path","age","updated","thread","journal"]},"errors":["no-folder","unknown-thread"],"tool":{"name":"threads_show","readOnly":true,"idempotent":true}}}}';

const text = new Map<string, ModelText>();
text.set("list", model.text("list"));
text.set("list.search", model.text("list.search"));
text.set("list.waiting", model.text("list.waiting"));
text.set("show", model.text("show"));
text.set("show.name", model.text("show.name"));

export const operations = parseOperations(SOURCE, text, {
	crashed: cause => model.text("error-crashed", { cause }),
	badArguments: problem => model.text("error-arguments", { problem }),
});
