"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/field";
import type {
  AccountApiAdminDataSources,
  DataSourcesFreshness,
  DataSourcesPack,
} from "@/lib/admin/account-api";
import {
  ASSET_LABELS,
  DATASET_LABELS,
  INITIAL_DATA_SOURCES_EDIT_STATE,
  LIMITS,
  datasetLabel,
  marketLabel,
  planLabel,
  type AdminDataSourcesEditState,
} from "@/lib/admin/data-sources";
import { useKeptFormAction } from "@/lib/forms/kept-form";

export type DataSourcesAction = (
  state: AdminDataSourcesEditState,
  formData: FormData,
) => Promise<AdminDataSourcesEditState>;

type FormProps = { document: AccountApiAdminDataSources; action: DataSourcesAction };

/** The answer to the whole form: one line above the button, announced. */
function Answer({ state, form }: { state: AdminDataSourcesEditState; form?: string }) {
  if (state.status === "idle" || !state.message) return null;
  if (form && state.form && state.form !== form) return null;
  // A refusal about one field is said under that field, not here.
  if (state.status === "error" && state.field) return null;
  return (
    <Callout
      tone={
        state.status === "success"
          ? "success"
          : state.status === "conflict"
            ? "attention"
            : "danger"
      }
      role={state.status === "success" ? "status" : "alert"}
      compact
    >
      {state.message}
    </Callout>
  );
}

function errorFor(state: AdminDataSourcesEditState, field: string): string | undefined {
  return state.status === "error" && state.field === field
    ? (state.message ?? undefined)
    : undefined;
}

function Common({
  document,
  state,
  id,
}: {
  document: AccountApiAdminDataSources;
  state: AdminDataSourcesEditState;
  id: string;
}) {
  return (
    <>
      {/* The revision the form was drawn from: a change made meanwhile is refused, not overwritten. */}
      <input type="hidden" name="expectedRevision" value={document.revision} />
      <Field
        id={`${id}-reason`}
        label="Reason"
        note="Optional"
        hint="Recorded in the audit trail with what changed."
        error={errorFor(state, "reason")}
        className="form-grid__span"
      >
        <Input
          id={`${id}-reason`}
          name="reason"
          maxLength={200}
          invalid={Boolean(errorFor(state, "reason"))}
          aria-describedby={errorFor(state, "reason") ? `${id}-reason-error` : `${id}-reason-hint`}
        />
      </Field>
    </>
  );
}

function FreshnessFields({
  prefix,
  label,
  value,
  state,
}: {
  prefix: string;
  label: string;
  value: DataSourcesFreshness;
  state: AdminDataSourcesEditState;
}) {
  const [kind, setKind] = useState(value.state);
  const stateError = errorFor(state, `${prefix}:state`);
  const delayError = errorFor(state, `${prefix}:delay`);
  const id = `ds-${prefix.replaceAll(":", "-")}`;
  return (
    <div className="ds-fresh">
      <Field id={`${id}-state`} label={`${label}: freshness`} error={stateError}>
        <Select
          id={`${id}-state`}
          name={`${prefix}:state`}
          defaultValue={value.state}
          invalid={Boolean(stateError)}
          onChange={(event) => setKind(event.target.value as DataSourcesFreshness["state"])}
        >
          <option value="realtime">Real-time</option>
          <option value="delayed">Delayed</option>
          <option value="eod">End of day</option>
        </Select>
      </Field>
      <Field id={`${id}-delay`} label="Delay, minutes" error={delayError}>
        <Input
          id={`${id}-delay`}
          name={`${prefix}:delay`}
          inputMode="numeric"
          defaultValue={value.delay_minutes ?? ""}
          disabled={kind !== "delayed"}
          invalid={Boolean(delayError)}
        />
      </Field>
    </div>
  );
}

/** The vendor plan's facts and how fresh each market and kind of asset is on it. */
export function DataSourcesPlanForm({ document, action }: FormProps) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const plan = document.plan;
  const mine = state.form === "plan" ? state : INITIAL_DATA_SOURCES_EDIT_STATE;
  const number = (
    name: string,
    label: string,
    value: number | null,
    hint: string,
    note?: ReactNode,
  ) => (
    <Field id={`ds-${name}`} label={label} note={note} hint={hint} error={errorFor(mine, name)}>
      <Input
        id={`ds-${name}`}
        name={name}
        inputMode="numeric"
        defaultValue={value ?? ""}
        invalid={Boolean(errorFor(mine, name))}
      />
    </Field>
  );
  return (
    <form className="form ds-form" action={formAction} onSubmit={onSubmit} aria-label="Plan facts">
      <input type="hidden" name="form" value="plan" />
      <fieldset className="ds-fieldset">
        <legend>The vendor plan</legend>
        <div className="form-grid">
          <Field id="ds-planName" label="Plan" error={errorFor(mine, "planName")}>
            <Input
              id="ds-planName"
              name="planName"
              defaultValue={plan.name}
              invalid={Boolean(errorFor(mine, "planName"))}
            />
          </Field>
          {number(
            "apiCreditsPerMinute",
            "API credits a minute",
            plan.api_credits_per_minute,
            "As the vendor's pricing page states it.",
          )}
          {number(
            "streamSymbols",
            "Streaming symbols",
            plan.stream_symbols,
            "Symbols on the live feed at once, across every customer.",
          )}
          {number(
            "dailyCreditLimit",
            "Daily credit limit",
            plan.daily_credit_limit,
            "Leave empty when the plan has none.",
            "Optional",
          )}
          <Checkbox
            id="ds-distribution"
            name="distribution"
            label="The plan licenses distribution"
            description="Exports and onward use. Venture licenses display only."
            defaultChecked={plan.distribution}
            className="form-grid__span"
          />
        </div>
      </fieldset>
      <fieldset className="ds-fieldset">
        <legend>Markets</legend>
        <div className="ds-market-rows">
          {plan.markets.map((market, index) => (
            <div className="ds-market-row" key={market.market}>
              <Field
                id={`ds-market-${index}-mics`}
                label={`${marketLabel(market.market)}: venues`}
                hint="Four-character MICs, separated by commas."
                error={errorFor(mine, `market:${index}:mics`)}
              >
                <Input
                  id={`ds-market-${index}-mics`}
                  name={`market:${index}:mics`}
                  defaultValue={market.mics.join(", ")}
                  invalid={Boolean(errorFor(mine, `market:${index}:mics`))}
                />
              </Field>
              <FreshnessFields
                prefix={`market:${index}`}
                label={marketLabel(market.market)}
                value={market.freshness}
                state={mine}
              />
            </div>
          ))}
          <div className="ds-market-row">
            <p className="ds-market-row__label">Every other venue</p>
            <FreshnessFields
              prefix="other"
              label="Every other market"
              value={plan.other_markets}
              state={mine}
            />
          </div>
        </div>
      </fieldset>
      <fieldset className="ds-fieldset">
        <legend>Other assets</legend>
        <div className="ds-asset-grid">
          {Object.entries(plan.assets).map(([asset, value]) => (
            <FreshnessFields
              key={asset}
              prefix={`asset:${asset}`}
              label={ASSET_LABELS[asset] ?? asset}
              value={value}
              state={mine}
            />
          ))}
        </div>
      </fieldset>
      <div className="form-grid">
        <Common document={document} state={mine} id="ds-plan" />
      </div>
      <Answer state={state} form="plan" />
      <div className="form-actions">
        <Button type="submit" variant="primary">
          Save the plan
        </Button>
      </div>
    </form>
  );
}

/** How the service shares the plan out. */
export function DataSourcesLimitsForm({ document, action }: FormProps) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const mine = state.form === "limits" ? state : INITIAL_DATA_SOURCES_EDIT_STATE;
  return (
    <form className="form ds-form" action={formAction} onSubmit={onSubmit} aria-label="Limits">
      <input type="hidden" name="form" value="limits" />
      <div className="form-grid ds-limit-grid">
        {LIMITS.map((limit) => {
          const name = `limit:${limit.key}`;
          const error = errorFor(mine, name);
          return (
            <Field
              key={limit.key}
              id={`ds-${limit.key}`}
              label={limit.label}
              note={limit.unit}
              hint={limit.help}
              error={error}
            >
              <Input
                id={`ds-${limit.key}`}
                name={name}
                inputMode="numeric"
                defaultValue={document.limits[limit.key] ?? ""}
                invalid={Boolean(error)}
                aria-describedby={error ? `ds-${limit.key}-error` : `ds-${limit.key}-hint`}
              />
            </Field>
          );
        })}
        <Common document={document} state={mine} id="ds-limits" />
      </div>
      <Answer state={state} form="limits" />
      <div className="form-actions">
        <Button type="submit" variant="primary">
          Save the limits
        </Button>
      </div>
    </form>
  );
}

/** Which plans receive each kind of data, and which packs add it. */
export function DataSourcesOfferingForm({ document, action }: FormProps) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const mine = state.form === "offering" ? state : INITIAL_DATA_SOURCES_EDIT_STATE;
  return (
    <form
      className="form ds-form"
      action={formAction}
      onSubmit={onSubmit}
      aria-label="What each plan receives"
    >
      <input type="hidden" name="form" value="offering" />
      <OfferingTable document={document} editable />
      <div className="form-grid">
        <Common document={document} state={mine} id="ds-offering" />
      </div>
      <Answer state={state} form="offering" />
      <div className="form-actions">
        <Button type="submit" variant="primary">
          Save what each plan receives
        </Button>
      </div>
    </form>
  );
}

/** The dataset-by-plan table; with checkboxes for the Owner, words for everyone else. */
export function OfferingTable({
  document,
  editable = false,
}: {
  document: AccountApiAdminDataSources;
  editable?: boolean;
}) {
  return (
    <div
      className="table-frame"
      tabIndex={0}
      role="region"
      aria-label="What each plan receives"
    >
      <table className="data-table ds-offering" style={{ minWidth: 760 }}>
        <caption className="sr-only">What each plan receives, and the packs that add more</caption>
        <thead>
          <tr>
            <th scope="col">Data</th>
            {document.plans.map((plan) => (
              <th scope="col" key={plan}>
                {planLabel(plan)}
              </th>
            ))}
            <th scope="col">Packs that add to it</th>
          </tr>
        </thead>
        <tbody>
          {document.datasets.map((dataset) => {
            const offered = document.offering[dataset] ?? [];
            const packs = document.packs.filter((pack) =>
              pack.unlocks.some((unlock) => unlock.datasets.includes(dataset)),
            );
            return (
              <tr key={dataset}>
                <th scope="row">
                  <span className="data-table__primary">{datasetLabel(dataset)}</span>
                  <span className="data-table__secondary">
                    {DATASET_LABELS[dataset]?.note ?? ""}
                  </span>
                </th>
                {document.plans.map((plan) => (
                  <td key={plan}>
                    {editable ? (
                      <input
                        type="checkbox"
                        className="ds-check"
                        name={`offer:${dataset}:${plan}`}
                        defaultChecked={offered.includes(plan)}
                        aria-label={`${datasetLabel(dataset)} on ${planLabel(plan)}`}
                      />
                    ) : offered.includes(plan) ? (
                      "Included"
                    ) : (
                      <span className="quiet">Not included</span>
                    )}
                  </td>
                ))}
                <td>
                  {packs.length ? (
                    packs.map((pack) => pack.name).join(", ")
                  ) : (
                    <span className="quiet">None</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One index: its vendor symbol, and the Owner's confirmation that the plan carries it. */
export function DataSourcesIndexForm({ document, action, symbol }: FormProps & { symbol: string }) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const entry = document.symbology.indices[symbol];
  if (!entry) return null;
  const id = `ds-index-${symbol.replace(/[^A-Za-z0-9]/gu, "")}`;
  const error = errorFor(state, "vendorSymbol");
  return (
    <form
      className="ds-inline-form"
      action={formAction}
      onSubmit={onSubmit}
      aria-label={`${entry.name}`}
    >
      <input type="hidden" name="form" value="index" />
      <input type="hidden" name="symbol" value={symbol} />
      <input type="hidden" name="expectedRevision" value={document.revision} />
      <input type="hidden" name="confirmed" value={entry.confirmed ? "no" : "yes"} />
      <label className="sr-only" htmlFor={id}>
        {`Vendor symbol for ${entry.name}`}
      </label>
      <Input
        id={id}
        name="vendorSymbol"
        defaultValue={entry.vendor_symbol}
        className="ds-inline-form__input"
        invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <Button type="submit" size="small" variant={entry.confirmed ? "default" : "primary"}>
        {entry.confirmed ? "Withdraw" : "Confirm"}
      </Button>
      {error && (
        <p className="field__error" id={`${id}-error`}>
          {error}
        </p>
      )}
      {state.status !== "idle" && !error && state.message && (
        <p
          className={state.status === "success" ? "quiet" : "field__error"}
          role={state.status === "success" ? "status" : "alert"}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Mark a pack bought from Twelve Data, or not: the switch that lets it be sold. */
export function DataSourcesPackBought({
  pack,
  action,
}: {
  pack: DataSourcesPack;
  action: DataSourcesAction;
}) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const bought = pack.bought_upstream === true;
  return (
    <form className="ds-inline-form" action={formAction} onSubmit={onSubmit}>
      <input type="hidden" name="packId" value={pack.id} />
      <input type="hidden" name="bought" value={bought ? "no" : "yes"} />
      <Button
        type="submit"
        size="small"
        variant={bought ? "default" : "primary"}
        aria-pressed={bought}
        aria-label={`Bought from Twelve Data: ${pack.name}`}
      >
        {bought ? "Bought · mark not bought" : "Mark bought"}
      </Button>
      {state.status !== "idle" && state.message && (
        <p
          className={state.status === "success" ? "quiet" : "field__error"}
          role={state.status === "success" ? "status" : "alert"}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}

/** Make a pack, or change what one opens. */
export function DataSourcesPackForm({ document, action }: FormProps) {
  const [state, formAction, , onSubmit] = useKeptFormAction(
    action,
    INITIAL_DATA_SOURCES_EDIT_STATE,
  );
  const [selected, setSelected] = useState<string>("");
  const pack = document.packs.find((entry) => entry.id === selected) ?? null;
  const unlock = pack?.unlocks[0];
  const err = (field: string) => errorFor(state, field);
  return (
    <form
      className="form ds-form"
      action={formAction}
      onSubmit={onSubmit}
      aria-label="Make or change a pack"
    >
      <div className="form-grid">
        <Field id="ds-pack-choice" label="Pack">
          <Select
            id="ds-pack-choice"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">A new pack</option>
            {document.packs.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </Field>
        {/* Drawn again when another pack is chosen, so its fields start from what it holds. */}
        <div key={selected || "new"} className="form-grid__span form-grid">
          {!pack && <input type="hidden" name="new" value="on" />}
          <Field
            id="ds-pack-id"
            label="Id"
            hint="Customers' switch is data.pack.<id>. Fixed once made."
            error={err("packId")}
          >
            <Input
              id="ds-pack-id"
              name="packId"
              defaultValue={pack?.id ?? ""}
              readOnly={Boolean(pack)}
              invalid={Boolean(err("packId"))}
            />
          </Field>
          <Field id="ds-pack-name" label="Name" error={err("name")}>
            <Input
              id="ds-pack-name"
              name="name"
              defaultValue={pack?.name ?? ""}
              maxLength={60}
              invalid={Boolean(err("name"))}
            />
          </Field>
          <Field
            id="ds-pack-description"
            label="Description"
            note="Optional"
            error={err("description")}
            className="form-grid__span"
          >
            <Textarea
              id="ds-pack-description"
              name="description"
              rows={2}
              defaultValue={pack?.description ?? ""}
              maxLength={400}
              invalid={Boolean(err("description"))}
            />
          </Field>
          <fieldset
            className="ds-fieldset form-grid__span"
            aria-describedby={err("datasets") ? "ds-pack-datasets-error" : undefined}
          >
            <legend>Opens</legend>
            <div className="ds-check-grid">
              {document.datasets.map((dataset) => (
                <Checkbox
                  key={dataset}
                  id={`ds-pack-dataset-${dataset}`}
                  name={`dataset:${dataset}`}
                  label={datasetLabel(dataset)}
                  defaultChecked={unlock?.datasets.includes(dataset) ?? false}
                />
              ))}
            </div>
            {err("datasets") && (
              <p className="field__error" id="ds-pack-datasets-error">
                {err("datasets")}
              </p>
            )}
          </fieldset>
          <Field
            id="ds-pack-mics"
            label="Venues"
            hint="MICs such as XNSE, or * for every venue."
            error={err("mics")}
          >
            <Input
              id="ds-pack-mics"
              name="mics"
              defaultValue={unlock?.mics.join(", ") ?? ""}
              invalid={Boolean(err("mics"))}
            />
          </Field>
          <Field id="ds-pack-fresh" label="Freshness" note="Optional" error={err("fresh:state")}>
            <Select
              id="ds-pack-fresh"
              name="fresh:state"
              defaultValue={unlock?.freshness?.state ?? ""}
              invalid={Boolean(err("fresh:state"))}
            >
              <option value="">As the plan says</option>
              <option value="realtime">Real-time</option>
              <option value="delayed">Delayed</option>
              <option value="eod">End of day</option>
            </Select>
          </Field>
          <Field
            id="ds-pack-delay"
            label="Delay, minutes"
            note="If delayed"
            error={err("fresh:delay")}
          >
            <Input
              id="ds-pack-delay"
              name="fresh:delay"
              inputMode="numeric"
              defaultValue={unlock?.freshness?.delay_minutes ?? ""}
              invalid={Boolean(err("fresh:delay"))}
            />
          </Field>
          <Common document={document} state={state} id="ds-pack" />
        </div>
      </div>
      <Answer state={state} />
      <div className="form-actions">
        <Button type="submit" variant="primary">
          {pack ? `Save ${pack.name}` : "Make the pack"}
        </Button>
      </div>
    </form>
  );
}
