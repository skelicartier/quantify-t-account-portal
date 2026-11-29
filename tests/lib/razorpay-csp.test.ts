import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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

async function policy(): Promise<Map<string, string[]>> {
  const rules = await nextConfig.headers?.();
  const csp = rules
    ?.find(({ source }) => source === "/:path*")
    ?.headers.find(({ key }) => key === "Content-Security-Policy")?.value;
  return new Map(
    String(csp)
      .split(";")
      .map((directive) => directive.trim().split(/\s+/u))
      .map(([name, ...values]) => [name!, values]),
  );
}

describe("Razorpay in the content security policy", () => {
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

  it("is a script the subscription page alone loads", () => {
    expect(RAZORPAY_CHECKOUT_SCRIPT).toBe("https://checkout.razorpay.com/v1/checkout.js");
    // The address is written once, the loader is used by the plan picker alone, the picker by
    // the billing section alone, and that by the subscription page alone.
    expect(filesMentioning("checkout.razorpay.com/v1/checkout.js")).toEqual([
      "lib/account/billing.ts",
    ]);
    expect(filesMentioning("loadRazorpayCheckout")).toEqual([
      "components/account/billing-plans.tsx",
      "lib/account/razorpay-checkout.ts",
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
