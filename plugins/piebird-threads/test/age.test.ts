import { describe, expect, test } from "bun:test";
import { coarseAge } from "../core/age";

/** Seconds since the epoch for a time written without a zone, which is the computer's own. */
const local = (time: string) => new Date(time).getTime() / 1000;

const age = (then: number, now: number) => coarseAge(then, now).text;

describe("a coarse age", () => {
	test("counts calendar days, so a minute past midnight is yesterday", () => {
		expect(age(local("2026-10-09T23:59"), local("2026-10-10T00:01"))).toBe("yesterday");
		expect(age(local("2026-10-10T00:00"), local("2026-10-10T23:59"))).toBe("today");
	});

	test("names each range at its boundaries", () => {
		const now = local("2026-10-10T12:00");
		const cases: [number, string][] = [
			[0, "today"],
			[1, "yesterday"],
			[2, "2 days ago"],
			[6, "6 days ago"],
			[7, "last week"],
			[13, "last week"],
			[14, "2 weeks ago"],
			[29, "4 weeks ago"],
			[30, "last month"],
			[59, "last month"],
			[60, "2 months ago"],
			[400, "13 months ago"],
		];
		for (const [days, said] of cases) {
			const then = new Date(2026, 9, 10 - days, 12).getTime() / 1000;
			expect(`${days}: ${age(then, now)}`).toBe(`${days}: ${said}`);
		}
	});

	test("counts a day across a daylight saving change as one", () => {
		// Whatever the zone, March 1 to April 30 holds 60 calendar days, a change or not between them.
		expect(age(local("2026-03-01T00:30"), local("2026-04-30T00:30"))).toBe("2 months ago");
		expect(age(local("2026-10-20T23:30"), local("2026-11-03T00:30"))).toBe("2 weeks ago");
	});

	test("takes a time ahead of now as today", () => {
		const now = local("2026-10-10T12:00");
		expect(age(now + 3600, now)).toBe("today");
		expect(age(local("2026-10-15T12:00"), now)).toBe("today");
	});
});
