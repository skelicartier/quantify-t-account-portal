import {
  confirmationMessage,
  emailFieldSchema,
  fieldMessage,
  fullNameFieldSchema,
  loginPasswordFieldSchema,
  passwordRequirement,
  resetPasswordFieldSchema,
  signupPasswordFieldSchema,
} from "@/lib/auth/fields";
import { parseLoginFormData } from "@/lib/auth/login";
import { parseResetPasswordFormData } from "@/lib/auth/recovery";
import { parseSignupFormData } from "@/lib/auth/signup";

/**
 * The forms check a field in the browser with the same schema the server action parses
 * with, so the sentence a person sees as they leave a field is the one the server would
 * give. These pin that the two agree.
 */
describe("the auth form fields", () => {
  it("says emptiness first, then what is wrong", () => {
    expect(fieldMessage(emailFieldSchema, "")).toBe("Enter your email address.");
    expect(fieldMessage(emailFieldSchema, "   ")).toBe("Enter your email address.");
    expect(fieldMessage(emailFieldSchema, "asha@fund")).toBe("Enter a valid email address.");
    expect(fieldMessage(emailFieldSchema, " Asha@Fund.Example ")).toBeNull();
    expect(fieldMessage(signupPasswordFieldSchema, "")).toBe("Create a password.");
    expect(fieldMessage(signupPasswordFieldSchema, "short")).toBe("Use at least 12 characters.");
    expect(fieldMessage(signupPasswordFieldSchema, "x".repeat(129))).toBe(
      "Password must be 128 characters or fewer.",
    );
    expect(fieldMessage(resetPasswordFieldSchema, "")).toBe("Enter a new password.");
    expect(fieldMessage(loginPasswordFieldSchema, "")).toBe("Enter your password.");
    expect(fieldMessage(fullNameFieldSchema, "")).toBeNull();
    expect(fieldMessage(fullNameFieldSchema, "R2-D2")).toBe("Use letters only in your name.");
    expect(confirmationMessage("a", "")).toBe("Confirm your new password.");
    expect(confirmationMessage("a", "b")).toBe("Passwords do not match.");
    expect(confirmationMessage("a", "a")).toBeNull();
  });

  it("gives the same sentence in the browser as the server action does", () => {
    const signup = new FormData();
    signup.set("fullName", "R2-D2");
    signup.set("email", "asha@fund");
    signup.set("password", "short");
    const parsedSignup = parseSignupFormData(signup);
    expect(parsedSignup.success).toBe(false);
    if (!parsedSignup.success) {
      expect(parsedSignup.state.fieldErrors.fullName[0]).toBe(
        fieldMessage(fullNameFieldSchema, "R2-D2"),
      );
      expect(parsedSignup.state.fieldErrors.email[0]).toBe(
        fieldMessage(emailFieldSchema, "asha@fund"),
      );
      expect(parsedSignup.state.fieldErrors.password[0]).toBe(
        fieldMessage(signupPasswordFieldSchema, "short"),
      );
    }

    const login = new FormData();
    login.set("email", "");
    login.set("password", "");
    const parsedLogin = parseLoginFormData(login);
    expect(parsedLogin.success).toBe(false);
    if (!parsedLogin.success) {
      expect(parsedLogin.state.fieldErrors.email[0]).toBe("Enter your email address.");
      expect(parsedLogin.state.fieldErrors.password[0]).toBe("Enter your password.");
    }

    const reset = new FormData();
    reset.set("password", "short");
    reset.set("passwordConfirmation", "other");
    const parsedReset = parseResetPasswordFormData(reset);
    expect(parsedReset.success).toBe(false);
    if (!parsedReset.success) {
      expect(parsedReset.state.fieldErrors.password[0]).toBe("Use at least 12 characters.");
      expect(parsedReset.state.fieldErrors.passwordConfirmation[0]).toBe(
        confirmationMessage("short", "other"),
      );
    }
  });

  it("counts a new password up to the minimum the way the schema counts it", () => {
    expect(passwordRequirement("")).toMatchObject({ met: false, text: "At least 12 characters" });
    expect(passwordRequirement("abcde")).toMatchObject({ met: false, text: "5 of 12 characters" });
    expect(passwordRequirement("a".repeat(12))).toMatchObject({ met: true, progress: 1 });
    expect(passwordRequirement("a".repeat(129))).toMatchObject({ met: false, tooLong: true });
    // The hint and the schema agree on the boundary, whatever the characters.
    const emoji = "\u{1F512}".repeat(6);
    expect(passwordRequirement(emoji).met).toBe(
      fieldMessage(signupPasswordFieldSchema, emoji) === null,
    );
  });
});
