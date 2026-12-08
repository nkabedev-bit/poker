import { describe, expect, it } from "vitest";
import {
  generateLoginCode,
  hashLoginCode,
  isAsciiLoginCode,
  normalizeLoginCode,
} from "@/lib/auth/login-code";

describe("login-code", () => {
  it("generates an 8-character XXXX-XXXX code without ambiguous characters", () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generateLoginCode();
      expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
    }
  });

  it("normalizes case, spaces, and hyphens identically when hashing", () => {
    const secret = "test-session-secret";
    expect(normalizeLoginCode(" k7m3-p9wq ")).toBe("K7M3P9WQ");
    expect(hashLoginCode("k7m3 p9wq", secret)).toBe(hashLoginCode("K7M3-P9WQ", secret));
    expect(hashLoginCode("K7M3-P9WQ", secret)).not.toBe(hashLoginCode("K7M3-P9WR", secret));
  });

  it("detects non-Latin characters", () => {
    expect(isAsciiLoginCode("K7M3P9WQ")).toBe(true);
    expect(isAsciiLoginCode("К7М3P9WQ")).toBe(false);
  });
});
