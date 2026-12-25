// The workflow rules plugin in omp, beside its rules and skill, which omp reads itself: a `wait`
// that holds back other calls' results ends.
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { endHeldWaits } from "./held-waits";

export default function (pi: ExtensionAPI): void {
	pi.setLabel("Piebird workflow rules");
	endHeldWaits(pi);
}
