// Phase 153: a repeatable static security scan of the whole repository. Plain Node, no packages.
//   node scripts/security-scan.mjs            prints the findings and exits 1 when there are any
// It is also run by backend/src/security-scan.guard.test.ts, so a new finding fails the tests. A finding is not always a bug: it means "a person must look". When a person has looked and it is fine,
// add the reviewed case to the allowed lists below, with the reason, in the same change. What it does NOT see is listed in docs/08-security-review.md (section "What this scan cannot see").
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set(["node_modules", ".next", "dist", ".git", "coverage", ".turbo", ".expo"]);

// Reviewed: parts of a SQL text that are built at run time. Each is made ONLY of fixed fragments of ours and numbered placeholders ($1, $2): see docs/08 section 4.
const ALLOWED_SQL_PARTS = [
  /^[A-Z][A-Z0-9_]*$/, // fixed column lists and roles, for example COLS
  /^(clause|where|from)$/, // lists of fixed conditions joined with " and " (catalog, customers, inventory, recommendations)
  /^sets\.join\(", "\)$/, // conversations update: fixed column names with placeholders
  /^lock \? " for update" : ""$/, // a fixed suffix
  /^TS\("[a-z_]+"\)$/, // a fixed date format around a fixed column (feature flags admin)
  /^values\.length$/, // the number of a placeholder ($3), never a value
];
// Reviewed: reads of process.env outside config.ts. They only pass the environment on to code that reads named secrets, or warn that one is missing.
const ALLOWED_ENV_LINES = [
  /metaFromConfig\(config, process\.env\)/,
  /process\.env\["WEBHOOK_SECRET_WHATSAPP"\]/,
  /envWebhookSecrets\(process\.env\)/,
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function scan(root) {
  const files = walk(root);
  const rel = (p) => relative(root, p).split("\\").join("/");
  const isTest = (p) => /\.(test|guard\.test)\.(ts|tsx)$/.test(p) || p.includes("/test-support/");
  const isSource = (p) => /\.(ts|tsx|js|mjs)$/.test(p);
  const findings = {};
  const add = (kind, where) => (findings[kind] ??= []).push(where);

  for (const p of files) {
    if (
      !isSource(p) ||
      isTest(p) ||
      rel(p).startsWith("loadtests/") ||
      rel(p).startsWith("scripts/")
    )
      continue;
    const lines = readFileSync(p, "utf8").split("\n");
    lines.forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith("*") || t.startsWith("//") || t.startsWith("/*")) return; // comments
      const at = `${rel(p)}:${i + 1}`;
      if (/\.query(<[^>]*>)?\(\s*`[^`]*\$\{/.test(line)) {
        for (const m of line.matchAll(/\$\{([^}]*)\}/g)) {
          if (!ALLOWED_SQL_PARTS.some((re) => re.test(m[1].trim())))
            add("sql_unreviewed_dynamic_part", `${at}  \${${m[1].trim()}}`);
        }
      }
      if (/dangerouslySetInnerHTML|\binnerHTML\s*=|\beval\(|new Function\(/.test(line))
        add("html_injection_or_eval", at);
      if (rel(p).startsWith("backend/src/") && /console\.(log|info|debug|warn|error)\(/.test(line))
        add("console_in_backend", at);
      if (
        rel(p).startsWith("backend/src/") &&
        !rel(p).endsWith("backend/src/config.ts") &&
        /process\.env/.test(line) &&
        !ALLOWED_ENV_LINES.some((re) => re.test(line))
      )
        add("env_read_outside_config", at);
      if (
        /sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./.test(
          line,
        )
      )
        add("possible_secret_literal", at);
    });
  }

  const migrations = files
    .filter((p) => rel(p).startsWith("supabase/migrations/") && p.endsWith(".sql"))
    .sort();
  const stripped = migrations.map((p) => ({
    p,
    sql: readFileSync(p, "utf8").replace(/--.*$/gm, ""),
  }));
  // A definer function runs with its owner's rights: it must fix its search path.
  for (const { p, sql } of stripped) {
    for (const m of sql.matchAll(
      /create (?:or replace )?function\s+([\w.]+)\s*\(([\s\S]*?)\$\$/gi,
    )) {
      if (/security\s+definer/i.test(m[0]) && !/set\s+search_path/i.test(m[0]))
        add("definer_without_search_path", `${rel(p)} ${m[1]}`);
    }
  }
  const all = stripped.map((x) => x.sql).join("\n");
  // Every table of the public schema has row level security switched on in some migration.
  const tables = new Set(
    [...all.matchAll(/create table (?:if not exists )?(public\.[a-z_0-9]+)/gi)].map((m) => m[1]),
  );
  for (const t of tables) {
    if (
      !new RegExp(
        `alter table (?:only )?${t.replace(".", "\\.")}\\s+enable row level security`,
        "i",
      ).test(all)
    )
      add("public_table_without_rls", t);
  }
  // No right is ever given to the anonymous role or to everybody ("public").
  for (const m of all.matchAll(/grant [^;]*\bto\b[^;]*\b(anon|public)\b[^;]*;/gi))
    add("grant_to_anon_or_public", m[0].replace(/\s+/g, " ").slice(0, 140));
  return {
    findings,
    counts: { tables: tables.size, migrations: migrations.length, files: files.length },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] ?? ".";
  const { findings, counts } = scan(root);
  const kinds = Object.keys(findings);
  console.log(
    `Scanned ${counts.files} files, ${counts.migrations} migrations, ${counts.tables} public tables.`,
  );
  if (kinds.length === 0) console.log("No findings.");
  for (const k of kinds) {
    console.log(`\n${k}: ${findings[k].length}`);
    for (const w of findings[k]) console.log(`  ${w}`);
  }
  process.exit(kinds.length === 0 ? 0 : 1);
}
