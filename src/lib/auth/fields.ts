import { z } from "zod";

import {
  PASSWORD_MAXIMUM_LENGTH,
  PASSWORD_MINIMUM_LENGTH,
  PASSWORD_MISMATCH_MESSAGE,
  newPasswordSchema,
} from "@/lib/auth/password-policy";

/**
 * The fields of the sign-in, sign-up and recovery forms, one schema each.
 *
 * The server actions parse with these, and the forms check a field with the same schema as
 * the person leaves it, so the sentence under a field is the one the server would have
 * given. The server stays the authority: the browser's check only saves a round trip.
 */

export const EMAIL_REQUIRED_MESSAGE = "Enter your email address.";
export const EMAIL_INVALID_MESSAGE = "Enter a valid email address.";
export const NAME_PATTERN_MESSAGE = "Use letters only in your name.";
export const SIGNUP_PASSWORD_REQUIRED_MESSAGE = "Create a password.";
export const LOGIN_PASSWORD_REQUIRED_MESSAGE = "Enter your password.";
export const CONSENT_REQUIRED_MESSAGE =
  "Accept the Terms of Service and Privacy Policy to continue.";

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\s'’.-]*$/u;

export const emailFieldSchema = z
  .string({ error: EMAIL_REQUIRED_MESSAGE })
  .trim()
  .toLowerCase()
  .min(1, EMAIL_REQUIRED_MESSAGE)
  .max(254, "Email address is too long.")
  .email(EMAIL_INVALID_MESSAGE);

export const fullNameFieldSchema = z
  .string()
  .trim()
  .max(160, "Name is too long.")
  .refine((value) => value === "" || NAME_PATTERN.test(value), { message: NAME_PATTERN_MESSAGE });

/** A new password: the shared policy, with emptiness said first. */
function newPasswordFieldSchema(requiredMessage: string) {
  return z
    .string({ error: requiredMessage })
    .min(1, requiredMessage)
    .pipe(newPasswordSchema(requiredMessage));
}

export const signupPasswordFieldSchema = newPasswordFieldSchema(SIGNUP_PASSWORD_REQUIRED_MESSAGE);

export const loginPasswordFieldSchema = z
  .string({ error: LOGIN_PASSWORD_REQUIRED_MESSAGE })
  .min(1, LOGIN_PASSWORD_REQUIRED_MESSAGE)
  .max(1_024, "Password is too long.");

export const resetPasswordFieldSchema = newPasswordFieldSchema("Enter a new password.");

/** The first sentence a schema has about a value, or null when the value is fine. */
export function fieldMessage(schema: z.ZodType, value: unknown): string | null {
  const result = schema.safeParse(value);
  if (result.success) return null;
  // Each schema checks emptiness first, so the first issue is the one to say.
  return result.error.issues[0]?.message ?? null;
}

export function confirmationMessage(password: string, confirmation: string): string | null {
  if (confirmation === "") return "Confirm your new password.";
  return password === confirmation ? null : PASSWORD_MISMATCH_MESSAGE;
}

/** What the live hint under a new password says, and whether the length is met. */
export function passwordRequirement(password: string): {
  met: boolean;
  tooLong: boolean;
  progress: number;
  text: string;
} {
  // Characters as the schema and the Account API count them (code points, not UTF-16
  // units), so the hint never says "met" for a password the check would refuse.
  const length = [...password].length;
  if (length > PASSWORD_MAXIMUM_LENGTH) {
    return {
      met: false,
      tooLong: true,
      progress: 1,
      text: `${PASSWORD_MAXIMUM_LENGTH} characters at most`,
    };
  }
  if (length >= PASSWORD_MINIMUM_LENGTH) {
    return {
      met: true,
      tooLong: false,
      progress: 1,
      text: `${PASSWORD_MINIMUM_LENGTH}+ characters`,
    };
  }
  return {
    met: false,
    tooLong: false,
    progress: length / PASSWORD_MINIMUM_LENGTH,
    text:
      length === 0
        ? `At least ${PASSWORD_MINIMUM_LENGTH} characters`
        : `${length} of ${PASSWORD_MINIMUM_LENGTH} characters`,
  };
}
