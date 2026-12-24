import { describe, expect, it } from "vitest";
import {
  followupDoneResponseSchema,
  followupTaskSchema,
  listFollowupsQuerySchema,
  listFollowupsResponseSchema,
  markFollowupDoneRequestSchema,
} from "./api.js";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const task = {
  id: ID,
  conversation_id: ID,
  title: "Call Ali",
  due_at: null,
  status: "open",
  done_at: null,
  created_at: "2026-12-20T10:00:00.000Z",
};
describe("follow-up tasks contract (phase 143)", () => {
  it("the query is a conversation id and a page size from 1 to 100 (default 50), nothing else", () => {
    expect(listFollowupsQuerySchema.parse({ conversation_id: ID })).toEqual({
      conversation_id: ID,
      limit: 50,
    });
    for (const bad of [
      {},
      { conversation_id: "x" },
      { conversation_id: ID, limit: 0 },
      { conversation_id: ID, limit: 101 },
      { conversation_id: ID, shop_id: ID },
      { conversation_id: ID, status: "done" },
    ]) {
      expect(listFollowupsQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it("a task has an id, its conversation, a title, a due time, a status, a done time and a creation time; no agent, run, shop or person", () => {
    expect(followupTaskSchema.safeParse(task).success).toBe(true);
    expect(
      followupTaskSchema.safeParse({
        ...task,
        status: "done",
        done_at: "2026-12-20T11:00:00.000Z",
        due_at: "2026-12-21T05:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(followupTaskSchema.safeParse({ ...task, title: "" }).success).toBe(false);
    expect(followupTaskSchema.safeParse({ ...task, status: "paused" }).success).toBe(false);
    expect(Object.keys(followupTaskSchema.shape).sort()).toEqual([
      "conversation_id",
      "created_at",
      "done_at",
      "due_at",
      "id",
      "status",
      "title",
    ]);
    expect(listFollowupsResponseSchema.safeParse({ tasks: [task] }).success).toBe(true);
    expect(followupDoneResponseSchema.safeParse({ task }).success).toBe(true);
  });
  it("marking done takes an empty body only", () => {
    expect(markFollowupDoneRequestSchema.safeParse({}).success).toBe(true);
    for (const bad of [{ status: "open" }, { title: "x" }, { done_by: ID }])
      expect(markFollowupDoneRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
