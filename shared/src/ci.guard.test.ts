import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard over the CI setup itself (CI infrastructure step, brief 3.15). It fails when somebody makes the checks weaker without
 * saying so: a test script that always passes, a skipped test, a SQL check that run-all.sh does not run, a required job missing
 * from `ci-ok`. Plain text checks over files (no YAML parser): they are meant to be simple, not complete.
 */
const root = new URL("../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const ci = read(".github/workflows/ci.yml");

/** Job name -> its text, for the jobs of a workflow file. */
function jobsOf(workflow: string): Record<string, string> {
 {2}const body = workflow.slice(workflow.indexOf("\njobs:\n") + 6);
 {2}const parts = body.split(/^ {2}([a-z][a-z0-9-]*):\s*$/m);
 {2}const out: Record<string, string> = {};
 {2}for (let i = 1; i < parts.length; i += 2) out[parts[i] as string] = parts[i + 1] ?? "";
 {2}return out;
}

const REQUIRED = ["lint", "typecheck", "test", "build", "mobile-bundle", "database", "secrets"];

describe("CI workflow", () => {
 {2}const jobs = jobsOf(ci);

 {2}it("has every required job", () => {
 {2} {2}for (const j of REQUIRED) expect(Object.keys(jobs), j).toContain(j);
 {2} {2}expect(Object.keys(jobs)).toContain("ci-ok");
 {2}});

 {2}it("ci-ok waits for every required job", () => {
 {2} {2}const needs = /needs:\s*\[([^\]]*)\]/.exec(jobs["ci-ok"] ?? "")?.[1] ?? "";
 {2} {2}const names = needs.split(",").map((s) => s.trim());
 {2} {2}for (const j of REQUIRED) expect(names, j).toContain(j);
 {2} {2}expect(jobs["ci-ok"]).toContain("if: always()");
 {2}});

 {2}it("every workflow limits permissions, and every job has a time limit", () => {
 {2} {2}for (const f of readdirSync(new URL(".github/workflows/", root))) {
 {2} {2} {2}const text = read(`.github/workflows/${f}`);
 {2} {2} {2}expect(text, f).toMatch(/^permissions:/m);
 {2} {2} {2}for (const [name, job] of Object.entries(jobsOf(text)))
 {2} {2} {2} {2}expect(job, `${f} ${name}`).toMatch(/timeout-minutes:\s*\d+/);
 {2} {2}}
 {2}});

 {2}it("the database job cannot skip its test silently", () => {
 {2} {2}expect(jobs["database"]).toContain('REQUIRE_TEST_DATABASE: "1"');
 {2} {2}expect(jobs["database"]).toContain("TEST_DATABASE_URL");
 {2} {2}expect(jobs["database"]).toContain("supabase start");
 {2} {2}expect(jobs["database"]).toContain("supabase/tests/run-all.sh");
 {2}});

 {2}it("installs go through the setup action, which freezes the lockfile once it exists", () => {
 {2} {2}expect(ci).not.toMatch(/pnpm install/);
 {2} {2}const action = read(".github/actions/setup/action.yml");
 {2} {2}expect(action).toContain("pnpm install --frozen-lockfile");
 {2} {2}expect(action).toContain("hashFiles('pnpm-lock.yaml')");
 {2}});

 {2}it("the lockfile workflow exists and is run by hand", () => {
 {2} {2}const text = read(".github/workflows/lockfile.yml");
 {2} {2}expect(text).toContain("workflow_dispatch");
 {2} {2}expect(text).toContain("--lockfile-only");
 {2}});
});

describe("CI branches and extra checks", () => {
 {2}const codeql = read(".github/workflows/codeql.yml");

 {2}it("CI and CodeQL run on main and on next-migration", () => {
 {2} {2}expect(ci).toMatch(/push:\s*\n\s*branches: \[main, next-migration\]/);
 {2} {2}expect(codeql).toMatch(/push:\s*\n\s*branches: \[main, next-migration\]/);
 {2}});

 {2}it("the browser test job and the unused code job exist and have their files", () => {
 {2} {2}const jobs = jobsOf(ci);
 {2} {2}expect(Object.keys(jobs)).toContain("e2e");
 {2} {2}expect(Object.keys(jobs)).toContain("unused");
 {2} {2}expect(jobs["e2e"]).toContain("playwright install");
 {2} {2}expect(jobs["unused"]).toContain("pnpm knip");
 {2} {2}expect(existsSync(new URL("knip.json", root))).toBe(true);
 {2} {2}expect(existsSync(new URL("frontend/playwright.config.ts", root))).toBe(true);
 {2} {2}const specs = readdirSync(new URL("frontend/e2e/", root)).filter((f) => f.endsWith(".spec.ts"));
 {2} {2}expect(specs.length).toBeGreaterThan(0);
 {2} {2}for (const f of specs)
 {2} {2} {2}expect(read(`frontend/e2e/${f}`), f).not.toMatch(
 {2} {2} {2} {2}/\b(?:test|describe)\.(?:skip|only|fixme)\b/,
 {2} {2} {2});
 {2}});
});

describe("test scripts cannot pass by doing nothing", () => {
 {2}const packages = ["shared", "backend", "frontend", "mobile"];
 {2}// Only the source folders are scanned (node_modules and build output can be huge).
 {2}const hasTests = (dir: string): boolean =>
 {2} {2}["src", "app", "lib"]
 {2} {2} {2}.filter((sub) => existsSync(new URL(`${dir}/${sub}/`, root)))
 {2} {2} {2}.some((sub) =>
 {2} {2} {2} {2}readdirSync(new URL(`${dir}/${sub}/`, root), { recursive: true, withFileTypes: false })
 {2} {2} {2} {2} {2}.map(String)
 {2} {2} {2} {2} {2}.some((f) => /\.test\.tsx?$/.test(f)),
 {2} {2} {2});

 {2}for (const pkg of packages) {
 {2} {2}it(pkg, () => {
 {2} {2} {2}const scripts = (
 {2} {2} {2} {2}JSON.parse(read(`${pkg}/package.json`)) as { scripts: Record<string, string> }
 {2} {2} {2}).scripts;
 {2} {2} {2}const test = scripts["test"];
 {2} {2} {2}if (test === undefined) {
 {2} {2} {2} {2}// A package without a test script must really have no tests (its tests would never run).
 {2} {2} {2} {2}expect(hasTests(pkg), `${pkg} has test files but no test script`).toBe(false);
 {2} {2} {2}} else {
 {2} {2} {2} {2}expect(test, pkg).not.toMatch(/\becho\b|passWithNoTests|\|\|\s*true|exit 0/);
 {2} {2} {2} {2}expect(hasTests(pkg), `${pkg} has a test script but no test files`).toBe(true);
 {2} {2} {2}}
 {2} {2}});
 {2}}

 {2}it("no test is skipped or focused, except the database test that the database job forces", () => {
 {2} {2}const dirs = ["shared/src", "backend/src"];
 {2} {2}for (const dir of dirs) {
 {2} {2} {2}const files = readdirSync(new URL(`${dir}/`, root), { recursive: true, withFileTypes: false })
 {2} {2} {2} {2}.map(String)
 {2} {2} {2} {2}.filter((f) => /\.test\.tsx?$/.test(f));
 {2} {2} {2}for (const f of files) {
 {2} {2} {2} {2}const text = read(`${dir}/${f}`);
 {2} {2} {2} {2}if (f.endsWith("stock.concurrency.test.ts")) {
 {2} {2} {2} {2} {2}expect(text, f).toContain("REQUIRE_TEST_DATABASE");
 {2} {2} {2} {2} {2}continue;
 {2} {2} {2} {2}}
 {2} {2} {2} {2}expect(text, f).not.toMatch(
 {2} {2} {2} {2} {2}/\b(?:describe|it|test)\.(?:skip|only|todo)\b|\bx(?:it|describe)\(|\bfit\(|\bfdescribe\(/,
 {2} {2} {2} {2});
 {2} {2} {2}}
 {2} {2}}
 {2}});
});

describe("database checks", () => {
 {2}it("run-all.sh runs every SQL check file", () => {
 {2} {2}const script = read("supabase/tests/run-all.sh");
 {2} {2}const files = readdirSync(new URL("supabase/tests/", root)).filter((f) => f.endsWith(".sql"));
 {2} {2}expect(files.length).toBeGreaterThan(10);
 {2} {2}for (const f of files) expect(script, f).toContain(f);
 {2}});

 {2}it("migrations have unique, ordered 14-digit timestamps, and the local Supabase config exists", () => {
 {2} {2}const files = readdirSync(new URL("supabase/migrations/", root)).filter((f) =>
 {2} {2} {2}f.endsWith(".sql"),
 {2} {2});
 {2} {2}const stamps = files.map((f) => f.slice(0, 14));
 {2} {2}for (const f of files) expect(f, f).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
 {2} {2}expect(new Set(stamps).size).toBe(stamps.length);
 {2} {2}expect([...stamps].sort()).toEqual(stamps.sort());
 {2} {2}expect(existsSync(new URL("supabase/config.toml", root))).toBe(true);
 {2}});
});
