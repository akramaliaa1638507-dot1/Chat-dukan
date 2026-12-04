import { describe, expect, it } from "vitest";
import { MEDIA_MAX_BYTES, isAllowedMime, mediaPath, normalizeMime } from "./rules.js";

describe("media rules", () => {
  it("drops the parameters of a type and lower-cases it", () => {
    expect(normalizeMime("Audio/OGG; codecs=opus")).toBe("audio/ogg");
  });
  it("allows the listed types and nothing else", () => {
    expect(isAllowedMime("image", "image/jpeg")).toBe(true);
    expect(isAllowedMime("audio", "audio/ogg; codecs=opus")).toBe(true);
    expect(isAllowedMime("document", "application/pdf")).toBe(true);
    expect(isAllowedMime("image", "image/svg+xml")).toBe(false);
    expect(isAllowedMime("document", "text/html")).toBe(false);
    expect(isAllowedMime("image", "application/pdf")).toBe(false);
  });
  it("keeps the limits under the database limit of 100 MB", () => {
    for (const v of Object.values(MEDIA_MAX_BYTES)) expect(v).toBeLessThanOrEqual(104_857_600);
  });
  it("puts the shop id first in the path, the same path every time", () => {
    expect(mediaPath("s1", "m1")).toBe("s1/m1");
  });
});
