// Generated from model.ftl by `bun run build`; edit model.ftl.
import { Catalog } from "../kit/core/model";

const SOURCE =
	"## The rules, for an agent with no rules of its own: the always-applied ones in full, the rest by name.\n\nrule = { $body }\nrules-on-demand = Read one of these rules when its description fits your work:\nrule-entry = - { $name }: { $description } ({ $file })\n\n## In omp: a `wait` ended because it held back the calls beside it: their results, or their start.\n\nwait-ended = `wait` was ended: it was holding back the calls you made beside it. omp starts a call written after a `wait` only once that ends, and gives you the results of all together; they are above. If they leave you nothing to do, call `wait` again, by itself.\n";

export type Messages = {
	rule: {
		body: string | number;
	};
	"rule-entry": {
		description: string | number;
		file: string | number;
		name: string | number;
	};
	"rules-on-demand": undefined;
	"wait-ended": undefined;
};

export const model = new Catalog<Messages>(SOURCE);
