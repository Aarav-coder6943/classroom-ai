import { describe, expect, it } from "vitest";
import { humaniseAuthError, resolveAuthGate, safeNextPath } from "./authz";

describe("resolveAuthGate", () => {
  const base = { supabaseEnabled: true, devAuthBypass: false, ready: true, userId: "u1" };

  it("waits until the session has resolved", () => {
    expect(resolveAuthGate({ ...base, ready: false, userId: null })).toBe("wait");
  });

  it("allows a signed-in user", () => {
    expect(resolveAuthGate(base)).toBe("allow");
  });

  it("redirects when Supabase is configured but nobody signed in", () => {
    expect(resolveAuthGate({ ...base, userId: null })).toBe("redirect-signin");
  });

  it("lets Supabase win over the dev bypass (no silent fake sessions)", () => {
    expect(
      resolveAuthGate({ supabaseEnabled: true, devAuthBypass: true, ready: true, userId: null }),
    ).toBe("redirect-signin");
  });

  it("allows keyless local dev through the bypass", () => {
    expect(
      resolveAuthGate({ supabaseEnabled: false, devAuthBypass: true, ready: true, userId: null }),
    ).toBe("allow");
  });

  it("blocks everything when neither auth path exists", () => {
    expect(
      resolveAuthGate({ supabaseEnabled: false, devAuthBypass: false, ready: true, userId: null }),
    ).toBe("unavailable");
  });
});

describe("safeNextPath", () => {
  it("keeps internal paths", () => {
    expect(safeNextPath("/classroom")).toBe("/classroom");
    expect(safeNextPath("/exam?paper=1")).toBe("/exam?paper=1");
  });

  it("falls back for absolute URLs", () => {
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("http://evil.example")).toBe("/");
  });

  it("falls back for protocol-relative URLs", () => {
    expect(safeNextPath("//evil.example")).toBe("/");
  });

  it("falls back for empty or missing values", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath("")).toBe("/");
    expect(safeNextPath("classroom")).toBe("/");
  });

  it("honours a custom fallback", () => {
    expect(safeNextPath(null, "/auth")).toBe("/auth");
  });
});

describe("humaniseAuthError", () => {
  it("translates known Supabase messages", () => {
    expect(humaniseAuthError("Invalid login credentials")).toMatch(/not recognised/);
    expect(humaniseAuthError("Email not confirmed")).toMatch(/Confirm your email/);
  });

  it("passes unknown messages through unchanged", () => {
    expect(humaniseAuthError("Something unexpected happened")).toBe(
      "Something unexpected happened",
    );
  });
});
