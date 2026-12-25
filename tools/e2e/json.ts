// JSON as the e2e harness reads it: its own fixtures and plans, and omp's wire output.

export type JsonObject = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * JSON the harness wrote itself or omp sent over its wire, taken as `T` unchecked: a shape other
 * than the one expected fails the assertion that reads it.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the shape it expects
export function parseAs<T>(text: string): T {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above: the test's assertions check the shape
	return JSON.parse(text) as T;
}
