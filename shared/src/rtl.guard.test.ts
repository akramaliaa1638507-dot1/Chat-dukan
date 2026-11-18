import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Right-to-left guard (brief 3.1, 3.10, phase 12). Urdu is right to left, so layout must say "start" and "end", never "left"
 * and "right". This reads the source of the web app and the mobile app and fails on physical directions. A line that really
 * needs one (for example a decorative shadow) can carry the comment marker rtl-ok and a reason.
 */
const roots = [
  new URL("../../frontend/app/", import.meta.url),
  new URL("../../mobile/src/components/", import.meta.url),
  new URL("../../mobile/app/", import.meta.url),
];

function files(dir: URL): URL[] {
  return readdirSync(dir, { recursive: true, withFileTypes: false })
    .map(String)
    .filter((f) => /\.(tsx|ts|css)$/.test(f))
    .map((f) => new URL(f, dir));
}

// Tailwind physical utilities (v3.4 has logical ones: ms- me- ps- pe- start- end- text-start text-end border-s border-e rounded-s rounded-e).
const TAILWIND =
  /(?:^|[\s"'`:])(?:-?(?:ml|mr|pl|pr|left|right)-(?:\[|\d|px|auto|full|1\/2)|text-(?:left|right)|border-(?:l|r)(?:-\d|\s|"|'|`|$)|rounded-(?:l|r|tl|tr|bl|br)(?:-\w+)?(?=[\s"'`])|float-(?:left|right)|scroll-(?:ml|mr|pl|pr)-)/;
// React Native style props.
const NATIVE =
  /\b(?:marginLeft|marginRight|paddingLeft|paddingRight|borderLeft\w*|borderRight\w*|borderTopLeftRadius|borderTopRightRadius|borderBottomLeftRadius|borderBottomRightRadius)\b|\b(?:left|right)\s*:\s*[-\d]|textAlign\s*:\s*["'](?:left|right)["']/;

describe("no physical left/right in the apps", () => {
  for (const root of roots) {
    for (const file of files(root)) {
      const name = file.pathname.split("/").slice(-3).join("/");
      it(name, () => {
        const lines = readFileSync(file, "utf8").split("\n");
        const bad = lines
          .map((text, i) => ({ text, n: i + 1 }))
          .filter(
            ({ text }) =>
              !text.includes("rtl-ok") &&
              !/^\s*(\/\/|\*|\/\*)/.test(text) &&
              (TAILWIND.test(text) || NATIVE.test(text)),
          );
        expect(bad.map((b) => `${b.n}: ${b.text.trim()}`)).toEqual([]);
      });
    }
  }

  it("the guard itself catches the usual mistakes", () => {
    for (const sample of [
      'className="ml-4"',
      'className="flex pr-2"',
      'className="text-left"',
      'className="border-r"',
      'className="rounded-l-md"',
      "style={{ marginLeft: 8 }}",
      "style={{ left: 0 }}",
      'textAlign: "right"',
      'className="-mr-2"',
      'className="absolute right-0"',
    ]) {
      expect(TAILWIND.test(sample) || NATIVE.test(sample), sample).toBe(true);
    }
    for (const fine of [
      'className="ms-4 pe-2 text-start"',
      'className="border-e rounded-s-md"',
      "style={{ marginStart: 8 }}",
      'className="mt-4 mb-2 px-3 py-1"',
      'className="start-0 end-0"',
      'className="flex-1 left-aligned-label"',
    ]) {
      expect(TAILWIND.test(fine) || NATIVE.test(fine), fine).toBe(false);
    }
  });
});
