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
