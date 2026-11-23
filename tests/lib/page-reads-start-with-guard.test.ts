/**
 * The Data and Notifications pages' own reads travel alongside the account guard instead of
 * after it, and what they read is still handed on only once the guard has passed.
 */

const mocks = vi.hoisted(() => ({
  requireCurrentAccount: vi.fn(),
  createServerAzureClient: vi.fn(),
  fetchAccountApiAccountLifecycle: vi.fn(),
  fetchAccountApiNotifications: vi.fn(),
  fetchAccountApiNotificationState: vi.fn(),
  redirect: vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/dal/account", () => ({ requireCurrentAccount: mocks.requireCurrentAccount }));
vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/admin/account-api", async (original) => ({
  ...(await original<typeof import("@/lib/admin/account-api")>()),
  fetchAccountApiAccountLifecycle: mocks.fetchAccountApiAccountLifecycle,
  fetchAccountApiNotifications: mocks.fetchAccountApiNotifications,
  fetchAccountApiNotificationState: mocks.fetchAccountApiNotificationState,
}));

import { AccountApiRequestError, AccountApiUnavailableError } from "@/lib/admin/account-api";
import { requireCurrentAccountLifecycle } from "@/lib/dal/lifecycle";
import { requireCurrentNotificationCenter } from "@/lib/dal/notifications";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "access-token" });
  mocks.requireCurrentAccount.mockResolvedValue({ userId: "user" });
  mocks.fetchAccountApiAccountLifecycle.mockResolvedValue({ revision: "r1" });
  mocks.fetchAccountApiNotifications.mockResolvedValue({ notifications: [] });
  mocks.fetchAccountApiNotificationState.mockResolvedValue({ state: [] });
});

describe("the Data page's lifecycle read", () => {
  it("starts while the account guard is still answering", async () => {
    const guard = deferred<{ userId: string }>();
    mocks.requireCurrentAccount.mockReturnValue(guard.promise);

    const page = requireCurrentAccountLifecycle();
    await flush();

    expect(mocks.fetchAccountApiAccountLifecycle).toHaveBeenCalledWith("access-token");
    guard.resolve({ userId: "user" });
    await expect(page).resolves.toEqual({ revision: "r1" });
  });

  it("hands nothing on when the guard redirects, and leaves no rejection unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    mocks.requireCurrentAccount.mockRejectedValue(new Error("NEXT_REDIRECT:/passkey"));
    mocks.fetchAccountApiAccountLifecycle.mockRejectedValue(new Error("refused"));

    await expect(requireCurrentAccountLifecycle()).rejects.toThrow("NEXT_REDIRECT:/passkey");
    await flush();

    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("still sends a signed-out read to sign in, and an outage to the error page", async () => {
    mocks.fetchAccountApiAccountLifecycle.mockRejectedValue(
      new AccountApiRequestError({
        status: 401,
        code: "unauthorized",
        message: "x",
        correlationId: null,
      }),
    );
    await expect(requireCurrentAccountLifecycle()).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Faccount%2Fdata",
    );

    mocks.fetchAccountApiAccountLifecycle.mockRejectedValue(new Error("down"));
    await expect(requireCurrentAccountLifecycle()).rejects.toBeInstanceOf(
      AccountApiUnavailableError,
    );

    mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => null });
    await expect(requireCurrentAccountLifecycle()).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Faccount%2Fdata",
    );
  });
});

describe("the Notifications page's reads", () => {
  it("start while the account guard is still answering", async () => {
    const guard = deferred<{ userId: string }>();
    mocks.requireCurrentAccount.mockReturnValue(guard.promise);

    const page = requireCurrentNotificationCenter();
    await flush();

    expect(mocks.fetchAccountApiNotifications).toHaveBeenCalledWith("access-token");
    expect(mocks.fetchAccountApiNotificationState).toHaveBeenCalledWith("access-token");
    guard.resolve({ userId: "user" });
    await expect(page).resolves.toEqual({
      document: { notifications: [] },
      state: { state: [] },
    });
  });

  it("hand nothing on when the guard redirects, and leave no rejection unhandled", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    mocks.requireCurrentAccount.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    mocks.fetchAccountApiNotifications.mockRejectedValue(new Error("refused"));

    await expect(requireCurrentNotificationCenter()).rejects.toThrow("NEXT_REDIRECT:/login");
    await flush();

    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
