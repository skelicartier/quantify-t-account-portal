/**
 * The link staff send to a new address. The account moves only when it is opened, and the
 * reader is told plainly whether it moved; a limited attempt is not called a dead link.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

import { AzureAuthError } from "@/lib/azure-auth-client";

const mocks = vi.hoisted(() => ({ confirmEmailChange: vi.fn() }));

vi.mock("@/lib/azure-auth-config", () => ({
  getAzureAuthConfig: () => ({ apiUrl: "https://account.example/api/v1" }),
}));
vi.mock("@/lib/azure-auth-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/azure-auth-client")>();
  return {
    ...actual,
    AzureAuthClient: class {
      confirmEmailChange = mocks.confirmEmailChange;
    },
  };
});

import { GET } from "@/app/auth/confirm-email-change/route";

const URL_WITH_TOKEN = "https://console.example/auth/confirm-email-change?token=abc";

describe("opening a new address's link", () => {
  beforeEach(() => vi.clearAllMocks());

  it("moves the account and says to sign in with the new address", async () => {
    mocks.confirmEmailChange.mockResolvedValue(undefined);
    const response = await GET(new Request(URL_WITH_TOKEN));
    expect(mocks.confirmEmailChange).toHaveBeenCalledWith("abc");
    expect(response.status).toBe(303);
    expect(response.headers.get("location") ?? "").toContain("reason=email-changed");
  });

  it("calls a used or forged link dead, and never sends no token", async () => {
    mocks.confirmEmailChange.mockRejectedValue(new Error("expired"));
    const dead = await GET(new Request(URL_WITH_TOKEN));
    expect(dead.headers.get("location") ?? "").toContain("reason=invalid-email-change-link");

    const missing = await GET(new Request("https://console.example/auth/confirm-email-change"));
    expect(missing.headers.get("location") ?? "").toContain("reason=invalid-email-change-link");
    expect(mocks.confirmEmailChange).toHaveBeenCalledTimes(1);
  });

  it("does not call a limited attempt a dead link", async () => {
    mocks.confirmEmailChange.mockRejectedValue(
      new AzureAuthError({
        status: 429,
        code: "rate_limited",
        message: "Too many attempts. Wait before trying again.",
        correlationId: "c-1",
        details: { retry_after_seconds: 60 },
      }),
    );
    const response = await GET(new Request(URL_WITH_TOKEN));
    expect(response.headers.get("location") ?? "").toContain("reason=too-many-attempts");
  });
});
