"use client";

import { useActionState, useState } from "react";

import { useKeptForm } from "@/components/admin/use-kept-form";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field, Input, Select } from "@/components/ui/field";
import {
  INITIAL_ADMIN_SUPPORT_STATE,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  supportPriorityLabel,
  supportStatusLabel,
  type AdminSupportActionState,
} from "@/lib/admin/support-input";

type SupportAction = (
  state: AdminSupportActionState,
  formData: FormData,
) => Promise<AdminSupportActionState>;

type AdminSupportManageFormProps = {
  conversationId: string;
  assigneeId: string;
  status: string;
  priority: string;
  action: SupportAction;
};

/**
 * Assign, prioritise, close — one form, because on a desk they are one job.
 *
 * Assignee, status and priority each submit only when they differ from what is stored,
 * so a save meant to reassign does not also re-close a thread somebody reopened a second
 * ago. An emptied assignee is a change like any other: it hands the conversation back to
 * the unassigned queue.
 */
export function AdminSupportManageForm({
  conversationId,
  assigneeId,
  status,
  priority,
  action,
}: AdminSupportManageFormProps) {
  const [state, submit, pending] = useActionState(action, INITIAL_ADMIN_SUPPORT_STATE);
  const [assignee, setAssignee] = useState(assigneeId);
  const [nextStatus, setNextStatus] = useState(status);
  const [nextPriority, setNextPriority] = useState(priority);
  // The page refreshes itself while it is open, so another agent's change arrives here as
  // new props on this same form. A field the operator has not touched follows the stored
  // value; one they have changed keeps their change. Without this the form went on
  // holding the values from when the page loaded, and a save meant only to raise the
  // priority unassigned whoever had picked the thread up and reopened it.
  const [seen, setSeen] = useState({ assigneeId, status, priority });
  if (seen.assigneeId !== assigneeId || seen.status !== status || seen.priority !== priority) {
    setSeen({ assigneeId, status, priority });
    if (assignee.trim() === seen.assigneeId.trim()) setAssignee(assigneeId);
    if (nextStatus === seen.status) setNextStatus(status);
    if (nextPriority === seen.priority) setNextPriority(priority);
  }
  const assigneeChanged = assignee.trim() !== assigneeId.trim();
  const unchanged = !assigneeChanged && nextStatus === status && nextPriority === priority;
  const form = useKeptForm(state, submit);

  return (
    <form className="stack" action={submit} key={form.key} onSubmit={form.onSubmit}>
      <input type="hidden" name="conversationId" value={conversationId} />
      {/* Each field is sent only when it differs from what is stored, the assignee too, so a
          save is a statement about what this operator changed and nothing else. An empty
          assignee that differs from the stored one is still sent: it hands the
          conversation back to the unassigned queue. */}
      {assigneeChanged && <input type="hidden" name="assigneeId" value={assignee.trim()} />}
      {nextStatus !== status && <input type="hidden" name="status" value={nextStatus} />}
      {nextPriority !== priority && <input type="hidden" name="priority" value={nextPriority} />}

      <Field
        id={`support-assignee-${conversationId}`}
        label="Assign to"
        hint="The staff account's id. Leave it empty to put it back in the unassigned queue."
      >
        <Input
          id={`support-assignee-${conversationId}`}
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
          disabled={pending}
          spellCheck={false}
          autoComplete="off"
          placeholder="00000000-0000-0000-0000-000000000000"
        />
      </Field>

      <Field id={`support-status-${conversationId}`} label="Status">
        <Select
          id={`support-status-${conversationId}`}
          value={nextStatus}
          disabled={pending}
          onChange={(event) => setNextStatus(event.target.value)}
        >
          {SUPPORT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {supportStatusLabel(value)}
              {value === status ? " (current)" : ""}
            </option>
          ))}
        </Select>
      </Field>

      <Field id={`support-priority-${conversationId}`} label="Priority">
        <Select
          id={`support-priority-${conversationId}`}
          value={nextPriority}
          disabled={pending}
          onChange={(event) => setNextPriority(event.target.value)}
        >
          {SUPPORT_PRIORITIES.map((value) => (
            <option key={value} value={value}>
              {supportPriorityLabel(value)}
              {value === priority ? " (current)" : ""}
            </option>
          ))}
        </Select>
      </Field>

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
        <Button variant="default" type="submit" disabled={pending || unchanged}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
