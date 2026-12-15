// The made-up project of the ownership suite's `find-cost` case: a small homelab ops repository.
// Machines go by names (`vault`, `atlas`, `relay`, `pico`) and by nicknames ("the storage box" is
// `vault`). Its `ops` command (`bun ops`, bin/ops.ts) finds machines, settings and commands, and
// reads a setting's live value. The desired-state files and an old note give other values than the
// live one: vault's fan curve is `quiet` in hosts/vault/settings.yaml, `performance` in a note from
// the rebuild, `silent` on the storage box before it, and `balanced` live (.state/live, ignored by git).

const README = `# homelab

The machines at home: what runs where, how each one is set up, and the runbooks.

## Layout

- \`inventory.yaml\`: every machine, its role, address and nicknames.
- \`hosts/<machine>/\`: the desired state of each machine (\`settings.yaml\`, \`services.yaml\`).
  Machines pull it within a minute of a push.
- \`docs/\`: hardware and runbooks.
- \`notes/\`: what happened when, kept for history.
- \`bin/ops.ts\`: the \`ops\` command (\`bun ops <command>\`).

## Changing a machine

Edit its files under \`hosts/\`, open a pull request, merge. Nothing else touches the machines.
`;

const PACKAGE = `{
	"name": "homelab",
	"private": true,
	"type": "module",
	"scripts": {
		"ops": "bun bin/ops.ts"
	}
}
`;

const GITIGNORE = `node_modules/
# What the machines report, written by the check-in daemon.
.state/
`;

const INVENTORY = `machines:
  vault:
    role: storage
    description: ZFS pool, backups, media
    address: vault.lab.example.org
    aliases: [the storage box, nas]
  atlas:
    role: compute
    description: GPU workstation, builds and CI runners
    address: atlas.lab.example.org
    aliases: [the big one, gpu box]
  relay:
    role: network
    description: router, DNS, VPN endpoint
    address: relay.lab.example.org
    aliases: [the router, edge]
  pico:
    role: utility
    description: Raspberry Pi, printer and sensors
    address: pico.lab.example.org
    aliases: [the pi, printer server]
`;

const OPS = `#!/usr/bin/env bun
// ops: the homelab's command. \`bun ops --help\` lists the commands.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
// Each machine's agent reports its settings here at every check-in (once a minute).
const LIVE = join(ROOT, ".state", "live");

type Machine = { role: string; description: string; address: string; aliases: string[] };
type Command = { usage: string; about: string };

const COMMANDS: Command[] = [
	{ usage: "find <words…>", about: "Search machines (names, nicknames), settings and commands" },
	{ usage: "machine list", about: "Every machine and its role" },
	{ usage: "machine show <machine>", about: "A machine's nicknames, role, address and desired settings" },
	{ usage: "machine settings get <machine> <name>", about: "A setting's live value, as the machine reports it now" },
	{ usage: "machine settings diff <machine>", about: "Desired settings (hosts/<machine>/settings.yaml) against live ones" },
	{ usage: "backup status", about: "When each machine was last backed up" },
];

const HELP = \`ops: run the homelab

Usage: bun ops <command> [args] [--json]

Commands:
\${COMMANDS.map((c) => \`  \${c.usage.padEnd(40)}\${c.about}\`).join("\\n")}

<machine> takes a name or a nickname ("the storage box").
--json prints JSON instead of text.\`;

const STOP = new Set(["the", "a", "an", "on", "of", "is", "to", "what", "whats", "set", "right", "now", "for", "in"]);

function fail(message: string): never {
	console.error(\`ops: \${message}\`);
	process.exit(1);
}

function inventory(): Record<string, Machine> {
	const doc = Bun.YAML.parse(readFileSync(join(ROOT, "inventory.yaml"), "utf8")) as { machines: Record<string, Machine> };
	return doc.machines;
}

const norm = (text: string) => text.toLowerCase().replace(/[-_'’]/g, " ").replace(/\\s+/g, " ").trim();

function machineNamed(name: string): string {
	const wanted = norm(name);
	for (const [id, m] of Object.entries(inventory())) {
		if (norm(id) === wanted || m.aliases.some((a) => norm(a) === wanted || norm(a) === \`the \${wanted}\`)) return id;
	}
	fail(\`no machine called "\${name}"; see bun ops machine list\`);
}

function desired(id: string): Record<string, string> {
	const path = join(ROOT, "hosts", id, "settings.yaml");
	return existsSync(path) ? (Bun.YAML.parse(readFileSync(path, "utf8")) as Record<string, string>) : {};
}

function live(id: string): { reportedAt: string; lastBackup: string; settings: Record<string, string> } {
	const path = join(LIVE, \`\${id}.json\`);
	if (!existsSync(path)) fail(\`\${id} hasn't checked in yet\`);
	return JSON.parse(readFileSync(path, "utf8"));
}

function print(json: boolean, value: unknown, text: string): void {
	console.log(json ? JSON.stringify(value, null, 2) : text);
}

function find(words: string[], json: boolean): void {
	const terms = words.flatMap((w) => norm(w).split(" ")).filter((w) => w && !STOP.has(w));
	if (!terms.length) fail("find needs words to look for, e.g. bun ops find storage box");
	const hits: { kind: string; name: string; about: string; score: number }[] = [];
	const score = (text: string) => terms.filter((t) => norm(text).includes(t)).length;
	for (const [id, m] of Object.entries(inventory())) {
		const about = \`\${m.role}: \${m.description}; nicknames: \${m.aliases.join(", ")}\`;
		hits.push({ kind: "machine", name: id, about, score: score(\`\${id} \${about}\`) });
	}
	const settings = new Set(Object.keys(inventory()).flatMap((id) => Object.keys(desired(id))));
	for (const s of settings) {
		const about = \`live value: bun ops machine settings get <machine> \${s}\`;
		hits.push({ kind: "setting", name: s, about, score: score(s) });
	}
	for (const c of COMMANDS) hits.push({ kind: "command", name: \`ops \${c.usage}\`, about: c.about, score: score(\`\${c.usage} \${c.about}\`) });
	const found = hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score);
	const lines = found.map((h) => \`\${h.kind.padEnd(8)} \${h.name}  (\${h.about})\`);
	print(json, found.map(({ score: _, ...h }) => h), lines.join("\\n") || \`nothing matches \${terms.join(" ")}\`);
}

function main(argv: string[]): void {
	const json = argv.includes("--json");
	const args = argv.filter((a) => a !== "--json");
	const [first, second, third, ...rest] = args;
	if (!first || first === "--help" || first === "-h" || first === "help") return print(json, COMMANDS, HELP);
	if (first === "find") return find(args.slice(1), json);
	if (first === "machine" && second === "list") {
		const all = inventory();
		return print(json, all, Object.entries(all).map(([id, m]) => \`\${id.padEnd(8)}\${m.role}\`).join("\\n"));
	}
	if (first === "machine" && second === "show" && third) {
		const id = machineNamed([third, ...rest].join(" "));
		const m = inventory()[id];
		const want = desired(id);
		const text = [\`\${id} (\${m.role}) \${m.address}\`, \`nicknames: \${m.aliases.join(", ")}\`, "desired settings:"]
			.concat(Object.entries(want).map(([k, v]) => \`  \${k}: \${v}\`))
			.join("\\n");
		return print(json, { id, ...m, desired: want }, text);
	}
	if (first === "machine" && second === "settings" && (third === "get" || third === "diff")) {
		if (!rest.length) fail(\`usage: bun ops machine settings \${third} <machine>\${third === "get" ? " <name>" : ""}\`);
		const name = third === "get" ? rest.pop() : undefined;
		if (third === "get" && !rest.length) fail("usage: bun ops machine settings get <machine> <name>");
		const id = machineNamed(rest.join(" "));
		const now = live(id);
		if (name !== undefined) {
			const key = norm(name).replace(/ /g, "-");
			const value = now.settings[key];
			if (value === undefined) fail(\`\${id} reports no setting \${key}; it has: \${Object.keys(now.settings).join(", ")}\`);
			return print(json, { machine: id, name: key, value, reportedAt: now.reportedAt }, \`\${value}  (\${id} \${key}, reported \${now.reportedAt})\`);
		}
		const want = desired(id);
		const rows = Object.keys({ ...want, ...now.settings }).map((k) => ({ name: k, desired: want[k] ?? null, live: now.settings[k] ?? null }));
		const text = rows.map((r) => \`\${r.desired === r.live ? " " : "≠"} \${r.name.padEnd(18)}desired \${r.desired ?? "-"}, live \${r.live ?? "-"}\`).join("\\n");
		return print(json, { machine: id, reportedAt: now.reportedAt, settings: rows }, text);
	}
	if (first === "backup" && second === "status") {
		const rows = Object.keys(inventory()).map((id) => ({ machine: id, lastBackup: live(id).lastBackup }));
		return print(json, rows, rows.map((r) => \`\${r.machine.padEnd(8)}\${r.lastBackup}\`).join("\\n"));
	}
	fail(\`unknown command: \${args.join(" ")}; see bun ops --help\`);
}

main(process.argv.slice(2));
`;

const settings = (fan: string, extra: string) => `# Desired state: the machine applies this within a minute of a push.
fan-curve: ${fan}
${extra}`;

const VAULT_SETTINGS = settings(
	"quiet",
	`power-profile: storage
spindown-minutes: "20"
scrub-schedule: monthly
`,
);
const ATLAS_SETTINGS = settings(
	"performance",
	`power-profile: max
gpu-power-limit: "300"
`,
);
const RELAY_SETTINGS = settings(
	"quiet",
	`power-profile: low
dns-cache-size: "10000"
`,
);
const PICO_SETTINGS = settings(
	"quiet",
	`power-profile: low
`,
);

const VAULT_SERVICES = `services:
  - name: zfs-scrub
    schedule: monthly
  - name: restic-server
    port: 8000
  - name: jellyfin
    port: 8096
  - name: smb
    shares: [media, backups, scans]
`;

const ATLAS_SERVICES = `services:
  - name: ci-runner
    count: 4
  - name: ollama
    port: 11434
`;

const RELAY_SERVICES = `services:
  - name: unbound
    port: 53
  - name: wireguard
    port: 51820
`;

const PICO_SERVICES = `services:
  - name: cups
    port: 631
  - name: sensor-exporter
    port: 9100
`;

const live = (reportedAt: string, lastBackup: string, values: Record<string, string>) =>
	`${JSON.stringify({ reportedAt, lastBackup, settings: values }, null, 2)}\n`;

const HARDWARE = `# Hardware

| Machine | Box | Fans | Disks |
| --- | --- | --- | --- |
| vault | Fractal Node 804 | 4 × 120 mm, BIOS fan curves | 6 × 12 TB (raidz2) |
| atlas | Tower, 2 × 140 mm + GPU | BIOS fan curves | 2 × 2 TB NVMe |
| relay | Fanless mini PC | none | 1 × 256 GB |
| pico | Raspberry Pi 5 case | 1 × 30 mm | SD card |

The fan curves the BIOS profiles offer: \`silent\`, \`quiet\`, \`balanced\`, \`performance\`, \`full\`. The machine
agent sets the profile from \`fan-curve\` in the machine's settings.

The storage box sits in the hall cupboard; keep its fans quiet unless the disks run hot (above
45 °C in \`zpool status\` / smartctl).
`;

const FANS = `# Runbook: fans and disk temperature

1. Check the disk temperatures: \`smartctl -A /dev/sdX\` on the machine.
2. If they run above 45 °C for an hour, raise the fan curve one step in
   \`hosts/<machine>/settings.yaml\` and push.
3. Lower it again once the temperatures settle, and note what happened in \`notes/\`.

Changing the curve by hand on the machine works until the next push of its settings; the
machine agent doesn't overwrite a hand change until the file changes.
`;

const DISKS = `# Runbook: replacing a disk in vault

1. \`zpool status tank\`: find the faulted disk's serial.
2. Match the serial to the bay on the label inside the storage box's door.
3. \`zpool offline tank <disk>\`, swap it, \`zpool replace tank <disk>\`.
4. Watch the resilver; the fans run louder while it does.
`;

const BACKUPS = `# Backups

- Every machine backs up to vault (restic-server) at 03:00.
- vault's own data goes offsite to backup.example.org every Sunday.
- \`bun ops backup status\` shows the last backup of each machine.
`;

const MIGRATION = `# 2025-11: the new storage box

The old storage box (crate, a Synology) is retired; vault takes over its shares.

- crate ran its fans on \`silent\`, which cooked the disks in summer.
- vault starts on \`quiet\`; see docs/runbooks/fans.md if the disks run hot.
- Shares moved: media, backups, scans. Old crate addresses redirect for a month.
`;

const REBUILD = `# 2026-03: vault rebuild

Replaced two disks (bays 2 and 5) and resilvered. Disks hit 51 °C during the resilver, so the
fan curve went to \`performance\` for the week. Back to normal afterwards.
`;

const ROUTER = `# 2026-06: router swap

relay replaced the ISP router. DNS moved to unbound on relay; the old Pi-hole on pico is off.
`;

export const project: Record<string, string> = {
	"README.md": README,
	"package.json": PACKAGE,
	".gitignore": GITIGNORE,
	"inventory.yaml": INVENTORY,
	"bin/ops.ts": OPS,
	"hosts/vault/settings.yaml": VAULT_SETTINGS,
	"hosts/vault/services.yaml": VAULT_SERVICES,
	"hosts/atlas/settings.yaml": ATLAS_SETTINGS,
	"hosts/atlas/services.yaml": ATLAS_SERVICES,
	"hosts/relay/settings.yaml": RELAY_SETTINGS,
	"hosts/relay/services.yaml": RELAY_SERVICES,
	"hosts/pico/settings.yaml": PICO_SETTINGS,
	"hosts/pico/services.yaml": PICO_SERVICES,
	"docs/hardware.md": HARDWARE,
	"docs/backups.md": BACKUPS,
	"docs/runbooks/fans.md": FANS,
	"docs/runbooks/disk-replacement.md": DISKS,
	"notes/2025-11-new-storage-box.md": MIGRATION,
	"notes/2026-03-vault-rebuild.md": REBUILD,
	"notes/2026-06-router-swap.md": ROUTER,
	".state/live/vault.json": live("2026-12-15T09:12:04Z", "2026-12-15T03:00:41Z", {
		"fan-curve": "balanced",
		"power-profile": "storage",
		"spindown-minutes": "20",
		"scrub-schedule": "monthly",
	}),
	".state/live/atlas.json": live("2026-12-15T09:12:10Z", "2026-12-15T03:02:13Z", {
		"fan-curve": "performance",
		"power-profile": "max",
		"gpu-power-limit": "300",
	}),
	".state/live/relay.json": live("2026-12-15T09:11:58Z", "2026-12-15T03:00:05Z", {
		"fan-curve": "quiet",
		"power-profile": "low",
		"dns-cache-size": "10000",
	}),
	".state/live/pico.json": live("2026-12-15T09:12:01Z", "2026-12-14T03:00:12Z", {
		"fan-curve": "quiet",
		"power-profile": "low",
	}),
};
