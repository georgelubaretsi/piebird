import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeProject } from "./project";

const roots: string[] = [];
afterEach(async () => {
	await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

test("a file starting with #! is executable, and committed so", async () => {
	const dir = await mkdtemp(join(tmpdir(), "project-"));
	roots.push(dir);
	await writeProject(dir, { "bin/run": "#!/bin/sh\necho hi\n", "src/a.ts": "export {};\n" }, "start");
	expect((await stat(join(dir, "bin/run"))).mode & 0o777).toBe(0o755);
	expect((await stat(join(dir, "src/a.ts"))).mode & 0o111).toBe(0);
	const tree = Bun.spawnSync(["git", "ls-files", "--stage"], { cwd: dir }).stdout.toString();
	expect(tree).toContain("100755");
	expect(tree).toMatch(/100755 \S+ 0\tbin\/run/);
	expect(tree).toMatch(/100644 \S+ 0\tsrc\/a\.ts/);
});

test("a history is committed in order, each commit dated its days back", async () => {
	const dir = await mkdtemp(join(tmpdir(), "project-"));
	roots.push(dir);
	await writeProject(dir, [
		{ message: "old", daysAgo: 21, files: { "a.txt": "1\n" } },
		{ message: "new", daysAgo: 0, files: { "a.txt": "2\n", "b.txt": "3\n" } },
	]);
	const log = Bun.spawnSync(["git", "log", "--format=%s %at"], { cwd: dir }).stdout.toString().trim().split("\n");
	const [newest, oldest] = log.map(line => line.split(" "));
	expect([newest?.[0], oldest?.[0]]).toEqual(["new", "old"]);
	const days = (Number(newest?.[1]) - Number(oldest?.[1])) / 86_400;
	expect(Math.round(days)).toBe(21);
	expect(await Bun.file(join(dir, "a.txt")).text()).toBe("2\n");
});
