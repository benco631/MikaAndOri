import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { resetDb } from "../helpers";
import { prisma } from "@/lib/db";

const claudeMock = vi.fn();
vi.mock("@/lib/conversation/nlu-claude", () => ({ interpretWithClaude: (...args: unknown[]) => claudeMock(...args) }));

const { interpret } = await import("@/lib/conversation/nlu");

beforeEach(async () => {
  await resetDb();
  claudeMock.mockReset();
  process.env.NLU_MODE = "claude";
  resetEnvCache();
});
afterEach(() => {
  process.env.NLU_MODE = "rules";
  resetEnvCache();
});

describe("NLU dispatch in claude mode (Claude mocked)", () => {
  it("uses Claude's validated interpretation", async () => {
    claudeMock.mockResolvedValue({ intent: "attending", adults: 2, children: 1, total: null, bare_number: null, ambiguous: false });
    const r = await interpret("אנחנו נגיע עם הקטנה", "awaiting_rsvp", 100);
    expect(r.source).toBe("claude");
    expect(r.interpretation.children).toBe(1);
    expect(claudeMock).toHaveBeenCalledWith("אנחנו נגיע עם הקטנה", "awaiting_rsvp", "claude-opus-5-5");
  });

  it("falls back to rules when Claude fails", async () => {
    claudeMock.mockRejectedValue(new Error("api_error_500"));
    const r = await interpret("מגיע לבד", "awaiting_rsvp", 100);
    expect(r.source).toBe("rules_fallback");
    expect(r.interpretation).toMatchObject({ intent: "attending", adults: 1, children: 0 });
  });

  it("falls back to rules when the AI budget is exhausted", async () => {
    claudeMock.mockResolvedValue({ intent: "other", adults: null, children: null, total: null, bare_number: null, ambiguous: true });
    const a = await interpret("אנחנו ארבעה", "awaiting_rsvp", 1);
    const b = await interpret("אנחנו ארבעה", "awaiting_rsvp", 1);
    expect(a.source).toBe("claude");
    expect(b.source).toBe("rules_fallback");
    expect(claudeMock).toHaveBeenCalledTimes(1);
    const usage = await prisma.usageCounter.findMany();
    expect(usage[0].count).toBe(1);
  });

  it("skips the model for trivial answers", async () => {
    const r = await interpret("כן", "awaiting_confirmation", 100);
    expect(r.source).toBe("rules");
    expect(claudeMock).not.toHaveBeenCalled();
  });
});
