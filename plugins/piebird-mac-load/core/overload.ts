// When an overload has lasted long enough to be told, and which session is told.
import type { Share, Strain, Usage } from "./load";
import { model } from "./model.gen";

/**
 * What counts as an overload worth telling: agents' programs using `share` of what is short, for
 * `seconds`. Looks up to `gap` seconds apart belong together. First guesses, to be set from records.
 */
export const TELL = { seconds: 120, share: 0.5, gap: 15 } as const;

/** One recorded look, with every program of the agents'. */
export interface Strained {
	/** When it ended, in milliseconds. */
	readonly at: number;
	readonly seconds: number;
	readonly strains: readonly Strain[];
	readonly cores: number;
	readonly usage: Usage;
}

/** What one name of program used of what is short, on average: cores, percent of the graphics chip or bytes. */
export interface Part {
	readonly name: string;
	readonly strain: Strain;
	readonly used: number;
}

export interface Notice {
	/** The omp process of the session to tell. */
	readonly omp: number;
	readonly at: number;
	/** How long the overload has lasted. */
	readonly seconds: number;
	readonly cores: number;
	/** That session's programs, the ones that used most first. */
	readonly parts: readonly Part[];
}

const MEASURE = { processor: "cores", graphics: "graphics", memory: "memory" } as const;

/** Follows an overload from look to look. */
export class Overload {
	#since = 0;
	#looks: readonly Strained[] = [];

	/** Adds a recorded look; the session to tell, once the overload has lasted. */
	add(look: Strained): Notice | undefined {
		const last = this.#looks.at(-1);
		if (last === undefined || look.at - last.at > TELL.gap * 1000) {
			this.#looks = [];
			this.#since = look.at - look.seconds * 1000;
		}
		this.#looks = [...this.#looks.filter(l => l.at > look.at - TELL.seconds * 1000), look];
		const seconds = (look.at - this.#since) / 1000;
		if (seconds < TELL.seconds) return undefined;
		const parts = this.#parts();
		const omp = most(parts);
		if (omp === undefined) return undefined;
		const own = parts.filter(p => p.omp === omp).toSorted((a, b) => b.weight - a.weight);
		return {
			omp,
			at: look.at,
			seconds,
			cores: look.cores,
			parts: own.slice(0, 3).map(({ name, strain, used }) => ({ name, strain, used })),
		};
	}

	/** Each program's use of what was short in most of the looks and mostly the agents' doing, on average over them. */
	#parts(): readonly Weighed[] {
		return (["processor", "graphics", "memory"] as const).flatMap(strain => this.#partsOf(strain));
	}

	#partsOf(strain: Strain): readonly Weighed[] {
		const total = this.#looks.reduce((sum, l) => sum + l.seconds, 0);
		const average = (of: (look: Strained) => number): number =>
			this.#looks.reduce((sum, l) => sum + of(l) * l.seconds, 0) / total;
		const measure = MEASURE[strain];
		if (average(l => (l.strains.includes(strain) ? 1 : 0)) < 0.5) return [];
		const agents = average(l => l.usage[measure].agents);
		const all = average(l => l.usage[measure].agents + l.usage[measure].omp + l.usage[measure].other);
		if (agents === 0 || agents < all * TELL.share) return [];
		const programs = new Map<string, Share>();
		for (const look of this.#looks) for (const p of look.usage.programs) programs.set(`${p.omp} ${p.name}`, p);
		return [...programs.values()].map(({ omp, name }) => {
			const used = average(l => l.usage.programs.find(p => p.omp === omp && p.name === name)?.[measure] ?? 0);
			return { omp, name, strain, used, weight: used / all };
		});
	}
}

interface Weighed extends Part {
	readonly omp: number;
	/** The part of all that was used, by which what is short in different ways compares. */
	readonly weight: number;
}

/** The omp process whose programs weigh most. */
function most(parts: readonly Weighed[]): number | undefined {
	const by = new Map<number, number>();
	for (const p of parts) by.set(p.omp, (by.get(p.omp) ?? 0) + p.weight);
	return [...by].toSorted(([, a], [, b]) => b - a)[0]?.[0];
}

/** Below this a program isn't worth naming beside a bigger one: half a core, 5% of the graphics chip, half a GB. */
const NAMED = { processor: 0.5, graphics: 5, memory: 0.5e9 } as const;

/** What the session's main agent is told. */
export function told({ seconds, cores, parts }: Notice): string {
	const worth = parts.filter((p, i) => i === 0 || p.used >= NAMED[p.strain]);
	const programs = worth.map(({ name, strain, used }) => {
		if (strain === "processor")
			return model.text("processor", { name, used: Math.max(1, Math.round(used)), all: cores });
		if (strain === "graphics") return model.text("graphics", { name, used: Math.round(used) });
		return model.text("memory", { name, used: Math.max(1, Math.round(used / 1e9)) });
	});
	return model.text("overloaded", {
		minutes: Math.floor(seconds / 60),
		programs: programs.map(p => p.text).join(", "),
	}).text;
}
