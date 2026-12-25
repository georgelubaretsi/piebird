// Whether a `wait` holds back results the agent could act on. omp gives the model a step's results
// together, when the step's last call ends, so a `wait` beside other calls keeps theirs from the
// agent until something ends the wait.

/** A call of a step, as the model wrote it. */
export interface Call {
	readonly id: string;
	readonly name: string;
}

/** How a call ended: what omp's `tool_execution_end` says of it. */
export interface End {
	readonly id: string;
	readonly result: unknown;
	readonly isError: boolean;
}

/** A step with a `wait` beside other calls. */
export interface Step {
	readonly waits: ReadonlySet<string>;
	/** The other calls still running, by id. */
	readonly others: ReadonlyMap<string, string>;
	/** Whether one that ended has something for the agent. */
	readonly news: boolean;
}

/** Tools that only acknowledge: the agent acts on their results when they fail. */
const ACKNOWLEDGE: Readonly<Record<string, true>> = { write: true, todo: true, task: true };

function record(value: unknown): Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null ? { ...value } : {};
}

/** Whether the call left a job running, whose end the `wait` is for. */
function leftJob(result: unknown): boolean {
	const details = record(record(result).details);
	const jobs = details.backgroundJobs;
	return record(details.async).state === "running" || (Array.isArray(jobs) && jobs.length > 0);
}

/** The step `calls` make, or undefined when no `wait` in it can hold anything back. */
export function stepOf(calls: readonly Call[]): Step | undefined {
	const waits = new Set(calls.filter(call => call.name === "wait").map(call => call.id));
	const others = new Map(calls.filter(call => call.name !== "wait").map(call => [call.id, call.name]));
	return waits.size > 0 && others.size > 0 ? { waits, others, news: false } : undefined;
}

/** The step once a call ended; one of no concern to it (a call inside another) changes nothing. */
export function afterEnd(step: Step, end: End): Step {
	if (step.waits.has(end.id)) return { ...step, waits: new Set([...step.waits].filter(id => id !== end.id)) };
	const name = step.others.get(end.id);
	if (name === undefined) return step;
	const others = new Map([...step.others].filter(([id]) => id !== end.id));
	const tells = end.isError || (!Object.hasOwn(ACKNOWLEDGE, name) && !leftJob(end.result));
	return { ...step, others, news: step.news || tells };
}

/** Whether only a `wait` still runs while a result for the agent is there. */
export function holds(step: Step): boolean {
	return step.waits.size > 0 && step.others.size === 0 && step.news;
}
