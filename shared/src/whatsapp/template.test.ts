import { describe, expect, it } from "vitest";
import { renderTemplate, templateVariableCount } from "./template.js";

describe("templateVariableCount", () => {
  it("counts placeholders that run from 1 to n", () => {
    expect(templateVariableCount("Hello, your order is ready")).toBe(0);
    expect(templateVariableCount("Hello {{1}}, order {{2}} is ready")).toBe(2);
    expect(templateVariableCount("{{1}} and again {{1}} and {{2}}")).toBe(2);
  });

  it("refuses a gap, a wrong order, a stray brace, and more than ten", () => {
    expect(templateVariableCount("{{2}} only")).toBeNull();
    expect(templateVariableCount("{{1}} {{3}}")).toBeNull();
    expect(templateVariableCount("{{2}} then {{1}}")).toBeNull();
    expect(templateVariableCount("Hello {{name}}")).toBeNull();
    expect(templateVariableCount("Hello {{1} there")).toBeNull();
    expect(
      templateVariableCount(Array.from({ length: 11 }, (_v, i) => `{{${i + 1}}}`).join(" ")),
    ).toBeNull();
    expect(
      templateVariableCount(Array.from({ length: 10 }, (_v, i) => `{{${i + 1}}}`).join(" ")),
    ).toBe(10);
  });
});

describe("renderTemplate", () => {
  it("fills every placeholder, also a repeated one", () => {
    expect(renderTemplate("Hi {{1}}, order {{2}} for {{1}}", ["Ayesha", "A-17"])).toBe(
      "Hi Ayesha, order A-17 for Ayesha",
    );
  });
  it("a missing value becomes empty, and a value is never read as a placeholder again", () => {
    expect(renderTemplate("Hi {{1}} {{2}}", ["{{2}}"])).toBe("Hi {{2}} ");
  });
});
