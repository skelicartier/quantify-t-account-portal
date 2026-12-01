import { z } from "zod";

import {
  CHALLENGE_ERROR_MESSAGE,
  CHALLENGE_FIELD_NAME,
  MAX_CHALLENGE_TOKEN_LENGTH,
} from "@/lib/auth/challenge";
import { LEGAL_CONSENT_FIELD_NAME, isLegalConsentAccepted } from "@/lib/auth/consent";
import {
  CONSENT_REQUIRED_MESSAGE,
  emailFieldSchema,
  fullNameFieldSchema,
  signupPasswordFieldSchema,
} from "@/lib/auth/fields";
import { PASSWORD_MISMATCH_MESSAGE } from "@/lib/auth/password-policy";

const signupSchema = z
  .object({
    fullName: fullNameFieldSchema.optional().or(z.literal("")),
    email: emailFieldSchema,
    password: signupPasswordFieldSchema,
    // The form asks for the password once, with a way to show it, so a confirmation is no
    // longer sent. One that is sent (an older page still open in a tab) must still match.
    passwordConfirmation: z.string().optional(),
    legalConsent: z.custom<"on">(isLegalConsentAccepted, {
      message: CONSENT_REQUIRED_MESSAGE,
    }),
    challenge: z
      .string({ error: CHALLENGE_ERROR_MESSAGE })
      .trim()
      .max(MAX_CHALLENGE_TOKEN_LENGTH, CHALLENGE_ERROR_MESSAGE)
      .optional()
      .or(z.literal("")),
  })
  .superRefine(({ password, passwordConfirmation }, context) => {
    if (passwordConfirmation !== undefined && password !== passwordConfirmation) {
      context.addIssue({
        code: "custom",
        path: ["passwordConfirmation"],
        message: PASSWORD_MISMATCH_MESSAGE,
      });
    }
  });

export type SignupActionState = {
  status: "idle" | "error" | "accepted" | "exists";
  message: string | null;
  /** Set with `status: "exists"`: whether the existing account is verified and whether a fresh link went out. */
  account?: { confirmed: boolean; confirmationResent: boolean };
  /**
   * Set with `status: "accepted"` when the new account is an application still to be decided
   * (every new account is, while access is by application), so the page can say so.
   */
  access?: "pending" | "declined";
  fieldErrors: {
    fullName: string[];
    email: string[];
    password: string[];
    passwordConfirmation: string[];
    legalConsent: string[];
    challenge: string[];
  };
};

export type SignupAction = (
  previousState: SignupActionState,
  formData: FormData,
) => Promise<SignupActionState>;

export const INITIAL_SIGNUP_STATE: SignupActionState = {
  status: "idle",
  message: null,
  fieldErrors: {
    fullName: [],
    email: [],
    password: [],
    passwordConfirmation: [],
    legalConsent: [],
    challenge: [],
  },
};

export type ParsedSignupForm =
  | {
      success: true;
      data: {
        email: string;
        password: string;
        captchaToken: string;
        firstName: string;
        lastName: string;
      };
    }
  | { success: false; state: SignupActionState };

export function parseSignupFormData(formData: FormData): ParsedSignupForm {
  const result = signupSchema.safeParse({
    fullName: formData.get("fullName") ?? "",
    email: formData.get("email"),
    password: formData.get("password"),
    passwordConfirmation: formData.get("passwordConfirmation") ?? undefined,
    legalConsent: formData.get(LEGAL_CONSENT_FIELD_NAME),
    challenge: formData.get(CHALLENGE_FIELD_NAME),
  });

  if (!result.success) {
    const errors = z.flattenError(result.error).fieldErrors;
    return {
      success: false,
      state: {
        status: "error",
        message: "Check the highlighted fields and try again.",
        fieldErrors: {
          fullName: errors.fullName ?? [],
          email: errors.email ?? [],
          password: errors.password ?? [],
          passwordConfirmation: errors.passwordConfirmation ?? [],
          legalConsent: errors.legalConsent ?? [],
          challenge: errors.challenge ?? [],
        },
      },
    };
  }

  const [firstName = "", ...rest] = (result.data.fullName ?? "").split(/\s+/u).filter(Boolean);
  return {
    success: true,
    data: {
      email: result.data.email,
      password: result.data.password,
      captchaToken: result.data.challenge ?? "",
      firstName,
      lastName: rest.join(" "),
    },
  };
}
