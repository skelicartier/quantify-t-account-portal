import {
  DataSourcesLimitsForm,
  DataSourcesOfferingForm,
  DataSourcesPackBought,
  DataSourcesPackForm,
  DataSourcesPlanForm,
  OfferingTable,
  type DataSourcesAction,
} from "@/components/admin/admin-data-sources-forms";
import { AdminGate } from "@/components/admin/admin-gate";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import Link from "@/components/ui/link";
import { Meter } from "@/components/ui/meter";
import { Stat, StatGrid } from "@/components/ui/stat";
import { StatusPill } from "@/components/ui/status-pill";
import { SummaryList, SectionLinks } from "@/components/ui/summary-list";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminDataSourcesAccess } from "@/lib/admin/access";
import type { AccountApiAdminDataSources } from "@/lib/admin/account-api";
import {
  ASSET_LABELS,
  DEPLOY_STEPS,
  KEY_COMMAND,
  LIMITS,
  datasetLabel,
  freshnessLabel,
  marketLabel,
  serviceStatus,
  streamingStateLabel,
} from "@/lib/admin/data-sources";
import { formatNumber } from "@/lib/format";

type Actions = {
  settings: DataSourcesAction;
  pack: DataSourcesAction;
  bought: DataSourcesAction;
};

type Props = {
  access: AdminDataSourcesAccess;
  actions?: Actions | undefined;
  now?: number | undefined;
};

const SECTIONS = [
  { id: "data-sources-service", label: "Service" },
  { id: "data-sources-usage", label: "Usage" },
  { id: "data-sources-accounts", label: "Requests by account" },
  { id: "data-sources-plan", label: "Plan and limits" },
  { id: "data-sources-offering", label: "What each plan receives" },
  { id: "data-sources-packs", label: "Market data packs" },
  { id: "data-sources-coverage", label: "Not on the data plan" },
];

function Command({ children }: { children: string }) {
  return (
    <pre className="command">
      <code>{children}</code>
    </pre>
  );
}

function percent(value: number | undefined): string {
  return `${(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

function NotDeployed() {
  return (
    <Callout tone="attention" role="status" title="The market-data service is not deployed">
      <p>
        Nothing has reported from it yet: no key check, no streamer, no requests. Customers&rsquo;
        desktops keep their current data until it is up. The settings below can be set now; the
        service reads them when it starts.
      </p>
      <ol className="steps">
        {DEPLOY_STEPS.map((step) => (
          <li key={step.text}>
            <span>{step.text}</span>
            {step.command && <Command>{step.command}</Command>}
          </li>
        ))}
      </ol>
    </Callout>
  );
}

function Service({
  document,
  now,
}: {
  document: AccountApiAdminDataSources;
  now?: number | undefined;
}) {
  const status = serviceStatus(document);
  const key =
    document.key.set === true ? "Set" : document.key.set === false ? "Not set" : "Not reported";
  const streaming = document.streaming;
  return (
    <Section
      id="data-sources-service"
      title="Service"
      description="Twelve Data, through the market-data service. The key is held in AWS and never shown here, only whether the service found one."
    >
      <SummaryList
        label="The market-data service"
        items={[
          {
            label: "Twelve Data key",
            value: (
              <span className="ds-key">
                {document.key.set === false && (
                  <span className="attention-dot" aria-hidden="true" />
                )}
                {key}
              </span>
            ),
          },
          {
            label: "Last checked",
            value: <Timestamp value={document.key.checked_at} now={now} fallback="Never" />,
          },
          {
            label: "Live feed",
            value: streaming.reported ? (streaming.feed ?? "Unknown") : "Not running",
          },
          { label: "Vendor plan", value: document.plan.name },
          {
            label: "Distribution",
            value: document.plan.distribution ? "Licensed" : "Display only",
          },
        ]}
      />
      <div className="ds-key-box">
        <div>
          <h3 className="ds-subhead">
            {document.key.set === true ? "To replace the key" : "To enter the key"}
          </h3>
          <p className="quiet">
            Run this from the backend repository on your Mac. It asks for the key at a hidden prompt
            and stores it in AWS; nothing is typed into the console.
          </p>
        </div>
        <Command>{KEY_COMMAND}</Command>
      </div>
      {status === "no-key" && (
        <Callout tone="danger" role="status" compact title="The service is running without a key">
          Every market-data request is refused until the key is entered with the command above.
        </Callout>
      )}
    </Section>
  );
}

function Usage({ document }: { document: AccountApiAdminDataSources }) {
  const { credits, streaming, requests } = document;
  const streamTone =
    streaming.state === "full"
      ? "danger"
      : streaming.state === "nearly_full"
        ? "attention"
        : "default";
  return (
    <Section
      id="data-sources-usage"
      title="Usage"
      description="Credits and streaming symbols against the plan, as the service last reported them."
    >
      <StatGrid columns={4} label="Market data usage">
        <Stat
          label="Credits this minute"
          value={formatNumber(credits.this_minute)}
          hint={
            <>
              {`of ${formatNumber(credits.budget_per_minute)} usable (${formatNumber(credits.plan_per_minute)} on the plan)`}
              <Meter
                label="Credits this minute against the usable budget"
                value={credits.this_minute}
                limit={credits.budget_per_minute}
                tone={credits.exhausted_this_minute ? "danger" : "default"}
              />
            </>
          }
          tone={credits.exhausted_this_minute ? "danger" : "default"}
        />
        <Stat
          label="Credits today"
          value={formatNumber(credits.today)}
          hint={
            credits.daily_limit
              ? `of ${formatNumber(credits.daily_limit)} a day`
              : "No daily limit on the plan"
          }
        />
        <Stat
          label={
            <>
              {(streaming.state === "nearly_full" || streaming.state === "full") && (
                <span className="attention-dot" aria-hidden="true" />
              )}
              Streaming symbols
            </>
          }
          value={streaming.reported ? formatNumber(streaming.symbols_carried ?? 0) : "None"}
          hint={
            <>
              {streaming.reported
                ? `of ${formatNumber(streaming.budget)} · peak today ${formatNumber(streaming.peak_today ?? 0)} · ${streamingStateLabel(streaming.state)}`
                : `Budget ${formatNumber(streaming.budget)} · ${streamingStateLabel(streaming.state)}`}
              <Meter
                label="Streaming symbols against the budget"
                value={streaming.symbols_carried ?? 0}
                limit={streaming.budget}
                tone={streamTone}
              />
            </>
          }
          tone={streaming.state === "full" ? "danger" : "default"}
        />
        <Stat
          label="Requests today"
          value={formatNumber(requests.today)}
          hint={`${formatNumber(requests.accounts_today)} ${requests.accounts_today === 1 ? "account" : "accounts"} · ${
            requests.cache_hit_rate === null
              ? "no cache reads yet"
              : `${percent(requests.cache_hit_rate * 100)} from the cache`
          }`}
        />
      </StatGrid>
      {streaming.advice ? (
        <Callout
          tone="attention"
          role="status"
          compact
          title={streamingStateLabel(streaming.state)}
        >
          {`${streaming.advice} The next plan carries ${formatNumber(document.next_plan?.stream_symbols ?? 10000)} symbols.`}
        </Callout>
      ) : null}
      {streaming.reported && (
        <p className="quiet ds-footnote">
          {`Nearly full is called at ${streaming.nearly_full_percent}% of the budget. ${formatNumber(streaming.accounts_connected ?? 0)} accounts on ${formatNumber(streaming.connections ?? 0)} connections now; ${formatNumber(streaming.symbols_snapshot ?? 0)} symbols served as snapshots; ${formatNumber(requests.vendor_calls_today)} calls to Twelve Data today.`}
        </p>
      )}
    </Section>
  );
}

function Accounts({ document }: { document: AccountApiAdminDataSources }) {
  const rows = document.requests.by_account;
  const total = Math.max(1, document.requests.today);
  return (
    <Section
      id="data-sources-accounts"
      title="Requests by account"
      description="Today's requests per account, most first. Counts only: the service never records which symbols anybody watches."
    >
      <DataTable
        caption="Market data requests by account today"
        columns={[
          { key: "account", label: "Account" },
          { key: "requests", label: "Requests today", align: "end" },
          { key: "share", label: "Share", align: "end" },
        ]}
        isEmpty={rows.length === 0}
        empty={<p className="quiet">No account has asked for market data today.</p>}
        rowLinks
      >
        {rows.map((row) => (
          <tr key={row.account_id}>
            <td>
              <Link
                href={`/admin/users/${encodeURIComponent(row.account_id)}`}
                className="data-table__primary"
              >
                {row.email ?? row.account_id}
              </Link>
            </td>
            <td className="data-table__num">{formatNumber(row.requests)}</td>
            <td className="data-table__num">{percent((100 * row.requests) / total)}</td>
          </tr>
        ))}
      </DataTable>
    </Section>
  );
}

function PlanFacts({ document }: { document: AccountApiAdminDataSources }) {
  const plan = document.plan;
  return (
    <DataTable
      caption="The vendor plan and how fresh each market is"
      columns={[
        { key: "fact", label: "Fact" },
        { key: "value", label: "Value" },
      ]}
    >
      <tr>
        <th scope="row">API credits a minute</th>
        <td>{formatNumber(plan.api_credits_per_minute)}</td>
      </tr>
      <tr>
        <th scope="row">Streaming symbols</th>
        <td>{formatNumber(plan.stream_symbols)}</td>
      </tr>
      <tr>
        <th scope="row">Daily credit limit</th>
        <td>{plan.daily_credit_limit ? formatNumber(plan.daily_credit_limit) : "None"}</td>
      </tr>
      {plan.markets.map((market) => (
        <tr key={market.market}>
          <th scope="row">
            <span className="data-table__primary">{marketLabel(market.market)}</span>
            <span className="data-table__secondary">{market.mics.join(" · ")}</span>
          </th>
          <td>{freshnessLabel(market.freshness)}</td>
        </tr>
      ))}
      <tr>
        <th scope="row">India (NSE, BSE)</th>
        <td>{plan.india_eod ? "End of day" : "Not carried"}</td>
      </tr>
      <tr>
        <th scope="row">Every other venue</th>
        <td>{freshnessLabel(plan.other_markets)}</td>
      </tr>
      {Object.entries(plan.assets).map(([asset, value]) => (
        <tr key={asset}>
          <th scope="row">{ASSET_LABELS[asset] ?? asset}</th>
          <td>{freshnessLabel(value)}</td>
        </tr>
      ))}
    </DataTable>
  );
}

function Packs({
  document,
  bought,
  canEdit,
}: {
  document: AccountApiAdminDataSources;
  bought?: DataSourcesAction | undefined;
  canEdit: boolean;
}) {
  const orphans = document.packs_without_definition ?? [];
  return (
    <>
      <DataTable
        caption="Market data packs"
        columns={[
          { key: "pack", label: "Pack" },
          { key: "opens", label: "Opens" },
          { key: "sold", label: "Sold as" },
          { key: "bought", label: "Bought from Twelve Data" },
        ]}
        minWidth={880}
        isEmpty={document.packs.length === 0}
        empty={
          <p className="quiet">
            No pack is defined. A pack is made when one of Twelve Data&rsquo;s market add-ons is
            bought: start from Europe real-time or Australia (ASX) below.
          </p>
        }
      >
        {document.packs.map((pack) => (
          <tr key={pack.id}>
            <th scope="row">
              <span className="data-table__primary">{pack.name}</span>
              <span className="data-table__secondary">{pack.description || pack.entitlement}</span>
            </th>
            <td>
              {pack.unlocks.map((unlock, index) => (
                <span key={index} className="ds-unlock">
                  <span>{unlock.datasets.map(datasetLabel).join(", ")}</span>
                  <span className="data-table__secondary">
                    {`${unlock.mics.includes("*") ? "Every venue" : unlock.mics.join(", ")}${unlock.freshness ? ` · ${freshnessLabel(unlock.freshness)}` : ""}`}
                  </span>
                </span>
              ))}
            </td>
            <td>
              {pack.addons && pack.addons.length > 0 ? (
                <>
                  <span>{pack.addons.map((addon) => addon.key).join(", ")}</span>
                  <span className="data-table__secondary">
                    {pack.on_sale ? "On sale" : "Not on sale"}
                  </span>
                </>
              ) : (
                <span className="quiet">No add-on sells it yet</span>
              )}
            </td>
            <td>
              {canEdit && bought ? (
                <DataSourcesPackBought pack={pack} action={bought} />
              ) : pack.bought_upstream === null ? (
                <span className="quiet">Not known</span>
              ) : (
                <StatusPill
                  value={pack.bought_upstream ? "active" : "inactive"}
                  label={pack.bought_upstream ? "Bought" : "Not bought"}
                />
              )}
            </td>
          </tr>
        ))}
      </DataTable>
      {orphans.length > 0 && (
        <Callout tone="attention" role="status" compact title="Sold, but not defined here">
          {`An add-on sells ${orphans.join(", ")}, but no pack says what it opens, so holding it opens nothing. Define it below.`}
        </Callout>
      )}
    </>
  );
}

/**
 * What the vendor's standard plan does not carry, in the Owner's words: no indices at all,
 * Europe and Australia only through their packs, India only once he says the vendor serves it,
 * and no exports of price tables without the vendor's Enterprise plan (its support, 2 Dec 2026).
 */
function Coverage({ document }: { document: AccountApiAdminDataSources }) {
  const plan = document.plan;
  const realtime = plan.markets.filter((market) => market.freshness.state === "realtime");
  const rest = plan.markets.filter((market) => market.freshness.state !== "realtime");
  const indices = Object.entries(document.symbology.indices);
  return (
    <Section
      id="data-sources-coverage"
      title="Not on the data plan"
      description="What Twelve Data's plan leaves out, as the desktop says it: not available on this data plan, never a look-alike from another source."
    >
      <SummaryList
        label="What the data plan carries"
        items={[
          {
            label: "Real-time",
            value: `${realtime.map((market) => marketLabel(market.market)).join(", ") || "None"}, with FX, crypto and commodities`,
            wide: true,
          },
          {
            label: "End of day",
            value: rest.map((market) => marketLabel(market.market)).join(", ") || "None",
          },
          { label: "India (NSE, BSE)", value: plan.india_eod ? "End of day" : "Not carried" },
          { label: "Indices", value: indices.length === 0 ? "None" : `${indices.length} listed` },
          { label: "Exports", value: plan.distribution ? "Licensed" : "Enterprise plan only" },
        ]}
      />
      <ul className="ds-coverage">
        {indices.length === 0 && (
          <li>
            The data vendor provides no indices (ETFs only). An index is never answered by an ETF
            that tracks it.
          </li>
        )}
        <li>
          {`Europe and Australia are end of day until their packs are bought from Twelve Data and sold: ${(document.suggested_packs ?? []).map((pack) => pack.name).join(" and ") || "see Market data packs"}.`}
        </li>
        <li>
          {plan.india_eod
            ? "India is served end of day."
            : "India is not carried: every .NS and .BO symbol is not available until Twelve Data confirms end-of-day NSE and BSE and the switch under Plan and limits is turned on."}
        </li>
        <li>Exporting price tables needs Twelve Data&rsquo;s Enterprise plan.</li>
      </ul>
    </Section>
  );
}

/**
 * Data sources: Twelve Data through the market-data service. Its key (as set or not, never a
 * value), credits and streaming against the plan, requests per account, the plan's facts and
 * limits, what each plan receives, the market data packs and what waits for the Owner's
 * confirmation. Owners and Admins read it; the Owner edits, with the passkey step the admin
 * pages already ask for.
 */
export function AdminDataSources({ access, actions, now }: Props) {
  const authorized = access.status === "authorized" ? access : null;
  const document = authorized?.document ?? null;
  const canEdit = Boolean(authorized?.canEdit && actions);
  const status = document ? serviceStatus(document) : null;

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Data sources"
        titleId="admin-data-sources-heading"
        description="Market data from Twelve Data: the key, credits and streaming against the plan, who is using it, and what each plan and pack receives."
        meta={
          document?.updated_at ? (
            <Timestamp value={document.updated_at} now={now} prefix="Settings changed" />
          ) : undefined
        }
        actions={
          document && canEdit ? (
            <ButtonLink href="#data-sources-plan" variant="primary">
              Edit plan and limits
            </ButtonLink>
          ) : undefined
        }
      />

      <div className="page-content">
        {access.status === "unavailable" ? (
          access.reason === "not-served" ? (
            <Callout
              tone="attention"
              role="status"
              title="The account service does not serve Data sources yet"
            >
              <p>
                This console is ahead of the account service it talks to. Deploy the backend release
                that carries the market-data routes, then reload this page.
              </p>
            </Callout>
          ) : (
            <Callout tone="danger" role="status" title="Data sources could not be read">
              The account service did not answer, or could not read the market data settings.
              Nothing was changed; reload to try again.
            </Callout>
          )
        ) : (
          <AdminGate access={access} section="Data sources">
            {authorized && document && (
              <>
                <SectionLinks label="Sections of this page" links={SECTIONS} />
                {!authorized.canEdit && (
                  <Callout tone="neutral" role="status" compact title="Read only">
                    Only the Owner can change the market data settings.
                  </Callout>
                )}
                {status === "not-deployed" && <NotDeployed />}

                <Service document={document} now={now} />
                <Usage document={document} />
                <Accounts document={document} />

                <Section
                  id="data-sources-plan"
                  title="Plan and limits"
                  description="The vendor plan's facts, how fresh each market is on it, and how the service shares it out. Moving to Twelve Data's Enterprise plan is a change here, not a release."
                >
                  {canEdit && actions ? (
                    <div className="ds-edit-columns">
                      <DataSourcesPlanForm document={document} action={actions.settings} />
                      <div>
                        <h3 className="ds-subhead">Limits</h3>
                        <DataSourcesLimitsForm document={document} action={actions.settings} />
                      </div>
                    </div>
                  ) : (
                    <div className="ds-edit-columns">
                      <PlanFacts document={document} />
                      <DataTable
                        caption="How the service shares the plan out"
                        columns={[
                          { key: "limit", label: "Limit" },
                          { key: "value", label: "Value", align: "end" },
                        ]}
                      >
                        {LIMITS.map((limit) => (
                          <tr key={limit.key}>
                            <th scope="row">
                              <span className="data-table__primary">{limit.label}</span>
                              <span className="data-table__secondary">{limit.help}</span>
                            </th>
                            <td className="data-table__num">
                              {`${formatNumber(document.limits[limit.key] ?? 0)} ${limit.unit}`}
                            </td>
                          </tr>
                        ))}
                      </DataTable>
                    </div>
                  )}
                </Section>

                <Section
                  id="data-sources-offering"
                  title="What each plan receives"
                  description="Each kind of data, by plan, and the packs that add to it. A trial is served as Terminal Pro; the Owner receives everything."
                >
                  {canEdit && actions ? (
                    <DataSourcesOfferingForm document={document} action={actions.settings} />
                  ) : (
                    <OfferingTable document={document} />
                  )}
                </Section>

                <Section
                  id="data-sources-packs"
                  title="Market data packs"
                  description="Extra markets or feeds bought from Twelve Data and sold as an add-on. A pack opens nothing for anybody until it is marked bought; then put its add-on on sale from Plans."
                  actions={
                    <ButtonLink href="/admin/plans#admin-plans-addons" variant="default">
                      Add-ons on Plans
                    </ButtonLink>
                  }
                >
                  <Packs document={document} bought={actions?.bought} canEdit={canEdit} />
                  {canEdit && actions && (
                    <div className="ds-subsection">
                      <h3 className="ds-subhead">Make or change a pack</h3>
                      <DataSourcesPackForm document={document} action={actions.pack} />
                    </div>
                  )}
                </Section>

                <Coverage document={document} />
              </>
            )}
          </AdminGate>
        )}
      </div>
    </>
  );
}
