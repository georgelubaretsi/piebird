// The extension as a test loads it: a `wait` may hold results for a moment only.
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { endHeldWaits } from "../../src/held-waits";

export default function (pi: ExtensionAPI): void {
	endHeldWaits(pi, 300);
}
