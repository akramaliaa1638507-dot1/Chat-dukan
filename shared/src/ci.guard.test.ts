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
  const body = workflow.slice(workflow.indexOf("\njobs:\n") + 6);
  const parts = body.split(/^ {2}([a-z][a-z0-9-]*):\s*$/m);
  const out: Record<string, string> = {};
  for (let i = 1; i < parts.length; i += 2) out[parts[i] as string] = parts[i + 1] ?? "";
  return out;
}

const REQUIRED = ["lint", "typecheck", "test", "build", "mobile-bundle", "database", "secrets"];

describe("CI workflow", () => {
  const jobs = jobsOf(ci);

  it("has every required job", () => {
    for (const j of REQUIRED) expect(Object.keys(jobs), j).toContain(j);
    expect(Object.keys(jobs)).toContain("ci-ok");
  });

  it("ci-ok waits for every required job", () => {
    const needs = /needs:\s*\[([^\]]*)\]/.exec(jobs["ci-ok"] ?? "")?.[1] ?? "";
    const names = needs.split(",").map((s) => s.trim());
    for (const j of REQUIRED) expect(names, j).toContain(j);
    expect(jobs["ci-ok"]).toContain("if: always()");
  });

  it("every workflow limits permissions, and every job has a time limit", () => {
    for (const f of readdirSync(new URL(".github/workflows/", root))) {
      const text = read(`.github/workflows/${f}`);
      expect(text, f).toMatch(/^permissions:/m);
      for (const [name, job] of Object.entries(jobsOf(text)))
        expect(job, `${f} ${name}`).toMatch(/timeout-minutes:\s*\d+/);
    }
  });

  it("the database job cannot skip its test silently", () => {
    expect(jobs["database"]).toContain('REQUIRE_TEST_DATABASE: "1"');
    expect(jobs["database"]).toContain("TEST_DATABASE_URL");
    expect(jobs["database"]).toContain("supabase start");
    expect(jobs["database"]).toContain("supabase/tests/run-all.sh");
  });

  it("installs go through the setup action, which freezes the lockfile once it exists", () => {
    expect(ci).not.toMatch(/pnpm install/);
    const action = read(".github/actions/setup/action.yml");
    expect(action).toContain("pnpm install --frozen-lockfile");
    expect(action).toContain("hashFiles('pnpm-lock.yaml')");
  });

  it("the lockfile workflow exists and is run by hand", () => {
    const text = read(".github/workflows/lockfile.yml");
    expect(text).toContain("workflow_dispatch");
    expect(text).toContain("--lockfile-only");
  });
});

describe("CI branches and extra checks", () => {
  const codeql = read(".github/workflows/codeql.yml");

  it("CI and CodeQL run on main and on next-migration", () => {
    expect(ci).toMatch(/push:\s*\n\s*branches: \[main, next-migration\]/);
    expect(codeql).toMatch(/push:\s*\n\s*branches: \[main, next-migration\]/);
  });

  it("the browser test job and the unused code job exist and have their files", () => {
    const jobs = jobsOf(ci);
    expect(Object.keys(jobs)).toContain("e2e");
    expect(Object.keys(jobs)).toContain("unused");
    expect(jobs["e2e"]).toContain("playwright install");
    expect(jobs["unused"]).toContain("pnpm knip");
    expect(existsSync(new URL("knip.json", root))).toBe(true);
    expect(existsSync(new URL("frontend/playwright.config.ts", root))).toBe(true);
    const specs = readdirSync(new URL("frontend/e2e/", root)).filter((f) => f.endsWith(".spec.ts"));
    expect(specs.length).toBeGreaterThan(0);
    for (const f of specs)
      expect(read(`frontend/e2e/${f}`), f).not.toMatch(
        /\b(?:test|describe)\.(?:skip|only|fixme)\b/,
      );
  });
});

describe("test scripts cannot pass by doing nothing", () => {
  const packages = ["shared", "backend", "frontend", "mobile"];
  // Only the source folders are scanned (node_modules and build output can be huge).
  const hasTests = (dir: string): boolean =>
    ["src", "app", "lib"]
      .filter((sub) => existsSync(new URL(`${dir}/${sub}/`, root)))
      .some((sub) =>
        readdirSync(new URL(`${dir}/${sub}/`, root), { recursive: true, withFileTypes: false })
          .map(String)
          .some((f) => /\.test\.tsx?$/.test(f)),
      );

  for (const pkg of packages) {
    it(pkg, () => {
      const scripts = (
        JSON.parse(read(`${pkg}/package.json`)) as { scripts: Record<string, string> }
      ).scripts;
      const test = scripts["test"];
      if (test === undefined) {
        // A package without a test script must really have no tests (its tests would never run).
        expect(hasTests(pkg), `${pkg} has test files but no test script`).toBe(false);
      } else {
        expect(test, pkg).not.toMatch(/\becho\b|passWithNoTests|\|\|\s*true|exit 0/);
        expect(hasTests(pkg), `${pkg} has a test script but no test files`).toBe(true);
      }
    });
  }

  it("no test is skipped or focused, except the database test that the database job forces", () => {
    const dirs = ["shared/src", "backend/src"];
    for (const dir of dirs) {
      const files = readdirSync(new URL(`${dir}/`, root), { recursive: true, withFileTypes: false })
        .map(String)
        .filter((f) => /\.test\.tsx?$/.test(f));
      for (const f of files) {
        const text = read(`${dir}/${f}`);
        if (f.endsWith("stock.concurrency.test.ts")) {
          expect(text, f).toContain("REQUIRE_TEST_DATABASE");
          continue;
        }
        expect(text, f).not.toMatch(
          /\b(?:describe|it|test)\.(?:skip|only|todo)\b|\bx(?:it|describe)\(|\bfit\(|\bfdescribe\(/,
        );
      }
    }
  });
});

describe("database checks", () => {
  it("run-all.sh runs every SQL check file", () => {
    const script = read("supabase/tests/run-all.sh");
    const files = readdirSync(new URL("supabase/tests/", root)).filter((f) => f.endsWith(".sql"));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(script, f).toContain(f);
  });

  it("migrations have unique, ordered 14-digit timestamps, and the local Supabase config exists", () => {
    const files = readdirSync(new URL("supabase/migrations/", root)).filter((f) =>
      f.endsWith(".sql"),
    );
    const stamps = files.map((f) => f.slice(0, 14));
    for (const f of files) expect(f, f).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    expect(new Set(stamps).size).toBe(stamps.length);
    expect([...stamps].sort()).toEqual(stamps.sort());
    expect(existsSync(new URL("supabase/config.toml", root))).toBe(true);
  });
});
