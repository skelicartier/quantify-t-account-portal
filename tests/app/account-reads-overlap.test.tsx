/**
 * The account layout's and overview's extra reads travel alongside the account guard instead
 * of after it. Nothing they read is shown unless the guard passes.
 */

const mocks = vi.hoisted(() => ({
  requireCurrentAccount: vi.fn(),
  getCurrentSessions: vi.fn(),
  getCurrentActivityEvents: vi.fn(),
  getAdminEntry: vi.fn(),
  getCurrentAccessHold: vi.fn(),
  readConsoleTheme: vi.fn(),
}));

vi.mock("@/lib/dal/account", () => ({
  requireCurrentAccount: mocks.requireCurrentAccount,
  getCurrentSessions: mocks.getCurrentSessions,
  getCurrentActivityEvents: mocks.getCurrentActivityEvents,
}));
vi.mock("@/lib/admin/access", () => ({ getAdminEntry: mocks.getAdminEntry }));
vi.mock("@/lib/dal/access", () => ({ getCurrentAccessHold: mocks.getCurrentAccessHold }));
vi.mock("@/lib/dal/theme", () => ({ readConsoleTheme: mocks.readConsoleTheme }));
vi.mock("@/app/account/actions", () => ({ logout: vi.fn(), setConsoleTheme: vi.fn() }));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-10-06T00:00:00Z") }));
vi.mock("@/components/account/account-overview", () => ({ AccountOverview: () => null }));
vi.mock("@/components/shell/console-shell", () => ({ ConsoleShell: () => null }));

import AccountLayout from "@/app/account/layout";
import AccountPage from "@/app/account/page";

const account = {
  userId: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
  email: "user@example.com",
  displayName: "Avery Stone",
  initials: "AS",
  subscriptionTier: "free",
};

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
  mocks.requireCurrentAccount.mockResolvedValue(account);
  mocks.getCurrentSessions.mockResolvedValue([]);
  mocks.getCurrentActivityEvents.mockResolvedValue([]);
  mocks.getAdminEntry.mockResolvedValue(null);
  mocks.getCurrentAccessHold.mockResolvedValue(null);
  mocks.readConsoleTheme.mockResolvedValue("dark");
});

it("starts the layout's role and access reads while the guard is still answering", async () => {
  const guard = deferred<typeof account>();
  mocks.requireCurrentAccount.mockReturnValue(guard.promise);

  const layout = AccountLayout({ children: null });
  await flush();

  expect(mocks.getAdminEntry).toHaveBeenCalledTimes(1);
  expect(mocks.getCurrentAccessHold).toHaveBeenCalledTimes(1);
  guard.resolve(account);
  await expect(layout).resolves.toBeTruthy();
});

it("starts the overview's sessions, activity and role reads while the guard is still answering", async () => {
  const guard = deferred<typeof account>();
  mocks.requireCurrentAccount.mockReturnValue(guard.promise);

  const page = AccountPage();
  await flush();

  expect(mocks.getCurrentSessions).toHaveBeenCalledTimes(1);
  expect(mocks.getCurrentActivityEvents).toHaveBeenCalledTimes(1);
  expect(mocks.getAdminEntry).toHaveBeenCalledTimes(1);
  guard.resolve(account);
  await expect(page).resolves.toBeTruthy();
});

it("renders nothing from those reads when the guard redirects, and leaves nothing unhandled", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  mocks.requireCurrentAccount.mockRejectedValue(new Error("NEXT_REDIRECT:/passkey"));
  mocks.getCurrentSessions.mockRejectedValue(new Error("refused"));
  mocks.readConsoleTheme.mockRejectedValue(new Error("refused"));

  await expect(AccountPage()).rejects.toThrow("NEXT_REDIRECT:/passkey");
  await expect(AccountLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/passkey");
  await flush();

  process.off("unhandledRejection", unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
