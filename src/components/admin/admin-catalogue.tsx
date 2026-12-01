"use client";

import { useState, type FormEvent } from "react";

import { useKeptFormAction } from "@/lib/forms/kept-form";

import type { PlanEditAction } from "@/components/admin/admin-plan-editor";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/field";
import type {
  AccountApiAdminPlans,
  AccountApiCatalogueAddon,
  AddonKind,
} from "@/lib/admin/account-api";
import {
  ADDON_BUDGET,
  ADDON_MODELS,
  ADDON_QUANTITIES,
  ADDON_SWITCHES,
  CATALOGUE_PLANS,
  CURRENCIES,
  INTERVALS,
  KIND_LABELS,
  grantLabel,
  majorUnits,
  matrixTabs,
  tabOpen,
} from "@/lib/admin/catalogue";
import { modelLabel } from "@/lib/admin/plan-catalogue";
import {
  formatPlanName,
  INITIAL_ADMIN_PLAN_EDIT_STATE,
  type AdminPlanEditState,
} from "@/lib/admin/plans";
import { formatNumber } from "@/lib/format";

/** The listing form's fields that carry their own error line. */
const LISTING_MARKED_FIELDS = (field: string) =>
  ["name", "badge", "audience", "tagline", "cta", "note", "features"].includes(field) ||
  field.startsWith("price:");

function Outcome({
  state,
  markedFields,
}: {
  state: AdminPlanEditState;
  /** Fields whose refusal the form shows under the field itself, so it is not said twice. */
  markedFields?: (field: string) => boolean;
}) {
  if (!state.message) return null;
  if (state.status === "error" && state.field && markedFields?.(state.field)) return null;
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

// --------------------------------------------------------------- the module matrix

/**
 * One plan's tabs at a time: a box per desktop tab, ticked where the plan opens it. A box put
 * back to the code's default is no change; Account stays open on every plan.
 */
export function AdminModulesEditor({
  document,
  action,
}: {
  document: AccountApiAdminPlans;
  action: PlanEditAction;
}) {
  const [selected, setSelected] = useState<string>("pro");
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_PLAN_EDIT_STATE,
  );
  const plan = document.plans.find((entry) => entry.plan === selected) ?? document.plans[0];
  if (!plan) return null;
  const tabs = matrixTabs(document);
  const reached = plan.accounts.total;
  return (
    <div className="stack">
      <Field id="admin-modules-plan" label="Plan">
        <Select
          id="admin-modules-plan"
          value={plan.plan}
          onChange={(event) => setSelected(event.target.value)}
        >
          {document.plans.map((entry) => (
            <option key={entry.plan} value={entry.plan}>
              {formatPlanName(entry.plan)}
            </option>
          ))}
        </Select>
      </Field>
      <form
        key={`${plan.plan}-${plan.revision}`}
        className="role-form"
        action={formAction}
        onSubmit={onSubmit}
      >
        <input type="hidden" name="plan" value={plan.plan} />
        <input type="hidden" name="expectedRevision" value={plan.revision} />
        <fieldset className="module-grid">
          <legend className="sr-only">{`Tabs ${formatPlanName(plan.plan)} opens`}</legend>
          {tabs.map((tab) => {
            const differs = Object.prototype.hasOwnProperty.call(plan.overrides, tab.feature);
            return (
              <Checkbox
                key={tab.id}
                id={`admin-modules-${plan.plan}-${tab.id}`}
                name={`tab:${tab.id}`}
                label={tab.name}
                description={
                  tab.always
                    ? "Always open"
                    : differs
                      ? `Changed · default ${plan.defaults[tab.feature] === true ? "open" : "shut"}`
                      : undefined
                }
                defaultChecked={tabOpen(plan, tab.feature) || tab.always}
                disabled={pending || tab.always}
              />
            );
          })}
          {/* A disabled box is not sent: Account is said open here so the form reads whole. */}
          {tabs
            .filter((tab) => tab.always)
            .map((tab) => (
              <input key={tab.id} type="hidden" name={`tab:${tab.id}`} value="on" />
            ))}
        </fieldset>
        <Checkbox
          id={`admin-modules-${plan.plan}-confirm`}
          name="confirm"
          label={`Apply to the ${formatNumber(reached)} ${reached === 1 ? "account" : "accounts"} on ${formatPlanName(plan.plan)} now`}
          description="Their desktops lock or open the tabs at their next refresh, with no restart."
          tone="danger"
          required
          disabled={pending}
        />
        {(state.plan === undefined || state.plan === plan.plan) && <Outcome state={state} />}
        <div className="form-actions">
          <Button variant="primary" type="submit" disabled={pending}>
            {pending ? "Saving tabs…" : `Save ${formatPlanName(plan.plan)} tabs`}
          </Button>
        </div>
      </form>
    </div>
  );
}

// --------------------------------------------------------------- add-ons

const NEW_KEYS: Record<string, AddonKind> = {
  "new:feature": "feature",
  "new:module": "module",
  "new:data_pack": "data_pack",
};

function blankAddon(kind: AddonKind): AccountApiCatalogueAddon {
  return {
    kind,
    name: "",
    description: "",
    grants: {},
    plans: ["pro", "desk"],
    prices: {},
    razorpay_plan_ids: {},
    offered: false,
    owner_note: "",
    sort: 100,
    ...(kind === "data_pack" ? { pack_id: "", bought_upstream: false } : {}),
  };
}

function AddonForm({
  document,
  addonKey,
  isNew,
  revision,
  definition,
  formAction,
  onSubmit,
  pending,
  state,
  dataPacksLabel,
}: {
  document: AccountApiAdminPlans;
  addonKey: string;
  isNew: boolean;
  revision: number;
  definition: AccountApiCatalogueAddon;
  formAction: (formData: FormData) => void;
  /** Sends the form by hand, so a refusal leaves what was typed in place. */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  pending: boolean;
  state: AdminPlanEditState;
  dataPacksLabel: string;
}) {
  const kind = definition.kind;
  const id = (name: string) => `admin-addon-${addonKey || "new"}-${name}`;
  const invalid = (field: string) => state.status === "error" && state.field === field;
  const fieldError = (field: string) => (invalid(field) ? state.message : undefined);
  const tabs = matrixTabs(document);
  return (
    <form className="role-form" action={formAction} onSubmit={onSubmit} noValidate>
      <input type="hidden" name="expectedRevision" value={revision} />
      <input type="hidden" name="kind" value={kind} />
      {isNew && <input type="hidden" name="new" value="on" />}
      {!isNew && <input type="hidden" name="key" value={addonKey} />}
      <p className="quiet">
        {KIND_LABELS[kind]}
        {kind === "data_pack" &&
          `. Shown to customers under “${dataPacksLabel}”. It opens data.pack.<pack id>, which the market-data service serves only once you mark the pack bought from the data vendor.`}
      </p>
      <div className="form-grid">
        {isNew && (
          <Field
            id={id("key")}
            label="Key"
            hint="3 to 20 lower-case letters, digits and underscores. It cannot change later."
            error={fieldError("key")}
          >
            <Input
              id={id("key")}
              name="key"
              autoComplete="off"
              maxLength={20}
              invalid={invalid("key")}
              disabled={pending}
            />
          </Field>
        )}
        <Field id={id("name")} label="Name" error={fieldError("name")}>
          <Input
            id={id("name")}
            name="name"
            defaultValue={definition.name}
            maxLength={60}
            invalid={invalid("name")}
            disabled={pending}
          />
        </Field>
        <Field id={id("description")} label="Description" error={fieldError("description")}>
          <Input
            id={id("description")}
            name="description"
            defaultValue={definition.description}
            maxLength={200}
            disabled={pending}
          />
        </Field>
        <Field
          id={id("sort")}
          label="Position"
          hint="Lower comes first."
          error={fieldError("sort")}
        >
          <Input
            id={id("sort")}
            name="sort"
            inputMode="numeric"
            defaultValue={String(definition.sort)}
            disabled={pending}
            invalid={invalid("sort")}
          />
        </Field>
      </div>

      {kind === "data_pack" && (
        <div className="form-grid">
          <Field
            id={id("packId")}
            label="Pack id"
            hint="The id the market-data service knows the feed by, such as eu_realtime."
            error={fieldError("packId")}
          >
            <Input
              id={id("packId")}
              name="packId"
              autoComplete="off"
              maxLength={30}
              defaultValue={definition.pack_id ?? ""}
              invalid={invalid("packId")}
              disabled={pending}
            />
          </Field>
          <Checkbox
            id={id("boughtUpstream")}
            name="boughtUpstream"
            label="Bought from the data vendor"
            description="Until this is ticked the pack opens nothing and cannot be offered."
            defaultChecked={definition.bought_upstream === true}
            disabled={pending}
          />
        </div>
      )}

      {kind === "module" && (
        <fieldset className="module-grid">
          <legend>Tabs it opens</legend>
          {tabs
            .filter((tab) => !tab.always)
            .map((tab) => (
              <Checkbox
                key={tab.id}
                id={id(`tab-${tab.id}`)}
                name={`tab:${tab.id}`}
                label={tab.name}
                defaultChecked={definition.grants[tab.feature] === true}
                disabled={pending}
              />
            ))}
          {invalid("tabs") && <p className="field__error">{state.message}</p>}
        </fieldset>
      )}

      {kind === "feature" && (
        <fieldset className="stack">
          <legend>What it adds</legend>
          <div className="form-grid">
            {ADDON_QUANTITIES.map((feature) => (
              <Field
                key={feature}
                id={id(`grant-${feature}`)}
                label={`More ${grantLabel(feature)}`}
                error={fieldError(`grant:${feature}`)}
              >
                <Input
                  id={id(`grant-${feature}`)}
                  name={`grant:${feature}`}
                  inputMode="numeric"
                  defaultValue={
                    typeof definition.grants[feature] === "number"
                      ? String(definition.grants[feature])
                      : ""
                  }
                  invalid={invalid(`grant:${feature}`)}
                  disabled={pending}
                />
              </Field>
            ))}
            {ADDON_MODELS.map((key) => (
              <Field key={key} id={id(`grant-${key}`)} label={grantLabel(key)}>
                <Select
                  id={id(`grant-${key}`)}
                  name={`grant:${key}`}
                  defaultValue={
                    typeof definition.grants[key] === "string" ? String(definition.grants[key]) : ""
                  }
                  disabled={pending}
                >
                  <option value="">The plan&rsquo;s own</option>
                  {document.models.map((model) => (
                    <option key={model} value={model}>
                      {modelLabel(model)}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
            <Field
              id={id("grant-budget")}
              label="More AI spend a day"
              hint="US dollars added to the plan's daily AI budget."
              error={fieldError(`grant:${ADDON_BUDGET}`)}
            >
              <Input
                id={id("grant-budget")}
                name={`grant:${ADDON_BUDGET}`}
                inputMode="decimal"
                defaultValue={
                  definition.grants[ADDON_BUDGET] !== undefined &&
                  definition.grants[ADDON_BUDGET] !== null
                    ? String(definition.grants[ADDON_BUDGET])
                    : ""
                }
                invalid={invalid(`grant:${ADDON_BUDGET}`)}
                disabled={pending}
              />
            </Field>
          </div>
          <div className="module-grid">
            {ADDON_SWITCHES.map((feature) => (
              <Checkbox
                key={feature}
                id={id(`grant-${feature}`)}
                name={`grant:${feature}`}
                label={`Turns on ${grantLabel(feature)}`}
                defaultChecked={definition.grants[feature] === true}
                disabled={pending}
              />
            ))}
          </div>
          {invalid("grants") && <p className="field__error">{state.message}</p>}
        </fieldset>
      )}

      <fieldset className="stack">
        <legend>Offered on</legend>
        <div className="module-grid">
          {CATALOGUE_PLANS.map((plan) => (
            <Checkbox
              key={plan}
              id={id(`plan-${plan}`)}
              name={`plan:${plan}`}
              label={formatPlanName(plan)}
              defaultChecked={definition.plans.includes(plan)}
              disabled={pending}
            />
          ))}
        </div>
        {invalid("plans") && <p className="field__error">{state.message}</p>}
      </fieldset>

      <fieldset className="stack">
        <legend>Prices before GST, and their Razorpay plans</legend>
        <p className="quiet">
          A rupee Razorpay plan must charge the price × 1.18; a dollar plan, the price. An empty
          price is not sold that way.
        </p>
        <div className="form-grid">
          {CURRENCIES.map((currency) =>
            INTERVALS.map((interval) => (
              <div key={`${currency}-${interval}`} className="stack">
                <Field
                  id={id(`price-${currency}-${interval}`)}
                  label={`${interval === "monthly" ? "Monthly" : "Yearly"} · ${currency === "INR" ? "₹" : "$"}`}
                  error={fieldError(`price:${currency}:${interval}`)}
                >
                  <Input
                    id={id(`price-${currency}-${interval}`)}
                    name={`price:${currency}:${interval}`}
                    inputMode="decimal"
                    defaultValue={majorUnits(definition.prices[currency]?.[interval] ?? null)}
                    invalid={invalid(`price:${currency}:${interval}`)}
                    disabled={pending}
                  />
                </Field>
                <Field
                  id={id(`razorpay-${interval}_${currency}`)}
                  label="Razorpay plan"
                  error={fieldError(`razorpay:${interval}_${currency}`)}
                >
                  <Input
                    id={id(`razorpay-${interval}_${currency}`)}
                    name={`razorpay:${interval}_${currency}`}
                    autoComplete="off"
                    placeholder="plan_…"
                    defaultValue={definition.razorpay_plan_ids[`${interval}_${currency}`] ?? ""}
                    invalid={invalid(`razorpay:${interval}_${currency}`)}
                    disabled={pending}
                  />
                </Field>
              </div>
            )),
          )}
        </div>
      </fieldset>

      <Checkbox
        id={id("offered")}
        name="offered"
        label="On sale"
        description="Listed on the website and the welcome page, and bought once it has a Razorpay plan. Taking it off sale keeps it for those who hold it."
        defaultChecked={definition.offered}
        disabled={pending}
      />
      {invalid("offered") && <p className="field__error">{state.message}</p>}
      <Field
        id={id("ownerNote")}
        label="Note for the Owner"
        hint="Why it is off sale, or anything to remember. Customers never see it."
      >
        <Input
          id={id("ownerNote")}
          name="ownerNote"
          maxLength={300}
          defaultValue={definition.owner_note ?? ""}
          disabled={pending}
        />
      </Field>
      <Field id={id("reason")} label="Reason" hint="Optional. Recorded in the audit trail.">
        <Input id={id("reason")} name="reason" maxLength={200} disabled={pending} />
      </Field>
      <Outcome state={state} />
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : isNew ? "Make the add-on" : `Save ${definition.name || "add-on"}`}
        </Button>
      </div>
    </form>
  );
}

/**
 * Each add-on's definition, one at a time, and a new one of any kind: an allowance or switch,
 * a module of desktop tabs, or a market data pack.
 */
export function AdminAddonEditor({
  document,
  action,
}: {
  document: AccountApiAdminPlans;
  action: PlanEditAction;
}) {
  const addons = document.addons ?? [];
  const [selected, setSelected] = useState<string>(addons[0]?.key ?? "new:feature");
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_PLAN_EDIT_STATE,
  );
  const newKind = NEW_KEYS[selected];
  const entry = addons.find((candidate) => candidate.key === selected);
  const definition = newKind ? blankAddon(newKind) : entry?.definition;
  if (!definition) return null;
  const formKey = newKind ? selected : `${selected}-${entry?.revision ?? 0}`;
  return (
    <div className="stack">
      <Field id="admin-addon-select" label="Add-on">
        <Select
          id="admin-addon-select"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          {addons.map((candidate) => (
            <option key={candidate.key} value={candidate.key}>
              {candidate.definition.name}
            </option>
          ))}
          <option value="new:feature">New allowance or switch…</option>
          <option value="new:module">New module of tabs…</option>
          <option value="new:data_pack">New market data pack…</option>
        </Select>
      </Field>
      {entry?.definition.owner_note && (
        <Callout tone="attention" role="status" compact>
          {entry.definition.owner_note}
        </Callout>
      )}
      <AddonForm
        key={formKey}
        document={document}
        addonKey={newKind ? "" : selected}
        isNew={Boolean(newKind)}
        revision={entry?.revision ?? 0}
        definition={definition}
        formAction={formAction}
        onSubmit={onSubmit}
        pending={pending}
        state={
          state.plan === undefined || state.plan === selected || newKind
            ? state
            : INITIAL_ADMIN_PLAN_EDIT_STATE
        }
        dataPacksLabel={document.data_packs_label ?? "Real-time exchange data"}
      />
    </div>
  );
}

// --------------------------------------------------------------- listings

/** What a plan is sold as: name, lines, features and prices before GST. */
export function AdminListingEditor({
  document,
  action,
}: {
  document: AccountApiAdminPlans;
  action: PlanEditAction;
}) {
  const listings = document.listings ?? [];
  const [selected, setSelected] = useState<string>(listings[0]?.plan ?? "pro");
  const [state, formAction, pending, onSubmit] = useKeptFormAction(
    action,
    INITIAL_ADMIN_PLAN_EDIT_STATE,
  );
  const entry = listings.find((candidate) => candidate.plan === selected);
  if (!entry) return null;
  const listing = entry.listing;
  const id = (name: string) => `admin-listing-${entry.plan}-${name}`;
  const shown =
    state.plan === undefined || state.plan === entry.plan ? state : INITIAL_ADMIN_PLAN_EDIT_STATE;
  const invalid = (field: string) => shown.status === "error" && shown.field === field;
  const fieldError = (field: string) => (invalid(field) ? shown.message : undefined);
  return (
    <div className="stack">
      <Field id="admin-listing-select" label="Plan">
        <Select
          id="admin-listing-select"
          value={entry.plan}
          onChange={(event) => setSelected(event.target.value)}
        >
          {listings.map((candidate) => (
            <option key={candidate.plan} value={candidate.plan}>
              {candidate.listing.name}
            </option>
          ))}
        </Select>
      </Field>
      <form
        key={`${entry.plan}-${entry.revision}`}
        className="role-form"
        action={formAction}
        onSubmit={onSubmit}
        noValidate
      >
        <input type="hidden" name="plan" value={entry.plan} />
        <input type="hidden" name="expectedRevision" value={entry.revision} />
        <div className="form-grid">
          {(
            [
              ["name", "Name", 60],
              ["badge", "Badge", 30],
              ["audience", "Audience", 200],
              ["tagline", "Line", 200],
              ["cta", "Button", 40],
              ["note", "Note", 200],
            ] as const
          ).map(([name, label, maximum]) => (
            <Field key={name} id={id(name)} label={label} error={fieldError(name)}>
              <Input
                id={id(name)}
                name={name}
                maxLength={maximum}
                defaultValue={listing[name]}
                invalid={invalid(name)}
                disabled={pending}
              />
            </Field>
          ))}
        </div>
        <Field
          id={id("features")}
          label="Features"
          hint="One per line, at most 14. {deep_research} is replaced by the plan's Deep Research runs."
          error={fieldError("features")}
        >
          <Textarea
            id={id("features")}
            name="features"
            rows={8}
            defaultValue={listing.features.join("\n")}
            invalid={invalid("features")}
            disabled={pending}
          />
        </Field>
        <div className="form-grid">
          {CURRENCIES.map((currency) =>
            INTERVALS.map((interval) => (
              <Field
                key={`${currency}-${interval}`}
                id={id(`price-${currency}-${interval}`)}
                label={`${interval === "monthly" ? "Monthly" : "Yearly"} · ${currency === "INR" ? "₹ before GST" : "$"}`}
                error={fieldError(`price:${currency}:${interval}`)}
              >
                <Input
                  id={id(`price-${currency}-${interval}`)}
                  name={`price:${currency}:${interval}`}
                  inputMode="decimal"
                  defaultValue={majorUnits(listing.prices[currency]?.[interval] ?? null)}
                  invalid={invalid(`price:${currency}:${interval}`)}
                  disabled={pending}
                />
              </Field>
            )),
          )}
        </div>
        <Field id={id("reason")} label="Reason" hint="Optional. Recorded in the audit trail.">
          <Input id={id("reason")} name="reason" maxLength={200} disabled={pending} />
        </Field>
        {/* A refusal about a field this form marks is said under that field only. */}
        <Outcome state={shown} markedFields={LISTING_MARKED_FIELDS} />
        <div className="form-actions">
          <Button variant="primary" type="submit" disabled={pending}>
            {pending ? "Saving…" : `Save ${listing.name}`}
          </Button>
        </div>
      </form>
    </div>
  );
}
