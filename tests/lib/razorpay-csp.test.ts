import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";

import nextConfig from "../../next.config";
import { RAZORPAY_CHECKOUT_SCRIPT } from "@/lib/account/billing";
import { loadRazorpayCheckout, resetRazorpayCheckoutLoader } from "@/lib/account/razorpay-checkout";

const SRC = join(__dirname, "..", "..", "src");

function sources(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? sources(path) : /\.(ts|tsx)$/u.test(name) ? [path] : [];
  });
}

function filesMentioning(text: string): string[] {
  return sources(SRC)
    .filter((path) => readFileSync(path, "utf8").includes(text))
    .map((path) => relative(SRC, path))
    .sort();
}

const SUBSCRIPTION_PAGE = "/account/subscription";

/**
 * The policy a page is served with, worked out as Next does: every rule whose source matches
 * the path applies, in order, and a later rule's header replaces an earlier one's of the same
 * name (next/dist/server/lib/router-utils/resolve-routes.js; "Header Overriding Behavior" in
 * the headers guide).
 */
async function served(pathname: string): Promise<string> {
  const rules = (await nextConfig.headers?.()) ?? [];
  let csp = "";
  for (const rule of rules) {
    if (!getPathMatch(rule.source)(pathname)) continue;
    for (const { key, value } of rule.headers) {
      if (key === "Content-Security-Policy") csp = value;
    }
  }
  return csp;
}

async function policy(pathname = SUBSCRIPTION_PAGE): Promise<Map<string, string[]>> {
  const csp = await served(pathname);
  return new Map(
    csp
      .split(";")
      .map((directive) => directive.trim().split(/\s+/u))
      .map(([name, ...values]) => [name!, values]),
  );
}

describe("Razorpay in the content security policy", () => {
  it("is sent with the subscription and welcome pages alone, so no other page can reach Razorpay's hosts", async () => {
    // An injected script on a staff page must not gain an address to send data to.
    for (const pathname of [
      "/",
      "/login",
      "/account",
      "/account/profile",
      "/account/data",
      "/account/subscription/other",
      "/account/welcome/other",
      "/account/download",
      "/admin",
      "/admin/users",
      "/admin/users/5b2c1e2a-0000-4000-8000-000000000001",
      "/connect/desktop",
    ]) {
      const csp = await served(pathname);
      expect(csp, pathname).toContain("default-src 'self'");
      expect(csp, pathname).not.toContain("razorpay");
    }
    expect(await served(SUBSCRIPTION_PAGE)).toContain("https://checkout.razorpay.com");
    // The first run after sign-up takes the first payment, so it carries the same policy.
    expect(await served("/account/welcome")).toBe(await served(SUBSCRIPTION_PAGE));
    // Apart from what Razorpay needs, the subscription page's policy is every other page's.
    const without = (await served(SUBSCRIPTION_PAGE))
      .split("; ")
      .map((directive) =>
        directive
          .split(" ")
          .filter((value) => !value.includes("razorpay"))
          .join(" "),
      )
      .join("; ");
    expect(without).toBe(await served("/account/profile"));
  });

  it("names exactly Razorpay's checkout hosts, each where Checkout needs it, and no wildcard", async () => {
    const directives = await policy();
    const razorpay = (name: string) =>
      (directives.get(name) ?? []).filter((value) => value.includes("razorpay"));

    expect(razorpay("script-src")).toEqual(["https://checkout.razorpay.com"]);
    expect(razorpay("frame-src")).toEqual([
      "https://api.razorpay.com",
      "https://checkout.razorpay.com",
    ]);
    expect(razorpay("connect-src")).toEqual([
      "https://api.razorpay.com",
      "https://lumberjack.razorpay.com",
    ]);
    expect(razorpay("img-src")).toEqual(["https://cdn.razorpay.com"]);
    for (const name of [
      "default-src",
      "style-src",
      "font-src",
      "form-action",
      "object-src",
      "base-uri",
      "frame-ancestors",
    ]) {
      expect(razorpay(name)).toEqual([]);
    }
    for (const values of directives.values()) {
      expect(values.some((value) => value.includes("*"))).toBe(false);
    }
  });

  it("is a script the subscription and welcome pages alone load", () => {
    expect(RAZORPAY_CHECKOUT_SCRIPT).toBe("https://checkout.razorpay.com/v1/checkout.js");
    // The address is written once, the loader is used by the plan picker, the shared payment
    // runner and the welcome flow, the picker by the billing section alone, and that by the
    // subscription page alone; the welcome flow by the welcome page alone.
    expect(filesMentioning("checkout.razorpay.com/v1/checkout.js")).toEqual([
      "lib/account/billing.ts",
    ]);
    expect(filesMentioning("loadRazorpayCheckout")).toEqual([
      "components/account/billing-plans.tsx",
      "components/account/welcome-flow.tsx",
      "lib/account/checkout-runner.ts",
      "lib/account/razorpay-checkout.ts",
    ]);
    expect(filesMentioning('from "@/components/account/welcome-flow"')).toEqual([
      "app/account/welcome/page.tsx",
    ]);
    expect(filesMentioning('from "@/lib/account/checkout-runner"')).toEqual([
      "components/account/billing-addons.tsx",
      "components/account/welcome-flow.tsx",
    ]);
    expect(filesMentioning('from "@/components/account/billing-addons"')).toEqual([
      "components/account/account-billing.tsx",
    ]);
    expect(filesMentioning('from "@/components/account/billing-plans"')).toEqual([
      "components/account/account-billing.tsx",
    ]);
    expect(filesMentioning('from "@/components/account/account-billing"')).toEqual([
      "app/account/subscription/page.tsx",
    ]);
  });

  it("adds the script once, when asked, and not when the module is merely imported", async () => {
    resetRazorpayCheckoutLoader();
    delete window.Razorpay;
    expect(document.querySelectorAll(`script[src="${RAZORPAY_CHECKOUT_SCRIPT}"]`)).toHaveLength(0);

    const first = loadRazorpayCheckout();
    const second = loadRazorpayCheckout();
    const scripts = document.querySelectorAll<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT}"]`,
    );
    expect(scripts).toHaveLength(1);
    expect(first).toBe(second);
    const constructor = function Razorpay() {} as unknown as NonNullable<Window["Razorpay"]>;
    window.Razorpay = constructor;
    scripts[0]!.dispatchEvent(new Event("load"));
    await expect(first).resolves.toBe(constructor);
    delete window.Razorpay;
    resetRazorpayCheckoutLoader();
    scripts[0]!.remove();
  });

  it("lets a failed load be tried again", async () => {
    resetRazorpayCheckoutLoader();
    const failed = loadRazorpayCheckout();
    document
      .querySelector<HTMLScriptElement>(`script[src="${RAZORPAY_CHECKOUT_SCRIPT}"]`)!
      .dispatchEvent(new Event("error"));
    await expect(failed).rejects.toThrow();
    expect(document.querySelectorAll(`script[src="${RAZORPAY_CHECKOUT_SCRIPT}"]`)).toHaveLength(0);
    resetRazorpayCheckoutLoader();
  });
});
