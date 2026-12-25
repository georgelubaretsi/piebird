// Generated from model.ftl by `bun run build`; edit model.ftl.
import { Catalog } from "../kit/core/model";

const SOURCE =
	"## The rules, for an agent with no rules of its own: the always-applied ones in full, the rest by name.\n\nrule = { $body }\nrules-on-demand = Read one of these rules when its description fits your work:\nrule-entry = - { $name }: { $description } ({ $file })\n\n## In omp: a `wait` ended because it held back the results of the calls beside it.\n\nwait-ended = `wait` was ended: the calls you made beside it had finished, and it was holding back their results, which are above. If they leave you nothing to do, call `wait` again, by itself.\n";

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
