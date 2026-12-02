/**
 * The purchase journey, end to end against the mock Account API, through the console's own
 * code at each step:
 *
 *   the website's Buy link  /signup?plan=terminal-pro&interval=month&currency=INR&addons=ai-plus
 *   -> the sign-up action, which sends `plan_intent`
 *   -> the confirmation email's link, which the service builds with the plan on it
 *   -> /auth/confirm, a page whose button confirms the address and carries the plan on to sign-in
 *   -> sign-in, which lands on /account/welcome with the plan
 *   -> the welcome page, with Terminal Pro and AI Plus pre-selected
 *   -> checkout for the plan and the add-on, and the service's confirmation
 *   -> the download.
 *
 * Four services: payments on or off, the trial on or off. The mock is started as its own
 * process on a free local port, as `npm run mock:api` starts it; nothing leaves the machine.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WelcomeFlow } from "@/components/account/welcome-flow";
import { confirmationOf, addonConfirmationOf } from "@/lib/account/billing";
import { parsePurchaseIntent } from "@/lib/account/commerce";
import {
  confirmAccountApiCheckout,
  fetchAccountApiBilling,
  fetchAccountApiDownloads,
  fetchAccountApiEntitlements,
  fetchAccountApiPublicPricing,
  requestAccountApiDownloadLink,
  startAccountApiAddonCheckout,
  startAccountApiCheckout,
} from "@/lib/admin/account-api";
import { postSignInPath } from "@/lib/auth/login";
import { planIntentFromSearchParams } from "@/lib/auth/plan-intent";
import { CHALLENGE_FIELD_NAME } from "@/lib/auth/challenge";
import { LEGAL_CONSENT_FIELD_NAME } from "@/lib/auth/consent";
import { INITIAL_SIGNUP_STATE } from "@/lib/auth/signup";
import { AzureAuthClient } from "@/lib/azure-auth-client";

const mocks = vi.hoisted(() => ({ api: "" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ set: vi.fn(), get: vi.fn() }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/account/welcome",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/security/action-origin", async () => ({
  ...(await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  )),
  requireSameOriginServerAction: vi.fn(async () => undefined),
}));
// The sign-up action's client, as the server builds it, pointed at the mock.
vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: async () => ({
    async signUp(...args: Parameters<AzureAuthClient["signUp"]>) {
      try {
        return { data: await new AzureAuthClient(mocks.api).signUp(...args), error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  }),
}));

import { signup } from "@/app/signup/actions";
import { confirmEmailAddress } from "@/app/auth/confirm/actions";
import ConfirmEmailPage from "@/app/auth/confirm/page";

const BUY_LINK = {
  plan: "terminal-pro",
  interval: "month",
  currency: "INR",
  addons: "ai-plus",
} as const;

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address ? address.port : 0));
    });
  });
}

async function startMock(
  env: Record<string, string>,
): Promise<{ child: ChildProcess; api: string; origin: string }> {
  const port = await freePort();
  const child = spawn(resolve("node_modules/.bin/tsx"), ["scripts/mock-account-api.ts"], {
    env: {
      ...process.env,
      ...env,
      MOCK_PORT: String(port),
      MOCK_SITE_URL: "http://localhost:3000",
    },
    stdio: "ignore",
  });
  const origin = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/v1/health`);
      if (response.ok) return { child, api: `${origin}/api/v1`, origin };
    } catch {
      // not listening yet
    }
    await new Promise((wait) => setTimeout(wait, 150));
  }
  child.kill();
  throw new Error("the mock Account API did not start");
}

type Mode = {
  name: string;
  payments: boolean;
  trial: boolean;
  /** Left out: the mock's defaults, which are the service's (automatic, no trial on sign-up). */
  defaults?: boolean;
};

const MODES: Mode[] = [
  // The founder's journey (2 Dec 2026): sign up, admitted on confirming, no trial, buy, download.
  {
    name: "the founder's journey: no trial, automatic approval",
    payments: true,
    trial: false,
    defaults: true,
  },
  { name: "payments on, a trial on sign-up", payments: true, trial: true },
  { name: "payments off, a trial on sign-up", payments: false, trial: true },
  { name: "payments off, no trial", payments: false, trial: false },
];

describe.each(MODES)("the purchase journey: $name", (mode) => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  let environment: Record<string, string>;
  const email = `buyer-${mode.payments ? "p" : "n"}${mode.trial ? "t" : "n"}@example.test`;
  const password = "a-long-enough-password-1";

  beforeAll(async () => {
    mock = await startMock(
      mode.defaults
        ? { MOCK_PAYMENTS: "on" }
        : { MOCK_PAYMENTS: mode.payments ? "on" : "off", MOCK_TRIAL: mode.trial ? "on" : "off" },
    );
    mocks.api = mock.api;
    environment = { QT_ACCOUNT_API_URL: mock.api };
    vi.stubEnv("QT_ACCOUNT_API_URL", mock.api);
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
  }, 30_000);

  afterAll(() => {
    vi.unstubAllEnvs();
    mock?.child.kill();
  });

  it("goes from the Buy link to the download", async () => {
    // 1. The website's Buy link, read by the sign-up page's own allow-list.
    const intent = planIntentFromSearchParams(BUY_LINK);
    expect(intent).toEqual({
      plan: "terminal-pro",
      interval: "month",
      currency: "INR",
      addons: ["ai-plus"],
    });

    // 2. The sign-up form, as the page renders it with the plan in hidden fields.
    const form = new FormData();
    form.set("fullName", "Asha Buyer");
    form.set("email", email);
    form.set("password", password);
    form.set(LEGAL_CONSENT_FIELD_NAME, "on");
    form.set(CHALLENGE_FIELD_NAME, "turnstile-response");
    for (const [name, value] of Object.entries(BUY_LINK)) form.set(name, value);
    const signedUp = await signup(INITIAL_SIGNUP_STATE, form);
    expect(signedUp).toMatchObject({ status: "accepted" });

    // 3. The confirmation email's link carries the plan, from the service.
    const outbox = (await (await fetch(`${mock.origin}/__mock/outbox?email=${email}`)).json()) as {
      messages: Array<{ link: string }>;
    };
    const link = new URL(outbox.messages.at(-1)!.link);
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("plan")).toBe("terminal-pro");
    expect(link.searchParams.get("addons")).toBe("ai-plus");

    // 4. /auth/confirm opens a page; its button confirms the address and carries the plan on
    // to the "verified" page.
    const opened = render(
      await ConfirmEmailPage({
        searchParams: Promise.resolve(Object.fromEntries(link.searchParams)),
      }),
    );
    const pressed = new FormData();
    for (const input of opened.container.querySelectorAll("form input")) {
      pressed.append((input as HTMLInputElement).name, (input as HTMLInputElement).value);
    }
    opened.unmount();
    const landed = await confirmEmailAddress(pressed).then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : ""),
    );
    expect(landed).toMatch(/^NEXT_REDIRECT:\/auth\/confirmed/u);
    const verified = new URL(landed.slice("NEXT_REDIRECT:".length), "http://localhost");
    expect(verified.pathname).toBe("/auth/confirmed");
    expect(Object.fromEntries(verified.searchParams)).toMatchObject(BUY_LINK);

    // 5. Sign-in, from the verified page with the plan, lands on the welcome page with it.
    const session = await new AzureAuthClient(mock.api).signIn(email, password);
    const token = session.session!.access_token;
    const destination = postSignInPath(
      "/account",
      planIntentFromSearchParams(Object.fromEntries(verified.searchParams)),
    );
    expect(destination).toBe(
      "/account/welcome?plan=terminal-pro&interval=month&currency=INR&addons=ai-plus",
    );

    // 6. The welcome page: Terminal Pro, monthly, rupees, and AI Plus pre-selected.
    const welcome = new URL(destination, "http://localhost");
    const purchase = parsePurchaseIntent(Object.fromEntries(welcome.searchParams));
    expect(purchase).toEqual({
      plan: "desk",
      interval: "monthly",
      currency: "INR",
      addons: ["ai_plus"],
    });
    const before = await fetchAccountApiEntitlements(token, { environment });
    expect(before.access).toBe(mode.trial ? "trial" : "none");
    const pricing = await fetchAccountApiPublicPricing({ environment });
    const billing = await fetchAccountApiBilling(token, { environment });
    const user = userEvent.setup();
    render(
      <WelcomeFlow
        email={email}
        profile={{
          profileVersion: 1,
          firstName: "Asha",
          lastName: "Buyer",
          company: "",
          occupation: "",
          country: "",
          phone: "",
          kept: {},
        }}
        updateProfile={vi.fn()}
        pricing={pricing}
        billing={billing.billing}
        offers={billing.offers ?? []}
        addonOffers={billing.addon_offers ?? []}
        intent={purchase}
        access={before.access ?? null}
        trialEndsAt={before.trial_ends_at ?? null}
        held={null}
        startCheckout={vi.fn()}
        confirmCheckout={vi.fn()}
        startAddonCheckout={vi.fn()}
        confirmAddonCheckout={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    const plans = screen.getByRole("region", { name: "Choose your plan" });
    // With no trial on sign-up, nothing on the way offers or promises one.
    if (!mode.trial) expect(document.body.textContent ?? "").not.toMatch(/trial/iu);
    expect(within(plans).getByRole("radio", { name: /Terminal Pro/u })).toBeChecked();
    const aiPlus = within(plans).getByRole("checkbox", { name: /AI Plus/u });
    if (mode.payments) {
      expect(aiPlus).toBeChecked();
    } else {
      // Nothing is on sale while payments are off: the add-on is shown with its price, and
      // cannot be ticked until purchases open.
      expect(aiPlus).toBeDisabled();
      expect(within(plans).getByText("Purchases open soon.")).toBeInTheDocument();
    }

    // 7. Pay: the plan, then the add-on, each confirmed by the service, never by the page.
    const options = { environment, idempotencyKey: "journey" };
    if (mode.payments) {
      const plan = await startAccountApiCheckout(
        token,
        { plan: "desk", interval: "monthly", currency: "INR" },
        { ...options, idempotencyKey: "journey-plan" },
      );
      expect(plan.listed).toMatchObject({ currency: "INR", gst_percent: 18 });
      const paid = await confirmAccountApiCheckout(
        token,
        {
          razorpay_subscription_id: plan.subscription_id,
          razorpay_payment_id: "pay_JourneyPlan0001",
          razorpay_signature: "mock-signature",
        },
        { ...options, idempotencyKey: "journey-plan-confirm" },
      );
      expect(confirmationOf(paid, plan.subscription_id)).toEqual({
        status: "confirmed",
        scheduled: false,
      });
      const addon = await startAccountApiAddonCheckout(
        token,
        { addon: "ai_plus", interval: "monthly", currency: "INR" },
        { ...options, idempotencyKey: "journey-addon" },
      );
      const added = await confirmAccountApiCheckout(
        token,
        {
          razorpay_subscription_id: addon.subscription_id,
          razorpay_payment_id: "pay_JourneyAddon001",
          razorpay_signature: "mock-signature",
        },
        { ...options, idempotencyKey: "journey-addon-confirm" },
      );
      expect(addonConfirmationOf(added, addon.subscription_id).status).toBe("confirmed");
      const after = await fetchAccountApiEntitlements(token, { environment });
      expect(after.access).toBe("paid");
      expect(after.addons?.map((entry) => entry.key)).toEqual(["ai_plus"]);
    } else {
      await expect(
        startAccountApiCheckout(
          token,
          { plan: "desk", interval: "monthly", currency: "INR" },
          { ...options, idempotencyKey: "journey-closed" },
        ),
      ).rejects.toMatchObject({ status: 409 });
    }

    // 8. The download: open to a paying or trial account, locked to one with neither.
    const downloads = await fetchAccountApiDownloads(token, { environment });
    const mayDownload = mode.payments || mode.trial;
    expect(downloads.allowed).toBe(mayDownload);
    if (mayDownload) {
      const linkAnswer = await requestAccountApiDownloadLink(token, "mac_arm64", { environment });
      expect(linkAnswer.url).toMatch(/^https:\/\//u);
    } else {
      await expect(
        requestAccountApiDownloadLink(token, "mac_arm64", { environment }),
      ).rejects.toMatchObject({ status: 403 });
    }
  }, 60_000);
});

describe("a sign-up the service has to approve by hand", () => {
  let mock: Awaited<ReturnType<typeof startMock>>;

  beforeAll(async () => {
    mock = await startMock({
      MOCK_PAYMENTS: "on",
      MOCK_TRIAL: "on",
      MOCK_SIGNUP_APPROVAL: "manual",
    });
    mocks.api = mock.api;
  }, 30_000);

  afterAll(() => mock?.child.kill());

  it("waits for approval after confirming, with the plan kept for later", async () => {
    const form = new FormData();
    form.set("email", "waiting@example.test");
    form.set("password", "a-long-enough-password-1");
    form.set(LEGAL_CONSENT_FIELD_NAME, "on");
    form.set(CHALLENGE_FIELD_NAME, "turnstile-response");
    for (const [name, value] of Object.entries(BUY_LINK)) form.set(name, value);
    const signedUp = await signup(INITIAL_SIGNUP_STATE, form);
    expect(signedUp).toMatchObject({ status: "accepted", access: "pending" });
    const session = await (async () => {
      const outbox = (await (
        await fetch(`${mock.origin}/__mock/outbox?email=waiting@example.test`)
      ).json()) as { messages: Array<{ link: string }> };
      await fetch(`${mock.api}/auth/confirm-email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: new URL(outbox.messages[0]!.link).searchParams.get("token"),
        }),
      });
      return new AzureAuthClient(mock.api).signIn(
        "waiting@example.test",
        "a-long-enough-password-1",
      );
    })();
    await expect(
      fetchAccountApiEntitlements(session.session!.access_token, {
        environment: { QT_ACCOUNT_API_URL: mock.api },
      }),
    ).rejects.toMatchObject({ status: 403, code: "access_pending" });
  }, 30_000);

  it("refuses a sign-up whose plan the service does not know, before anything is made", async () => {
    const response = await fetch(`${mock.api}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "odd@example.test",
        password: "a-long-enough-password-1",
        consent: { terms_version: "2026-06-09", privacy_version: "2026-06-09" },
        plan_intent: { plan: "gold", addons: ["ai-plus"] },
      }),
    });
    expect(response.status).toBe(400);
  });
});
