"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  createAccountApiAdminCoupon,
  fetchAccountApiMe,
  updateAccountApiAdminCoupon,
} from "@/lib/admin/account-api";
import {
  canWriteCoupons,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
} from "@/lib/admin/access";
import {
  COUPON_FIELD_LABELS,
  couponFieldErrorsFrom,
  isCouponLockedTerm,
  readCouponActiveForm,
  readCouponCreateForm,
  readCouponTarget,
  readCouponUpdateForm,
  type AdminCouponActionState,
  type CouponField,
  type CouponFieldErrors,
} from "@/lib/admin/coupons";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

/**
 * Creating a discount code, changing one, and turning one off or on again.
 *
 * Each action checks, in this order and before anything is sent: that the request came from
 * this console, that the form says something the service would take, who is asking, that they
 * hold `coupons:write` (an Owner), and that their passkey proof is fresh. The page's own gate
 * is not the action's gate: an action is a POST endpoint of its own. The code a form names is
 * a code, held to the service's shape; nothing in a form names an account.
 *
 * Every message is the console's own. The service's refusal is read for its code and the
 * names of the fields it refused, never for its words.
 */

const LIST_PATH = "/admin/coupons";

function failure(
  message: string,
  fieldErrors: CouponFieldErrors = {},
  code = "",
): AdminCouponActionState {
  return { status: "error", message, fieldErrors, code, operatorCheck: "" };
}

type Gate = { ok: true; accessToken: string } | { ok: false; state: AdminCouponActionState };

async function authorize(code = ""): Promise<Gate> {
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken) {
    return { ok: false, state: failure("Sign in again to change discount codes.", {}, code) };
  }
  const me = await fetchAccountApiMe(accessToken);
  if (!hasAdminPortalAccess(me) || !canWriteCoupons(me)) {
    return {
      ok: false,
      state: failure("Only an Owner can create or change discount codes.", {}, code),
    };
  }
  if (!hasFreshPrivilegedAssurance(await getCurrentAssurance())) {
    return {
      ok: false,
      state: failure("Confirm with your passkey before changing a discount code.", {}, code),
    };
  }
  return { ok: true, accessToken };
}

function fieldList(errors: CouponFieldErrors): string {
  return (Object.keys(errors) as CouponField[])
    .map((field) => COUPON_FIELD_LABELS[field].toLowerCase())
    .join(", ");
}

/** The service's refusal, in the console's words. */
function refusal(error: unknown, code: string): AdminCouponActionState {
  if (error instanceof AccountApiRequestError) {
    if (error.status === 401) {
      return failure("Your session has ended. Sign in again, then retry.", {}, code);
    }
    if (error.code === "second_factor_required") {
      return failure(
        "Confirm with your passkey, then make the change again. Nothing was changed.",
        {},
        code,
      );
    }
    if (error.status === 403) {
      return failure("Only an Owner can create or change discount codes.", {}, code);
    }
    if (error.code === "billing_conflict" && error.details.reason === "code_taken") {
      return failure(
        `There is already a code called ${code}. Choose another code.`,
        { code: "That code is taken." },
        code,
      );
    }
    if (error.code === "revision_conflict") {
      return failure(
        "Someone changed this code since the page loaded. Reload to see it as it is now, then make your change again.",
        {},
        code,
      );
    }
    if (error.code === "not_found" || error.status === 404) {
      return failure(`There is no code called ${code}. Reload the list of codes.`, {}, code);
    }
    if (error.status === 400) {
      const fieldErrors = couponFieldErrorsFrom(error.details);
      const named = fieldList(fieldErrors);
      return failure(
        named
          ? `Nothing was saved. Check ${named}.`
          : "Nothing was saved. Check the form and try again.",
        fieldErrors,
        code,
      );
    }
    if (error.status === 409) {
      return failure(
        "This code could not be changed as it stands. Reload and try again.",
        {},
        code,
      );
    }
    if (error.status === 429) {
      return failure("Too many changes in a short time. Wait a moment, then try again.", {}, code);
    }
  }
  if (error instanceof AccountApiUnavailableError) {
    return failure(
      "Discount codes could not be reached just now. Nothing was changed; try again.",
      {},
      code,
    );
  }
  return failure("The change could not be made. Reload the page and try again.", {}, code);
}

export async function createAdminCoupon(
  _previous: AdminCouponActionState,
  formData: FormData,
): Promise<AdminCouponActionState> {
  let code = "";
  try {
    await requireSameOriginServerAction();
    const reading = readCouponCreateForm(formData);
    if (!reading.ok) return failure(reading.message, reading.fieldErrors);
    code = reading.body.code;

    const gate = await authorize(code);
    if (!gate.ok) return gate.state;

    const { coupon } = await createAccountApiAdminCoupon(gate.accessToken, reading.body, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    revalidatePath(LIST_PATH);
    return {
      status: "success",
      message: coupon.active
        ? `${coupon.code} is created and on. Check its offer in the Razorpay Dashboard now.`
        : `${coupon.code} is created and turned off. Check its offer in the Razorpay Dashboard before turning it on.`,
      fieldErrors: {},
      code: coupon.code,
      operatorCheck: coupon.operator_check,
    };
  } catch (error) {
    return refusal(error, code);
  }
}

export async function updateAdminCoupon(
  _previous: AdminCouponActionState,
  formData: FormData,
): Promise<AdminCouponActionState> {
  let code = "";
  try {
    await requireSameOriginServerAction();
    code = readCouponTarget(formData) ?? "";
    if (!code) return failure("Reload the page and try again.");
    const reading = readCouponUpdateForm(formData);
    if (!reading.ok) return failure(reading.message, reading.fieldErrors, code);

    const gate = await authorize(code);
    if (!gate.ok) return gate.state;

    const { coupon } = await updateAccountApiAdminCoupon(gate.accessToken, code, reading.body, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${coupon.code}`);
    // What the offer must match moved, so the check in Razorpay's Dashboard is owed again.
    const offerMoved = Object.keys(reading.body).some(
      (field) => isCouponLockedTerm(field) || field === "plans" || field === "intervals",
    );
    return {
      status: "success",
      message: offerMoved
        ? `${coupon.code} is saved. Its offer must match the new terms: check it in the Razorpay Dashboard.`
        : `${coupon.code} is saved.`,
      fieldErrors: {},
      code: coupon.code,
      operatorCheck: offerMoved ? coupon.operator_check : "",
    };
  } catch (error) {
    return refusal(error, code);
  }
}

export async function setAdminCouponActive(
  _previous: AdminCouponActionState,
  formData: FormData,
): Promise<AdminCouponActionState> {
  let code = "";
  try {
    await requireSameOriginServerAction();
    const reading = readCouponActiveForm(formData);
    if (!reading.ok) return failure(reading.message, {}, readCouponTarget(formData) ?? "");
    code = reading.code;

    const gate = await authorize(code);
    if (!gate.ok) return gate.state;

    const { coupon } = await updateAccountApiAdminCoupon(gate.accessToken, code, reading.body, {
      idempotencyKey: `portal-${randomUUID()}`,
    });
    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${coupon.code}`);
    return {
      status: "success",
      message: coupon.active
        ? `${coupon.code} is on again. Customers can use it within its dates and limits.`
        : `${coupon.code} is turned off. Customers can no longer use it at checkout.`,
      fieldErrors: {},
      code: coupon.code,
      operatorCheck: "",
    };
  } catch (error) {
    return refusal(error, code);
  }
}
