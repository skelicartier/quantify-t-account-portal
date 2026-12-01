import "server-only";

import { cache } from "react";

import { accessRefusal } from "@/lib/account/access";
import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  fetchAccountApiBilling,
  fetchAccountApiInvoices,
  fetchAccountApiPublicPricing,
  type AccountApiBilling,
  type AccountApiInvoices,
  type AccountApiPublicPricing,
} from "@/lib/admin/account-api";
import { createServerAzureClient } from "@/lib/supabase/server";

/**
 * The signed-in account's own billing, and its invoices.
 *
 * Both degrade rather than throw. The subscription page is first of all the plan and its
 * allowances, read from `me/entitlements`; a billing read that fails (Razorpay slow, the
 * service not yet serving the route) is said on the page, beside a plan that still shows.
 *
 * No assurance gate, like the portfolio list: this is the customer's own record of what they
 * pay, and a payment itself is authorised in Razorpay's own checkout.
 */
export type BillingView =
  | { status: "ready"; data: AccountApiBilling }
  | { status: "unavailable" }
  // The service does not serve billing (a console deployed before it): the page is as it was.
  | { status: "off" };

export type InvoicesView =
  { status: "ready"; data: AccountApiInvoices } | { status: "unavailable" };

async function accessToken(): Promise<string | null> {
  const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
  return azure.getAccessToken() || null;
}

function degrade(error: unknown): { status: "unavailable" } {
  // A held account is told so by the page's own access check, which runs first.
  if (
    accessRefusal(error) ||
    error instanceof AccountApiRequestError ||
    error instanceof AccountApiUnavailableError
  ) {
    return { status: "unavailable" };
  }
  throw error;
}

export const getBilling = cache(async (): Promise<BillingView> => {
  const token = await accessToken();
  if (!token) return { status: "unavailable" };
  try {
    return { status: "ready", data: await fetchAccountApiBilling(token) };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.code === "not_found")
      return { status: "off" };
    return degrade(error);
  }
});

export const getInvoices = cache(async (): Promise<InvoicesView> => {
  const token = await accessToken();
  if (!token) return { status: "unavailable" };
  try {
    return { status: "ready", data: await fetchAccountApiInvoices(token) };
  } catch (error) {
    return degrade(error);
  }
});

export type PricingView =
  { status: "ready"; data: AccountApiPublicPricing } | { status: "unavailable" };

/**
 * The public price list, read with no token: it is what the website shows. A service that
 * does not serve it yet, or cannot be reached, leaves the page without prices, which it says.
 */
export const getPublicPricing = cache(async (): Promise<PricingView> => {
  try {
    return { status: "ready", data: await fetchAccountApiPublicPricing() };
  } catch (error) {
    if (error instanceof AccountApiRequestError || error instanceof AccountApiUnavailableError) {
      return { status: "unavailable" };
    }
    throw error;
  }
});
