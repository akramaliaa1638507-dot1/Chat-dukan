import { describe, expect, it } from "vitest";
import { buildModelRequest, buildRouteRequest, priceToMicro, promptActions, type ModelForm, type RouteForm } from "./admin-ai-setup-view.js";

const model: ModelForm = { provider: "openai", model: "m-1", input: "0.15", output: "0.6", audio: "", currency: "usd", structured: true, vision: false, hears: false, active: true, reason: "set up" };
const route: RouteForm = { name: "customer_reply", primary: "openai/m-1", fallback: "", kinds: ["company_assistant"], vision: false, active: true, reason: "set up" };
const run = (outcome: "passed" | "failed") => ({ outcome, cases_total: 1, cases_passed: 1, score_milli: 1000, threshold_milli: 900, error_reason: null, created_at: "2026-12-29T00:00:00Z" });

describe("AI set-up forms (phase 268)", () => {
  it("turns a typed price into millionths without rounding errors", () => {
    expect(priceToMicro("0.15")).toBe(150_000);
    expect(priceToMicro("3")).toBe(3_000_000);
    expect(priceToMicro("0.000001")).toBe(1);
    for (const bad of ["", "-1", "1,5", "1e3", "0.0000001", "abc"]) expect(priceToMicro(bad), bad).toBeNull();
  });

  it("builds a model request, and refuses a bad price or an empty reason", () => {
    expect(buildModelRequest(model)).toMatchObject({ input_per_million_micro: 150_000, output_per_million_micro: 600_000, audio_per_minute_micro: null, currency: "USD" });
    expect(buildModelRequest({ ...model, audio: "x" })).toBeNull();
    expect(buildModelRequest({ ...model, reason: " " })).toBeNull();
  });

  it("splits a chosen model at the first slash and keeps fallback both-or-none", () => {
    expect(buildRouteRequest({ ...route, fallback: "gemini/a/b" })).toMatchObject({ primary_provider: "openai", primary_model: "m-1", fallback_provider: "gemini", fallback_model: "a/b" });
    expect(buildRouteRequest(route)).toMatchObject({ fallback_provider: null, fallback_model: null });
    expect(buildRouteRequest({ ...route, primary: "" })).toBeNull();
  });

  it("offers approve only when the newest run passed", () => {
    expect(promptActions({ status: "evaluating", runs: [run("failed"), run("passed")] })).toEqual(["revise"]);
    expect(promptActions({ status: "evaluating", runs: [run("passed")] })).toEqual(["approve", "revise"]);
    expect(promptActions({ status: "draft", runs: [] })).toEqual(["submit"]);
  });
});
