// Whether a `wait` holds back results the agent could act on. omp gives the model a step's results
// together, when the step's last call ends, so a `wait` beside other calls keeps theirs from the
// agent until something ends the wait. It also starts no call written after a `wait` before that.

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
	/** The calls that haven't ended, in the order the model wrote them. */
	readonly running: readonly Call[];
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

const isWait = (call: Call): boolean => call.name === "wait";

/** The step `calls` make, or undefined when no `wait` in it can hold anything back. */
export function stepOf(calls: readonly Call[]): Step | undefined {
	return calls.some(isWait) && !calls.every(isWait) ? { running: calls, news: false } : undefined;
}

/** The step once a call ended; one of no concern to it (a call inside another) changes nothing. */
export function afterEnd(step: Step, end: End): Step {
	const ended = step.running.find(call => call.id === end.id);
	if (ended === undefined) return step;
	const tells = end.isError || (!Object.hasOwn(ACKNOWLEDGE, ended.name) && !leftJob(end.result));
	return { running: step.running.filter(call => call !== ended), news: step.news || (!isWait(ended) && tells) };
}

/**
 * Whether a `wait` holds something back: a call written after it, which omp starts only once the
 * `wait` ends, or, when nothing but a `wait` still runs, a result for the agent.
 */
export function holds(step: Step): boolean {
	const first = step.running.findIndex(isWait);
	if (first < 0) return false;
	if (!step.running.slice(first).every(isWait)) return true;
	return first === 0 && step.news;
}
