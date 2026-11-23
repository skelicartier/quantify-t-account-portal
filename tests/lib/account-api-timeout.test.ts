/**
 * Every call to the Account API gives up after a bounded time.
 *
 * Neither client passed a signal to `fetch`, so a stalled service (a locked database, a
 * Lambda that never answers) held every protected navigation, and the proxy's session read in
 * front of it, for the platform's whole function lifetime before a platform error page. With
 * a timeout, the call fails as "unreachable" and the console's own "temporarily unavailable"
 * states, which already exist, are what the person sees.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

import { ACCOUNT_API_TIMEOUT_MS, AzureAuthClient, AzureAuthError } from "@/lib/azure-auth-client";
import { AccountApiUnavailableError, fetchAccountApiMe } from "@/lib/admin/account-api";

const ENVIRONMENT = { QT_ACCOUNT_API_URL: "https://account.example.test/api/v1" };

function timeoutError(): Error {
  return Object.assign(new Error("The operation was aborted due to timeout"), {
    name: "TimeoutError",
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the sign-in client", () => {
  it("gives every call a timeout signal", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const inits: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        inits.push(init);
        return new Response(JSON.stringify({ ok: true, user: { id: "u" } }), { status: 200 });
      }),
    );

    await new AzureAuthClient("https://account.example.test").getUser("token");

    expect(timeout).toHaveBeenCalledWith(ACCOUNT_API_TIMEOUT_MS);
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("reports a call that timed out as the service being unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw timeoutError();
      }),
    );

    const failure = await new AzureAuthClient("https://account.example.test")
      .getUser("token")
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AzureAuthError);
    expect(failure).toMatchObject({ status: 0, code: "network_error" });
  });
});

describe("the account client", () => {
  it("gives every call a timeout signal, and a call that timed out is unavailable", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetcher = vi.fn(async (_url: URL | string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw timeoutError();
    });

    await expect(
      fetchAccountApiMe("token", { environment: ENVIRONMENT, fetcher: fetcher as typeof fetch }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(timeout).toHaveBeenCalledWith(ACCOUNT_API_TIMEOUT_MS);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
