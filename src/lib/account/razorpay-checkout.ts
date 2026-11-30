/**
 * Razorpay Checkout, in the browser, on the subscription page only.
 *
 * The script is Razorpay's and is loaded from Razorpay (the content security policy names its
 * hosts and no others). It is added to the page once, the first time the subscription page
 * wants it, and never on any other page. It carries no integrity hash: Razorpay updates
 * `v1/checkout.js` in place, so a pinned hash would break checkout the day they ship.
 *
 * What Checkout reports back is only ever passed to the server, which checks it and asks
 * Razorpay; nothing on this side treats it as a payment.
 */
import {
  CHECKOUT_THEME_COLOR,
  RAZORPAY_CHECKOUT_SCRIPT,
  type CheckoutOptions,
} from "@/lib/account/billing";

/** The response Checkout hands its success handler, unread here. */
export type RazorpayHandlerResponse = Record<string, unknown>;

type RazorpayInstance = {
  open: () => void;
  on?: (event: string, callback: (response: unknown) => void) => void;
};

export type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

/**
 * The path the browser loaded this document at, or null when it does not say. The policy that
 * lets Checkout run comes with the subscription page's own response only, and a document keeps
 * the policy it was loaded with: a page reached in place (a redirect after signing in) cannot
 * load the script until it is loaded again.
 */
export function documentLoadPath(): string | null {
  try {
    const [entry] = performance.getEntriesByType("navigation");
    return entry ? new URL(entry.name).pathname : null;
  } catch {
    return null;
  }
}

/** Load the address shown as a document of its own. */
export function reloadDocument(): void {
  window.location.reload();
}

let loading: Promise<RazorpayConstructor> | null = null;

/** For tests: forget a load in flight. */
export function resetRazorpayCheckoutLoader(): void {
  loading = null;
}

export function loadRazorpayCheckout(doc: Document = document): Promise<RazorpayConstructor> {
  const view = doc.defaultView ?? window;
  if (view.Razorpay) return Promise.resolve(view.Razorpay);
  if (loading) return loading;
  loading = new Promise<RazorpayConstructor>((resolve, reject) => {
    const existing = doc.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT}"]`,
    );
    const script = existing ?? doc.createElement("script");
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error("razorpay checkout could not be loaded"));
    };
    script.addEventListener("load", () => {
      if (view.Razorpay) resolve(view.Razorpay);
      else fail();
    });
    script.addEventListener("error", fail);
    if (!existing) {
      script.src = RAZORPAY_CHECKOUT_SCRIPT;
      script.async = true;
      doc.head.appendChild(script);
    }
  });
  return loading;
}

/** Checkout's options for one subscription. The account's own email is filled in. */
export function checkoutOptions(
  checkout: CheckoutOptions,
  callbacks: {
    onPaid: (response: RazorpayHandlerResponse) => void;
    onDismiss: () => void;
  },
): Record<string, unknown> {
  return {
    key: checkout.key,
    subscription_id: checkout.subscription_id,
    name: checkout.name,
    description: checkout.description,
    prefill: { email: checkout.prefill.email, name: checkout.prefill.name },
    readonly: { email: true },
    theme: { color: CHECKOUT_THEME_COLOR },
    modal: { ondismiss: callbacks.onDismiss, confirm_close: true, escape: true },
    handler: callbacks.onPaid,
  };
}
