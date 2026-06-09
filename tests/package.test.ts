import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

assert.equal(pkg.name, "@furbyhaxx/pi-agent-memory");
assert.deepEqual(pkg.pi, { extensions: ["./src/index.ts"] });
assert.equal(pkg.scripts.typecheck, "tsc --noEmit");
assert.ok(existsSync(join(root, "src", "index.ts")), "src/index.ts must exist");
assert.ok(existsSync(join(root, "README.md")), "README.md must exist");
assert.ok(existsSync(join(root, "CHANGELOG.md")), "CHANGELOG.md must exist");
assert.ok(existsSync(join(root, "LICENSE")), "LICENSE must exist");

console.log("package tests passed");
