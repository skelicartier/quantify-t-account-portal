"use client";

import {
  startTransition,
  useActionState,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";

import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox, Field, Input, Select, describedBy } from "@/components/ui/field";
import {
  BILLING_CURRENCIES,
  BILLING_INTERVALS,
  COUPON_CODE_MAX_LENGTH,
  PAID_PLANS,
  intervalLabel,
} from "@/lib/account/billing";
import type { AccountApiAdminCoupon } from "@/lib/admin/account-api";
import {
  changedCouponFields,
  COUPON_CYCLES_MAX,
  COUPON_DESCRIPTION_MAX,
  COUPON_EDITABLE_FIELDS,
  couponFormValues,
  INITIAL_ADMIN_COUPON_STATE,
  isCouponLockedTerm,
  minorToMajorInput,
  type AdminCouponActionState,
  type CouponField,
} from "@/lib/admin/coupons";
import { planLabel } from "@/lib/admin/plan-catalogue";
import { isoToLocalInput, localInputToIso } from "@/lib/format";

type CouponAction = (
  state: AdminCouponActionState,
  formData: FormData,
) => Promise<AdminCouponActionState>;

/** The parts of a code the edit form shows; nothing else of it reaches the browser. */
export type AdminCouponFormCoupon = Pick<
  AccountApiAdminCoupon,
  | "code"
  | "description"
  | "kind"
  | "percent_off"
  | "amount_off"
  | "currency"
  | "plans"
  | "intervals"
  | "duration"
  | "cycles"
  | "starts_at"
  | "expires_at"
  | "max_redemptions"
  | "max_per_account"
  | "razorpay_offer_id"
  | "terms_locked"
  | "version"
>;

type AdminCouponFormProps =
  | { mode: "create"; action: CouponAction }
  | { mode: "edit"; action: CouponAction; coupon: AdminCouponFormCoupon };

// Nothing to subscribe to: this only tells the server render (and hydration) apart from the
// browser, the first moment the reader's own time zone is known.
const subscribe = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

/**
 * A date and time in the operator's own time zone, sent as the instant it means.
 *
 * The visible field is a wall clock with no zone; the hidden one beside it carries the UTC
 * instant, worked out in the browser, which is the only place that knows the zone. Until the
 * field is touched the hidden value is exactly what the service sent, so an edit that leaves
 * it alone does not send it back reworded.
 */
function InstantField({
  id,
  name,
  label,
  hint,
  initial,
  error,
}: {
  id: string;
  name: string;
  label: string;
  hint: string;
  initial: string | null;
  error?: string | undefined;
}) {
  const browser = useSyncExternalStore(subscribe, inBrowser, onServer);
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? (browser ? isoToLocalInput(initial) : "");
  const sent = typed === null ? (initial ?? "") : localInputToIso(typed);
  const zone = browser ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
  const fullHint = zone ? `${hint} Your time zone: ${zone}.` : hint;
  return (
    <Field id={id} label={label} hint={fullHint} error={error}>
      <Input
        id={id}
        type="datetime-local"
        value={shown}
        onChange={(event) => setTyped(event.target.value)}
        invalid={Boolean(error)}
        aria-describedby={describedBy(id, { hint: fullHint, error })}
      />
      <input type="hidden" name={name} value={sent} />
    </Field>
  );
}

function Outcome({ state }: { state: AdminCouponActionState }) {
  if (!state.message) return null;
  const failed = state.status === "error";
  return (
    <Callout tone={failed ? "danger" : "success"} role={failed ? "alert" : "status"} compact>
      <p>{state.message}</p>
      {state.operatorCheck && <p>{state.operatorCheck}</p>}
      {!failed && state.code && (
        <p>
          <Link href={`/admin/coupons/${encodeURIComponent(state.code)}`} className="text-link">
            Open {state.code}
          </Link>
        </p>
      )}
    </Callout>
  );
}

type FieldsProps = {
  idPrefix: string;
  coupon: AdminCouponFormCoupon | null;
  errors: AdminCouponActionState["fieldErrors"];
};

/**
 * The fields. Their own component so a create that succeeded can start again from empty by
 * giving it a new key, the kind and duration choices included.
 */
function CouponFields({ idPrefix, coupon, errors }: FieldsProps) {
  const [kind, setKind] = useState(coupon?.kind ?? "percent");
  const [duration, setDuration] = useState(coupon?.duration ?? "cycles");
  const locked = Boolean(coupon?.terms_locked);
  const id = (field: string) => `${idPrefix}-${field}`;
  const error = (field: CouponField) => errors[field];
  // The control's half of a Field: its id, whether it is wrong, and what describes it.
  const control = (field: CouponField, hasHint = false) => ({
    id: id(field),
    invalid: Boolean(error(field)),
    "aria-describedby": describedBy(id(field), {
      hint: hasHint ? field : undefined,
      error: error(field),
    }),
  });

  return (
    <>
      <fieldset className="fieldset">
        <legend className="fieldset__legend">The code</legend>
        <div className="form-grid">
          {coupon ? (
            <input type="hidden" name="code" value={coupon.code} />
          ) : (
            <Field
              id={id("code")}
              label="Code"
              hint="What customers type: 3 to 32 letters, digits or dashes. Saved in capitals; it cannot be changed later."
              error={error("code")}
            >
              <Input
                {...control("code", true)}
                name="code"
                required
                maxLength={COUPON_CODE_MAX_LENGTH}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="LAUNCH50"
              />
            </Field>
          )}
          <Field
            id={id("description")}
            label="Description"
            note="Optional"
            hint={`What the code is for, up to ${COUPON_DESCRIPTION_MAX} characters. Not shown on the subscription page.`}
            error={error("description")}
          >
            <Input
              {...control("description", true)}
              name="description"
              maxLength={COUPON_DESCRIPTION_MAX}
              defaultValue={coupon?.description ?? ""}
              autoComplete="off"
            />
          </Field>
        </div>
      </fieldset>

      {locked && (
        <Callout tone="attention" role="status" title="These terms are fixed" compact>
          This code has been used in a checkout, so its discount, duration and Razorpay offer can no
          longer change. To offer different terms, make a new code and turn this one off.
        </Callout>
      )}

      {/* Disabled fields are not sent, so a locked term never leaves the browser. */}
      <fieldset className="fieldset" disabled={locked}>
        <legend className="fieldset__legend">Discount</legend>
        <div className="form-grid">
          <Field id={id("kind")} label="Type of discount" error={error("kind")}>
            <Select
              {...control("kind")}
              name="kind"
              value={kind}
              onChange={(event) => setKind(event.target.value === "amount" ? "amount" : "percent")}
            >
              <option value="percent">A percentage off</option>
              <option value="amount">A fixed amount off</option>
            </Select>
          </Field>
          {kind === "percent" ? (
            <Field
              id={id("percent_off")}
              label="Percentage off"
              note="%"
              hint="A whole number from 1 to 100."
              error={error("percent_off")}
            >
              <Input
                {...control("percent_off", true)}
                name="percent_off"
                inputMode="numeric"
                required
                defaultValue={coupon?.percent_off ?? ""}
                autoComplete="off"
              />
            </Field>
          ) : (
            <>
              <Field
                id={id("amount_off")}
                label="Amount off"
                note="₹ or $"
                hint="In rupees or US dollars, as a decimal such as 500 or 499.50. Saved in paise or cents."
                error={error("amount_off")}
              >
                <Input
                  {...control("amount_off", true)}
                  name="amount_off"
                  inputMode="decimal"
                  required
                  defaultValue={minorToMajorInput(coupon?.amount_off ?? null)}
                  autoComplete="off"
                />
              </Field>
              <Field id={id("currency")} label="Currency" error={error("currency")}>
                <Select
                  {...control("currency")}
                  name="currency"
                  defaultValue={coupon?.currency ?? "INR"}
                >
                  {BILLING_CURRENCIES.map((currency) => (
                    <option key={currency} value={currency}>
                      {currency === "INR" ? "Rupees (₹)" : "US dollars ($)"}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field id={id("duration")} label="How long it lasts" error={error("duration")}>
            <Select
              {...control("duration")}
              name="duration"
              value={duration}
              onChange={(event) =>
                setDuration(event.target.value === "forever" ? "forever" : "cycles")
              }
            >
              <option value="cycles">The first few billing cycles</option>
              <option value="forever">Every billing cycle</option>
            </Select>
          </Field>
          {duration === "cycles" && (
            <Field
              id={id("cycles")}
              label="Billing cycles"
              hint={`How many cycles get the discount, 1 to ${COUPON_CYCLES_MAX}. A cycle is a month on monthly billing and a year on yearly.`}
              error={error("cycles")}
            >
              <Input
                {...control("cycles", true)}
                name="cycles"
                inputMode="numeric"
                required
                defaultValue={coupon?.cycles ?? ""}
                autoComplete="off"
              />
            </Field>
          )}
          <Field
            id={id("razorpay_offer_id")}
            label="Razorpay offer"
            className="form-grid__span"
            hint="Create the offer first in the Razorpay Dashboard (Subscriptions > Offers) with exactly this discount and duration, then paste its id here. Razorpay takes the money off; this code only lets a customer use the offer."
            error={error("razorpay_offer_id")}
          >
            <Input
              {...control("razorpay_offer_id", true)}
              name="razorpay_offer_id"
              required
              defaultValue={coupon?.razorpay_offer_id ?? ""}
              autoComplete="off"
              spellCheck={false}
              placeholder="offer_"
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend className="fieldset__legend">Who can use it</legend>
        <div className="form-grid">
          <fieldset className="fieldset stack stack--tight">
            <legend className="fieldset__legend">Plans</legend>
            {PAID_PLANS.map((plan) => (
              <Checkbox
                key={plan}
                id={id(`plan-${plan}`)}
                name="plans"
                value={plan}
                label={planLabel(plan)}
                defaultChecked={coupon ? coupon.plans.includes(plan) : true}
              />
            ))}
            {error("plans") && <p className="field__error">{error("plans")}</p>}
          </fieldset>
          <fieldset className="fieldset stack stack--tight">
            <legend className="fieldset__legend">Billing periods</legend>
            {BILLING_INTERVALS.map((interval) => (
              <Checkbox
                key={interval}
                id={id(`interval-${interval}`)}
                name="intervals"
                value={interval}
                label={intervalLabel(interval)}
                defaultChecked={coupon ? coupon.intervals.includes(interval) : true}
              />
            ))}
            {error("intervals") && <p className="field__error">{error("intervals")}</p>}
          </fieldset>
          <InstantField
            id={id("starts_at")}
            name="starts_at"
            label="Starts"
            hint="Leave empty to start at once."
            initial={coupon?.starts_at ?? null}
            error={error("starts_at")}
          />
          <InstantField
            id={id("expires_at")}
            name="expires_at"
            label="Expires"
            hint="Leave empty for no end."
            initial={coupon?.expires_at ?? null}
            error={error("expires_at")}
          />
          <Field
            id={id("max_redemptions")}
            label="Uses in total"
            hint="Leave empty for no limit."
            error={error("max_redemptions")}
          >
            <Input
              {...control("max_redemptions", true)}
              name="max_redemptions"
              inputMode="numeric"
              defaultValue={coupon?.max_redemptions ?? ""}
              autoComplete="off"
            />
          </Field>
          <Field
            id={id("max_per_account")}
            label="Uses per account"
            hint="How many subscriptions one account can take out with it."
            error={error("max_per_account")}
          >
            <Input
              {...control("max_per_account", true)}
              name="max_per_account"
              inputMode="numeric"
              required
              defaultValue={coupon?.max_per_account ?? 1}
              autoComplete="off"
            />
          </Field>
        </div>
      </fieldset>

      {!coupon && (
        <Checkbox
          id={id("active")}
          name="active"
          label="Turn the code on now"
          description="Leave it off to check the offer in the Razorpay Dashboard first; turn it on from the code's page."
          defaultChecked
        />
      )}
    </>
  );
}

/**
 * Creating a code, or changing one.
 *
 * Submitted by hand rather than through the form's `action`: React empties every field after
 * an action runs, refused or not, and a refused code would lose the whole form with it. An
 * edit sends only the fields that differ from what the form first showed, so a term that is
 * fixed, or a field left alone, is never sent back to the service as a change.
 */
export function AdminCouponForm(props: AdminCouponFormProps) {
  const idPrefix = useId();
  const coupon = props.mode === "edit" ? props.coupon : null;
  const [generation, setGeneration] = useState(0);
  const initial = useMemo(() => (coupon ? couponFormValues(coupon) : null), [coupon]);
  const { action, mode } = props;
  const [state, dispatch, pending] = useActionState(
    async (previous: AdminCouponActionState, formData: FormData) => {
      if (initial && coupon) {
        const editable = COUPON_EDITABLE_FIELDS.filter(
          (field) => !(coupon.terms_locked && isCouponLockedTerm(field)),
        );
        for (const field of changedCouponFields(formData, initial, editable)) {
          formData.append("changed", field);
        }
      }
      const next = await action(previous, formData);
      if (next.status === "success" && mode === "create") setGeneration((value) => value + 1);
      return next;
    },
    INITIAL_ADMIN_COUPON_STATE,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  }

  return (
    <div className="stack">
      <form className="form" onSubmit={submit} aria-busy={pending || undefined}>
        {coupon && <input type="hidden" name="expected_version" value={coupon.version} />}
        <CouponFields
          key={`${generation}-${coupon?.version ?? 0}`}
          idPrefix={idPrefix}
          coupon={coupon}
          errors={state.fieldErrors}
        />
        <div className="form-actions">
          <Button variant="primary" type="submit" disabled={pending} busy={pending}>
            {mode === "create" ? "Create code" : "Save changes"}
          </Button>
        </div>
      </form>
      <Outcome state={state} />
    </div>
  );
}
