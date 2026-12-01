/**
 * A customer's pages never speak the staff's language. What the service records for its
 * staff (an override, a published value, an entitlement event, a surface called account_api,
 * a model id, a role) reaches a customer as what they experienced, or not at all.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";

import { AccountActivity } from "@/components/account/account-activity";
import { AccountSessions } from "@/components/account/account-sessions";
import { AccountSubscription } from "@/components/account/account-subscription";
import {
  customerEventLabel,
  customerModelLabel,
  customerSourceLabel,
  isCustomerVisibleEvent,
} from "@/lib/account/customer-words";
import type { AccountApiEntitlements } from "@/lib/admin/account-api";
import type { AccountSubscriptionView } from "@/lib/dal/subscription";
import type { AccountActivityEventDto, AccountSessionDto } from "@/lib/dto/session";

/** The staff's words. Any of them on a customer page is a leak of how the service is run. */
const STAFF_WORDS =
  /override|not published|stored tier|not metered|metered\.|capabilit|entitlement|\brole\b|\bowner\b|admin(?!istrator prompt)|audit|staff|legacy|break.glass|correlation|account api|account_api|\bportal\b|heartbeat|\bmfa\b|claude|haiku|sonnet|opus|gpt-|Northgate pilot/iu;

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const NOW = Date.parse("2026-09-12T12:00:00Z");

function event(eventType: string, source: string, index: number): AccountActivityEventDto {
  return {
    id: `00000000-0000-4000-8000-00000000000${index}`,
    userId: USER_ID,
    sessionId: null,
    eventType,
    outcome: "success",
    source,
    occurredAt: "2026-09-05T10:00:00Z",
    createdAt: "2026-09-05T10:00:00Z",
  };
}

/** Everything the service may record against a customer, from every surface it names. */
const RECORDED = [
  "session.registered",
  "session.heartbeat",
  "login.success",
  "login.failure",
  "mfa.challenge",
  "password.changed",
  "session.ended",
  "session.revoked",
  "account.subscription_changed",
  "account.entitlement_changed",
  "account.usage_reset",
  "account.role_changed",
  "account.activated",
  "account.deactivated",
  "plan.settings_changed",
  "admin.override_set",
].map((type, index) =>
  event(type, ["portal", "account_api", "account-api", "desktop", "admin"][index % 5]!, index),
);

const entitlements: AccountApiEntitlements = {
  ok: true,
  correlation_id: "qt-entitlements",
  plan: "pro",
  entitlement_version: 7,
  chat_model: "claude-sonnet-4-5",
  research_model: "claude-opus-4-1",
  generated_at: "2026-09-12T11:59:00Z",
  ttl_seconds: 300,
  features: {
    ai_chat: {
      period: "month",
      source: "plan",
      limit: 300,
      used: 42,
      reserved: 1,
      remaining: 257,
      resets_at: "2026-10-01T00:00:00Z",
      period_key: "2026-09",
    },
    deep_research: {
      period: "month",
      source: "override",
      limit: 100,
      used: 3,
      reserved: 0,
      remaining: 97,
      resets_at: "2026-10-01T00:00:00Z",
      period_key: "2026-09",
      reason: "Northgate pilot, agreed 60 days",
    },
    pulse_universe: {
      period: "lifetime",
      source: "plan",
      limit: 250,
      used: 0,
      reserved: 0,
      remaining: 250,
    },
  },
} as AccountApiEntitlements;

const view = {
  account: {
    userId: USER_ID,
    email: "person@example.test",
    displayName: "Pat Person",
    initials: "PP",
    status: "active",
    subscriptionTier: "pro",
    memberSince: "2026-01-01T00:00:00Z",
    lastSignInAt: "2026-09-12T09:00:00Z",
    emailConfirmed: true,
    profileState: "ready",
    accessStatus: "approved",
  },
  entitlements,
  history: RECORDED.filter((item) => /^(account|plan|admin)\./u.test(item.eventType)),
  historyUnavailable: false,
} as unknown as AccountSubscriptionView;

const sessions: AccountSessionDto[] = ["portal", "desktop", "account_api"].map((source, index) => ({
  id: `4a9d2d8b-f3b4-430f-9554-5e6cfb9d9a8${index}`,
  userId: USER_ID,
  source,
  deviceName: null,
  status: "active",
  createdAt: "2026-09-10T08:00:00Z",
  lastSeenAt: "2026-09-12T08:00:00Z",
  expiresAt: "2026-10-12T08:00:00Z",
  revokedAt: null,
})) as unknown as AccountSessionDto[];

describe("a customer's pages, rendered with everything the service records", () => {
  it("Subscription: no override, published value, model id or staff reason", () => {
    const { container } = render(<AccountSubscription view={view} now={NOW} />);
    expect(container.textContent).not.toMatch(STAFF_WORDS);
    expect(container.textContent).toContain("Allowance changed by Quantify Terminal");
    expect(container.textContent).toContain("Not included");
  });

  it("Activity: what the customer did, where they did it, and no keep-alives", () => {
    const { container } = render(<AccountActivity events={RECORDED} />);
    expect(container.textContent).not.toMatch(STAFF_WORDS);
    expect(container.textContent).toContain("Web console");
    expect(container.textContent).toContain("Desktop app");
  });

  it("Sessions: the places a customer knows", () => {
    const { container } = render(<AccountSessions sessions={sessions} />);
    expect(container.textContent).not.toMatch(STAFF_WORDS);
  });
});

describe("the customer's words", () => {
  it.each(RECORDED.map((item) => item.eventType))("%s reads without a staff word", (type) => {
    expect(customerEventLabel(type)).not.toMatch(STAFF_WORDS);
  });

  it("puts a staff change as what the customer experienced, never the mechanism", () => {
    expect(customerEventLabel("account.entitlement_changed")).toBe(
      "Allowance changed by Quantify Terminal",
    );
    expect(customerEventLabel("admin.something_new")).toBe("Changed by Quantify Terminal");
    expect(isCustomerVisibleEvent("session.heartbeat")).toBe(false);
  });

  it.each(["portal", "account_api", "account-api", "admin", "desktop", null])(
    "names the surface %s as a place the customer knows",
    (source) => {
      expect(customerSourceLabel(source)).not.toMatch(STAFF_WORDS);
    },
  );

  it.each(["claude-haiku", "claude-sonnet-4-5", "claude-opus-4-1", "gpt-x"])(
    "names the model %s by its strength",
    (model) => {
      expect(customerModelLabel(model)).toMatch(/^(Fast|Standard|Strongest)$/u);
    },
  );
});

describe("the customer pages' source", () => {
  /** Every file that draws a page a plain customer can reach. */
  const roots = [
    "src/components/account",
    "src/app/account",
    "src/app/login",
    "src/app/signup",
    "src/app/forgot-password",
    "src/app/reset-password",
    "src/app/auth",
    "src/app/passkey",
    "src/components/auth",
  ];
  const files: string[] = [];
  const walk = (dir: string) => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx$/u.test(name)) files.push(full);
    }
  };
  for (const root of roots) walk(join(process.cwd(), root));

  it.each(files.map((file) => [file.replace(`${process.cwd()}/`, ""), file]))(
    "%s writes no staff wording",
    (_name, file) => {
      const source = readFileSync(file, "utf8");
      // Only what is written for the reader: string literals and JSX text, not code names.
      const said = [
        ...source.matchAll(/"([^"\n]*[A-Za-z ][^"\n]*)"|>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</gu),
      ].map((match) => match[1] ?? match[2] ?? "");
      const leaks = said.filter((text) =>
        /Not published|Not metered|Override changed|stored tier|Granted for your account|workspace Owner/iu.test(
          text,
        ),
      );
      expect(leaks).toEqual([]);
    },
  );
});
