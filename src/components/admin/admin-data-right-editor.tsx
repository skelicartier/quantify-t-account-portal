"use client";

import { useState } from "react";

import { useKeptFormAction } from "@/lib/forms/kept-form";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import type { AccountApiAdminDataRights } from "@/lib/admin/account-api";
import {
  DATA_RIGHTS_USES,
  type DataRightsScope,
  type DataRightsUse,
} from "@/lib/admin/data-rights-vocabulary";
import {
  describeCell,
  INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE,
  proposedWarning,
  dataUseLabel,
  type AdminDataRightEditState,
  type DataRightChoice,
} from "@/lib/admin/data-rights";

export type DataRightEditAction = (
  state: AdminDataRightEditState,
  formData: FormData,
) => Promise<AdminDataRightEditState>;

/**
 * One use of one source at a time: the source and the use chosen, what it is now, and what to
 * set it to (allow, deny, or the source's own terms again) and for whom. A change that goes
 * beyond the source's terms shows the service's warning and cannot be sent until the Owner
 * confirms it; every change names whom it reaches. The revision the form was drawn from goes
 * with it, so a change somebody made meanwhile is refused rather than overwritten.
 */
export function AdminDataRightEditor({
  document,
  action,
}: {
  document: AccountApiAdminDataRights;
  action: DataRightEditAction;
}) {
  const [sourceId, setSourceId] = useState<string>(
    document.sources.find((source) => source.id === "yfinance")?.id ??
      document.sources[0]?.id ??
      "",
  );
  const [use, setUse] = useState<DataRightsUse>("export");
  const [choice, setChoice] = useState<DataRightChoice>("allow");
  const [scope, setScope] = useState<DataRightsScope>("owner_only");
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE,
  );

  const source = document.sources.find((entry) => entry.id === sourceId);
  if (!source) return null;
  const cell = source.policy[use];
  const now = describeCell(cell);
  const override = choice === "terms" ? null : choice;
  const warning = proposedWarning(source, use, override, override ? scope : null);
  const terms = source.defaults[use] ? "allow" : "refuse";
  const pointless =
    (choice === "allow" && source.defaults[use]) || (choice === "deny" && !source.defaults[use]);
  const invalid = (field: string) => state.status === "error" && state.field === field;

  return (
    <form className="role-form" action={formAction} onSubmit={onSubmit}>
      {/* The revision this form was drawn from, for this source and use. */}
      <input type="hidden" name="expectedRevision" value={cell.revision} />
      <div className="form-grid">
        <Field id="data-right-source" label="Source" note={source.terms}>
          <Select
            id="data-right-source"
            name="source"
            value={sourceId}
            disabled={pending}
            invalid={invalid("source")}
            onChange={(event) => setSourceId(event.target.value)}
          >
            {document.sources.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.provider}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="data-right-use"
          label="Use"
          note={`Now: ${now.primary.toLowerCase()} (${now.secondary.toLowerCase()}). Its terms ${terms} it.`}
        >
          <Select
            id="data-right-use"
            name="use"
            value={use}
            disabled={pending}
            invalid={invalid("use")}
            onChange={(event) => setUse(event.target.value as DataRightsUse)}
          >
            {DATA_RIGHTS_USES.map((entry) => (
              <option key={entry} value={entry}>
                {dataUseLabel(entry)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="data-right-choice" label="Set to">
          <Select
            id="data-right-choice"
            name="choice"
            value={choice}
            disabled={pending}
            invalid={invalid("choice") || invalid("override")}
            onChange={(event) => setChoice(event.target.value as DataRightChoice)}
          >
            <option value="allow">Allow</option>
            <option value="deny">Deny</option>
            <option value="terms">The source&rsquo;s own terms</option>
          </Select>
        </Field>
        <Field id="data-right-scope" label="For">
          <Select
            id="data-right-scope"
            name="scope"
            value={override ? scope : ""}
            disabled={pending || !override}
            invalid={invalid("scope")}
            onChange={(event) => setScope(event.target.value as DataRightsScope)}
          >
            {!override && <option value="">Everyone, on the terms</option>}
            <option value="owner_only">My account only (internal use)</option>
            <option value="everyone">Every account</option>
          </Select>
        </Field>
      </div>

      {pointless && (
        <Callout tone="neutral" role="status" compact>
          {`${source.provider}'s own terms already ${terms} ${dataUseLabel(use).toLowerCase()}. Choose the other answer, or its terms.`}
        </Callout>
      )}
      {warning && (
        <Callout tone="danger" role="alert" title="Beyond the source's terms">
          {warning}
        </Callout>
      )}

      <Field
        id="data-right-reason"
        label="Reason"
        hint="Optional, up to 200 characters. Recorded in the trail with the change."
      >
        <Input
          id="data-right-reason"
          name="reason"
          autoComplete="off"
          maxLength={200}
          disabled={pending}
          invalid={invalid("reason")}
          aria-describedby="data-right-reason-hint"
        />
      </Field>
      {warning && (
        <Checkbox
          id="data-right-acknowledged"
          name="acknowledged"
          label={`I understand this goes beyond ${source.provider}'s terms`}
          description="The company, not the source, answers for this use."
          tone="danger"
          required
          disabled={pending}
        />
      )}
      <Checkbox
        id="data-right-confirm"
        name="confirm"
        label={
          !override
            ? "Set it back to the source's terms for every account it was changed for"
            : scope === "owner_only"
              ? "Apply to my account only"
              : "Apply to every account"
        }
        description="Their desktops pick it up at their next refresh, with no restart."
        tone={warning ? "danger" : "default"}
        required
        disabled={pending}
      />
      {state.message && (
        <Callout
          tone={state.status === "success" ? "success" : "danger"}
          role={state.status === "success" ? "status" : "alert"}
          compact
        >
          {state.message}
        </Callout>
      )}
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending || pointless}>
          {pending ? "Saving…" : "Save change"}
        </Button>
      </div>
    </form>
  );
}
