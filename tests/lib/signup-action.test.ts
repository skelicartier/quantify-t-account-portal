import { CHALLENGE_FIELD_NAME } from "@/lib/auth/challenge";
import {
  CONSENT_SCHEMA_VERSION,
  LEGAL_CONSENT_FIELD_NAME,
  PRIVACY_VERSION,
  TERMS_VERSION,
} from "@/lib/auth/consent";
import { INITIAL_SIGNUP_STATE } from "@/lib/auth/signup";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  cookieSet: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: mocks.cookieSet }),
}));

import { signup } from "@/app/signup/actions";

const HANDOFF_PATH = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";

function signupFormData(): FormData {
  const formData = new FormData();
  formData.set("email", "New.User@Example.com");
  formData.set("password", "twelve-character-password");
  formData.set("passwordConfirmation", "twelve-character-password");
  formData.set(LEGAL_CONSENT_FIELD_NAME, "on");
  formData.set(CHALLENGE_FIELD_NAME, "turnstile-response");
  return formData;
}

describe("signup Server Action", () => {
  beforeEach(() => vi.clearAllMocks());

  it("creates the account through the Azure auth client", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: { id: "new-user" }, session: null },
      error: null,
    });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const result = await signup(INITIAL_SIGNUP_STATE, signupFormData());

    // The fifth argument is the consent record. The tick box was always enforced; the
    // versions were never sent, so the account service could say somebody consented and
    // not to what. Only this side knows, because only this side renders the links.
    expect(signUp).toHaveBeenCalledWith(
      "new.user@example.com",
      "twelve-character-password",
      "",
      "",
      expect.objectContaining({
        consent_schema_version: CONSENT_SCHEMA_VERSION,
        terms_version: TERMS_VERSION,
        privacy_version: PRIVACY_VERSION,
        consent_source: "account_portal_signup",
        consent_captured_at: expect.any(String),
      }),
    );
    expect(result.status).toBe("accepted");
    expect(JSON.stringify(result)).not.toContain("twelve-character-password");
    expect(JSON.stringify(result)).not.toContain("turnstile-response");
  });

  it("says a new account is an application when the service says it is pending", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: { id: "new-user", access_status: "pending" }, session: null },
      error: null,
    });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const result = await signup(INITIAL_SIGNUP_STATE, signupFormData());

    expect(result).toMatchObject({ status: "accepted", access: "pending" });
  });

  it("adds nothing for a service that sends no status", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: { user: { id: "new-user" }, session: null },
      error: null,
    });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const result = await signup(INITIAL_SIGNUP_STATE, signupFormData());

    expect(result.status).toBe("accepted");
    expect(result).not.toHaveProperty("access");
  });

  it("says so when the address already has an account, and whether a new link went out", async () => {
    const signUp = vi.fn().mockResolvedValue({
      data: null,
      error: {
        status: 409,
        code: "account_exists",
        message: "An account with this email address already exists.",
        details: { confirmed: true, confirmation_resent: false },
      },
    });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const existing = await signup(INITIAL_SIGNUP_STATE, signupFormData());
    expect(existing).toMatchObject({
      status: "exists",
      account: { confirmed: true, confirmationResent: false },
    });
    expect(existing.message).toMatch(/already exists/u);

    signUp.mockResolvedValue({
      data: null,
      error: {
        status: 409,
        code: "account_exists",
        message: "already",
        details: { confirmed: false, confirmation_resent: true },
      },
    });
    const unverified = await signup(INITIAL_SIGNUP_STATE, signupFormData());
    expect(unverified).toMatchObject({
      status: "exists",
      account: { confirmed: false, confirmationResent: true },
    });
    expect(unverified.message).toMatch(/not verified|new confirmation/iu);
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("tells an unverified address how a new link is really sent when none went out", async () => {
    // There is no "request a new link" action after signing in: the service sends a new
    // link only when sign-up is submitted again, a few times an hour.
    const signUp = vi.fn().mockResolvedValue({
      data: null,
      error: {
        status: 409,
        code: "account_exists",
        message: "already",
        details: { confirmed: false, confirmation_resent: false },
      },
    });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const result = await signup(INITIAL_SIGNUP_STATE, signupFormData());

    expect(result.message).not.toMatch(/sign in to request/iu);
    expect(result.message).toMatch(/submit this form again in an hour/u);
  });

  it("rejects invalid input before creating an Azure client", async () => {
    const formData = signupFormData();
    formData.delete(LEGAL_CONSENT_FIELD_NAME);

    const result = await signup(INITIAL_SIGNUP_STATE, formData);

    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
  });
});

describe("signup with a desktop handoff", () => {
  beforeEach(() => vi.clearAllMocks());

  function acceptingClient() {
    return {
      signUp: vi.fn().mockResolvedValue({
        data: { user: { id: "new-user" }, session: null },
        error: null,
      }),
    };
  }

  it("remembers the handoff so email confirmation can return to the app", async () => {
    mocks.createServerAzureClient.mockResolvedValue(acceptingClient());
    const formData = signupFormData();
    formData.set("next", HANDOFF_PATH);

    const result = await signup(INITIAL_SIGNUP_STATE, formData);

    expect(result.status).toBe("accepted");
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "qt-connect-return",
      HANDOFF_PATH,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 1800 }),
    );
  });

  it("does not remember any other destination", async () => {
    mocks.createServerAzureClient.mockResolvedValue(acceptingClient());
    const formData = signupFormData();
    formData.set("next", "/admin");

    const result = await signup(INITIAL_SIGNUP_STATE, formData);

    expect(result.status).toBe("accepted");
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("does not remember the handoff when registration fails", async () => {
    mocks.createServerAzureClient.mockResolvedValue({
      signUp: vi.fn().mockResolvedValue({ data: null, error: { message: "refused" } }),
    });
    const formData = signupFormData();
    formData.set("next", HANDOFF_PATH);

    const result = await signup(INITIAL_SIGNUP_STATE, formData);

    expect(result.status).toBe("error");
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });
});

describe("signup with a plan chosen on the website", () => {
  beforeEach(() => vi.clearAllMocks());

  function planForm(): FormData {
    const formData = signupFormData();
    formData.set("plan", "terminal-pro");
    formData.set("interval", "year");
    formData.set("currency", "USD");
    formData.set("addons", "more-ai,not-an-addon");
    return formData;
  }

  it("remembers the allow-listed plan so the confirmation link can lead back to it", async () => {
    mocks.createServerAzureClient.mockResolvedValue({
      signUp: vi
        .fn()
        .mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null }),
    });

    const result = await signup(INITIAL_SIGNUP_STATE, planForm());

    expect(result.status).toBe("accepted");
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "qt-plan-intent",
      "plan=terminal-pro&interval=year&currency=USD&addons=more-ai",
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 86_400 }),
    );
  });

  it("remembers it too when a fresh link goes out to an unverified account", async () => {
    mocks.createServerAzureClient.mockResolvedValue({
      signUp: vi.fn().mockResolvedValue({
        data: null,
        error: {
          status: 409,
          code: "account_exists",
          message: "already",
          details: { confirmed: false, confirmation_resent: true },
        },
      }),
    });

    await signup(INITIAL_SIGNUP_STATE, planForm());

    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "qt-plan-intent",
      expect.stringContaining("plan=terminal-pro"),
      expect.anything(),
    );
  });

  it("remembers nothing for a plan it does not sell, or when registration fails", async () => {
    mocks.createServerAzureClient.mockResolvedValue({
      signUp: vi
        .fn()
        .mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null }),
    });
    const unknown = signupFormData();
    unknown.set("plan", "enterprise");
    await signup(INITIAL_SIGNUP_STATE, unknown);
    expect(mocks.cookieSet).not.toHaveBeenCalled();

    mocks.createServerAzureClient.mockResolvedValue({
      signUp: vi.fn().mockResolvedValue({ data: null, error: { message: "refused" } }),
    });
    await signup(INITIAL_SIGNUP_STATE, planForm());
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("no longer needs the password typed twice, but refuses a confirmation that differs", async () => {
    const signUp = vi
      .fn()
      .mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });

    const once = signupFormData();
    once.delete("passwordConfirmation");
    await expect(signup(INITIAL_SIGNUP_STATE, once)).resolves.toMatchObject({ status: "accepted" });

    const differs = signupFormData();
    differs.set("passwordConfirmation", "something-else-entirely");
    const result = await signup(INITIAL_SIGNUP_STATE, differs);
    expect(result.status).toBe("error");
    expect(result.fieldErrors.passwordConfirmation).toEqual(["Passwords do not match."]);
  });
});

describe("signup sends the chosen plan to the Account API", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends plan_intent rebuilt from the allow-lists, catalogue slugs included", async () => {
    const signUp = vi
      .fn()
      .mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });
    const formData = signupFormData();
    formData.set("plan", "terminal-pro");
    formData.set("interval", "month");
    formData.set("currency", "INR");
    formData.set("addons", "global-intel-pack,ai-plus,<script>,trading-pack");

    const result = await signup(INITIAL_SIGNUP_STATE, formData);

    expect(result.status).toBe("accepted");
    expect(signUp).toHaveBeenCalledTimes(1);
    const args = signUp.mock.calls[0] as unknown[];
    expect(args[5]).toEqual({
      plan: "terminal-pro",
      interval: "month",
      currency: "INR",
      addons: ["ai-plus", "trading-pack", "global-intel-pack"],
    });
  });

  it("sends no plan_intent when the link chose no plan", async () => {
    const signUp = vi
      .fn()
      .mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null });
    mocks.createServerAzureClient.mockResolvedValue({ signUp });
    const formData = signupFormData();
    formData.set("plan", "enterprise-gold");
    formData.set("addons", "ai-plus");

    await signup(INITIAL_SIGNUP_STATE, formData);

    expect((signUp.mock.calls[0] as unknown[]).length).toBe(5);
  });
});
