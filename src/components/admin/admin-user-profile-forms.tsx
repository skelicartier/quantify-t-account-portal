"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Checkbox, Field, Input } from "@/components/ui/field";
import type { AccountApiAdminUserProfile } from "@/lib/admin/account-api";
import {
  ADMIN_PROFILE_FORM_FIELDS,
  INITIAL_ADMIN_USER_EMAIL_STATE,
  INITIAL_ADMIN_USER_PROFILE_STATE,
  type AdminUserEmailState,
  type AdminUserProfileState,
} from "@/lib/admin/user-profile";

export type ProfileAction = (
  state: AdminUserProfileState,
  formData: FormData,
) => Promise<AdminUserProfileState>;

export type EmailAction = (
  state: AdminUserEmailState,
  formData: FormData,
) => Promise<AdminUserEmailState>;

function StateCallout({ state }: { state: { status: string; message: string } }) {
  if (!state.message) return null;
  return (
    <Callout
      tone={state.status === "success" ? "success" : "danger"}
      role={state.status === "success" ? "status" : "alert"}
      compact
    >
      {state.message}
    </Callout>
  );
}

function ProfileForm({
  userId,
  profile,
  action,
}: {
  userId: string;
  profile: AccountApiAdminUserProfile["profile"];
  action: ProfileAction;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL_ADMIN_USER_PROFILE_STATE);
  return (
    <form className="role-form" action={formAction}>
      <input type="hidden" name="userId" value={userId} />
      {/* The version this form was drawn from: a change the account made to itself since is
          refused by the service rather than overwritten. */}
      <input type="hidden" name="expectedProfileVersion" value={profile.profile_version} />
      {ADMIN_PROFILE_FORM_FIELDS.map(({ field, label, max, autoComplete }) => (
        <Field key={field} id={`profile-${field}-${userId}`} label={label}>
          <Input
            id={`profile-${field}-${userId}`}
            name={field}
            defaultValue={profile[field]}
            maxLength={max}
            autoComplete={autoComplete}
            disabled={pending}
          />
        </Field>
      ))}
      <Field
        id={`profile-reason-${userId}`}
        label="Reason"
        hint="Optional. Recorded in the audit trail with what changed."
      >
        <Input
          id={`profile-reason-${userId}`}
          name="reason"
          maxLength={200}
          autoComplete="off"
          disabled={pending}
          aria-describedby={`profile-reason-${userId}-hint`}
        />
      </Field>
      <StateCallout state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Saving profile…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}

function EmailForm({
  userId,
  currentEmail,
  confirmed,
  action,
}: {
  userId: string;
  currentEmail: string;
  confirmed: boolean;
  action: EmailAction;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL_ADMIN_USER_EMAIL_STATE);
  return (
    <form className="role-form" action={formAction}>
      <input type="hidden" name="userId" value={userId} />
      <p className="field__hint">
        {`Signs in as ${currentEmail || "no address"}${confirmed ? "" : " (not yet confirmed)"}. A new address takes effect only when its holder opens the link sent to it; the current address is told.`}
      </p>
      <Field id={`email-new-${userId}`} label="New email address">
        <Input
          id={`email-new-${userId}`}
          name="email"
          type="email"
          inputMode="email"
          maxLength={254}
          autoComplete="off"
          required
          disabled={pending}
        />
      </Field>
      <Field
        id={`email-reason-${userId}`}
        label="Reason"
        hint="Optional. Recorded in the audit trail."
      >
        <Input
          id={`email-reason-${userId}`}
          name="reason"
          maxLength={200}
          autoComplete="off"
          disabled={pending}
          aria-describedby={`email-reason-${userId}-hint`}
        />
      </Field>
      <Checkbox
        id={`email-confirm-${userId}`}
        name="confirm"
        label="Send the confirmation link to the new address"
        description="Once it is used the account signs in only with the new address."
        tone="danger"
        required
        disabled={pending}
      />
      <StateCallout state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Sending link…" : "Save email"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The account's names and contact details, and its address, each in a panel of its own with
 * its own Save. Absent controls say why, so an Admin looking at the Owner or another member
 * of staff is not left guessing.
 */
export function AdminUserProfileForms({
  userId,
  profile,
  canEditProfile,
  canChangeEmail,
  profileAction,
  emailAction,
}: {
  userId: string;
  profile: AccountApiAdminUserProfile["profile"] | null | undefined;
  canEditProfile: boolean;
  canChangeEmail: boolean;
  profileAction?: ProfileAction | undefined;
  emailAction?: EmailAction | undefined;
}) {
  if (profile === undefined) return null;
  return (
    <div className="card-grid card-grid--2">
      <Card
        eyebrow="Edit"
        title="Profile"
        titleId="admin-user-profile-heading"
        important={canEditProfile}
        description="Names and contact details, as the account sees them on its own profile page."
      >
        {profile === null ? (
          <p className="field__hint">
            The profile could not be read just now. Reload to try again.
          </p>
        ) : canEditProfile && profileAction ? (
          <ProfileForm
            // Drawn again from the service after every save, at the version it now holds.
            key={profile.profile_version}
            userId={userId}
            profile={profile}
            action={profileAction}
          />
        ) : (
          <p className="field__hint">
            Editing this profile needs the Activate or deactivate people permission, and an account
            ranked below your own unless you are the Owner.
          </p>
        )}
      </Card>
      <Card
        eyebrow="Edit"
        title="Email address"
        titleId="admin-user-email-heading"
        important={canChangeEmail}
        description="The address the account signs in with and receives mail at."
      >
        {profile === null ? (
          <p className="field__hint">The address could not be read just now.</p>
        ) : canChangeEmail && emailAction ? (
          <EmailForm
            userId={userId}
            currentEmail={profile.email}
            confirmed={profile.email_confirmed}
            action={emailAction}
          />
        ) : (
          <p className="field__hint">
            Only the Owner changes another staff member&rsquo;s address, and your own is changed
            from your account page.
          </p>
        )}
      </Card>
    </div>
  );
}
