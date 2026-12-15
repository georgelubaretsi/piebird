// A thread's time as the agent reads it: a coarse age counted in calendar days in the computer's
// time zone, so an hour past midnight is already "yesterday". A time ahead of now (a clock that
// runs ahead, a file dated in the future) is today.
import type { ModelText } from "../kit/core/model";
import { model } from "./model.gen";

/** The local midnight starting the calendar day `seconds` (since the epoch) falls on, in milliseconds. */
function localDay(seconds: number): number {
	const date = new Date(seconds * 1000);
	return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Calendar days from `then` to `now`, both seconds since the epoch, in the local time zone; never below 0. */
function daysBetween(then: number, now: number): number {
	// A day across a daylight saving change runs 23 or 25 hours: rounding counts it as one.
	return Math.max(0, Math.round((localDay(now) - localDay(then)) / 86_400_000));
}

/** `then`'s age at `now` (seconds since the epoch): today, yesterday, N days ago, last week, ... */
export function coarseAge(then: number, now: number): ModelText {
	const days = daysBetween(then, now);
	if (days === 0) return model.text("age-today");
	if (days === 1) return model.text("age-yesterday");
	if (days < 7) return model.text("age-days", { count: days });
	if (days < 14) return model.text("age-last-week");
	if (days < 30) return model.text("age-weeks", { count: Math.floor(days / 7) });
	if (days < 60) return model.text("age-last-month");
	return model.text("age-months", { count: Math.floor(days / 30) });
}
