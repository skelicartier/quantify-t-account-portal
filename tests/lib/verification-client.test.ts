const mocks = vi.hoisted(() => ({
  AzureAuthClient: vi.fn(),
}));

vi.mock("@/lib/azure-auth-config", () => ({
  getAzureAuthConfig: () => ({
    apiUrl: "https://test-api.example.com",
    cookieName: "qt-session",
    refreshTokenName: "qt-refresh",
    cookieOptions: { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
  }),
}));

vi.mock("@/lib/azure-auth-client", () => ({
  AzureAuthClient: mocks.AzureAuthClient,
}));

import { verifyCurrentPassword } from "@/lib/supabase/verification-client";

function installIsolated(
  options: {
    signInResult?: unknown;
    signInThrows?: boolean;
    signOutThrows?: boolean;
  } = {},
) {
  const signIn = vi.fn(async () => {
    if (options.signInThrows) throw new Error("transport failed");
    return (
      options.signInResult ?? {
        user: { id: "user-1", email: "user@example.com" },
        session: { access_token: "isolated-token", refresh_token: "isolated-refresh" },
      }
    );
  });
  const signOut = vi.fn(async () => {
    if (options.signOutThrows) throw new Error("transport failed");
  });
  mocks.AzureAuthClient.mockImplementation(function (this: Record<string, unknown>) {
    this.signIn = signIn;
    this.signOut = signOut;
  });
  return { signIn, signOut };
}

beforeEach(() => vi.clearAllMocks());

describe("isolated reauthentication client", () => {
  it("creates an Azure auth client with the correct API URL", () => {
    installIsolated();
    verifyCurrentPassword("user@example.com", "right-password");
    expect(mocks.AzureAuthClient).toHaveBeenCalledWith("https://test-api.example.com");
  });

  it("verifies a correct password without touching cookies", async () => {
    const { signIn } = installIsolated();

    await expect(verifyCurrentPassword("user@example.com", "right-password")).resolves.toBe(
      "verified",
    );

    expect(signIn).toHaveBeenCalledWith("user@example.com", "right-password");
  });

  it("reports rejected for failed sign-in", async () => {
    installIsolated({ signInResult: { user: null } });

    await expect(verifyCurrentPassword("user@example.com", "wrong")).resolves.toBe("rejected");
  });

  it("reports rejected when sign-in throws", async () => {
    installIsolated({ signInThrows: true });

    await expect(verifyCurrentPassword("user@example.com", "wrong")).resolves.toBe("unavailable");
  });

  it("reports unavailable when email does not match", async () => {
    installIsolated({
      signInResult: {
        user: { id: "user-1", email: "someone.else@example.com" },
        session: { access_token: "isolated-token" },
      },
    });

    await expect(verifyCurrentPassword("user@example.com", "right-password")).resolves.toBe(
      "unavailable",
    );
  });
});

describe("the session a password check signs in", () => {
  // The check is a real sign-in on the service, which opens a session row good for weeks.
  // Left open, every check added an active session to the person's Sessions list, and the
  // password change then counted it among the "other sessions" it signed out.
  it("is ended before the answer is given, so nothing is left signed in", async () => {
    const { signIn, signOut } = installIsolated();

    await expect(verifyCurrentPassword("user@example.com", "right-password")).resolves.toBe(
      "verified",
    );

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith("isolated-token", "isolated-refresh");
    expect(signOut.mock.invocationCallOrder[0]).toBeGreaterThan(
      signIn.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it("is ended even when the answer is not the caller's own account", async () => {
    const { signOut } = installIsolated({
      signInResult: {
        user: { id: "user-2", email: "someone.else@example.com" },
        session: { access_token: "isolated-token", refresh_token: "isolated-refresh" },
      },
    });

    await verifyCurrentPassword("user@example.com", "right-password");

    expect(signOut).toHaveBeenCalledWith("isolated-token", "isolated-refresh");
  });

  it("does not turn a correct password into a failure when ending the session fails", async () => {
    installIsolated({ signOutThrows: true });

    await expect(verifyCurrentPassword("user@example.com", "right-password")).resolves.toBe(
      "verified",
    );
  });

  it("asks for nothing to be ended when the service opened no session", async () => {
    const rejected = installIsolated({ signInResult: { user: null } });
    await verifyCurrentPassword("user@example.com", "wrong");

    const unreachable = installIsolated({ signInThrows: true });
    await verifyCurrentPassword("user@example.com", "wrong");

    expect(rejected.signOut).not.toHaveBeenCalled();
    expect(unreachable.signOut).not.toHaveBeenCalled();
  });
});
