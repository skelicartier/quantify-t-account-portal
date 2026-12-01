// @vitest-environment node
/**
 * Every admin server action, found by walking `src/app/admin`, refuses a customer by itself.
 * An action is a POST endpoint that can be called from any address, so the proxy's door in
 * front of /admin is not enough on its own: each action's own gate must say no, and nothing
 * the action does may reach the service beyond asking who the caller is.
 */
const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: vi.fn(async () => ({
    getAccessToken: () => "token-of-a-customer",
    getUser: async () => ({ data: { user: { id: "u-1", email: "user@example.test" } } }),
  })),
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  getCurrentAssurance: vi.fn(async () => ({
    verifiedTotpFactors: [],
    unverifiedTotpFactorIds: [],
    currentLevel: "aal1",
    requiredLevel: "aal1",
    mfaEnrolled: false,
    challengeRequired: false,
    levelReadable: true,
    factorsReadable: true,
    passkey: { enrolled: false, fresh: false },
  })),
}));
vi.mock("@/lib/security/action-origin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  );
  return { ...actual, requireSameOriginServerAction: vi.fn(async () => undefined) };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ origin: "https://console.quantifyterminal.com" })),
  cookies: vi.fn(async () => ({ get: () => undefined, getAll: () => [], set: vi.fn() })),
}));

const modules = import.meta.glob("../../src/app/admin/**/actions.ts");

/** A form with every field an admin form might send, so validation is not what stops it. */
function filledForm(): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    userId: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
    role: "admin",
    plan: "pro",
    code: "LAUNCH50",
    reason: "a reason long enough to pass",
    confirm: "on",
    value: "1",
    name: "x",
    status: "active",
  })) {
    data.set(name, value);
  }
  return data;
}

beforeEach(() => {
  mocks.calls.length = 0;
  vi.stubEnv("QT_ACCOUNT_API_URL", "https://api.example.test/api/v1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/me")) {
        return Response.json({
          ok: true,
          correlation_id: "qt-me",
          user: {
            user_id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c99",
            email: "user@example.test",
            is_active: true,
          },
          role: {
            effective: "user",
            database: "user",
            legacy: null,
            mismatch: null,
            break_glass: false,
          },
          capabilities: ["account:read-self"],
          environment: "production",
        });
      }
      mocks.calls.push(url);
      return Response.json({ ok: true });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("finds the admin actions", () => {
  expect(Object.keys(modules).length).toBeGreaterThanOrEqual(12);
});

describe.each(Object.keys(modules))("%s, called by a customer", (path) => {
  it("refuses every action and reaches nothing in the service", async () => {
    const actions = (await modules[path]!()) as Record<string, unknown>;
    const names = Object.keys(actions).filter((name) => typeof actions[name] === "function");
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const action = actions[name] as (...args: unknown[]) => Promise<unknown>;
      let result: unknown;
      try {
        result = await action(undefined, filledForm());
      } catch {
        result = "thrown";
      }
      try {
        await action(filledForm());
      } catch {
        // A throw is a refusal too.
      }
      expect(mocks.calls, `${name} reached the service`).toEqual([]);
      const status = (result as { status?: string; ok?: boolean } | null)?.status;
      expect(status, `${name} succeeded for a customer`).not.toBe("success");
    }
  });
});
