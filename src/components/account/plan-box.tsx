import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import type { AccountApiPublicPlan } from "@/lib/admin/account-api";
import type { PaidPlan } from "@/lib/account/billing";
import {
  featureUnit,
  formatAllowance,
  planDefault,
  type FeatureKey,
} from "@/lib/admin/plan-catalogue";

type Limit = { label: string; value: string };

/** One allowance of a plan as the plan gives it, in words. */
function allowance(plan: PaidPlan, feature: FeatureKey): string {
  const value = planDefault(plan, feature);
  if (value.kind === "boolean") return value.enabled ? "Included" : "Not included";
  const unit = featureUnit(feature);
  return `${formatAllowance(value.limit)}${unit && value.limit !== null ? ` ${unit}` : ""}`;
}

/**
 * The three limits every plan box shows: AI chat, Deep Research and portfolios. The price
 * list's own numbers where it has them (it is what the website shows), the plan's otherwise.
 */
export function planBoxLimits(plan: PaidPlan, listing: AccountApiPublicPlan | undefined): Limit[] {
  return [
    { label: "AI chat", value: allowance(plan, "ai_chat") },
    {
      label: "Deep Research",
      value:
        typeof listing?.deep_research_runs === "number"
          ? `${listing.deep_research_runs} runs a month`
          : allowance(plan, "deep_research"),
    },
    {
      label: "Portfolios",
      value:
        typeof listing?.portfolios === "number"
          ? String(listing.portfolios)
          : allowance(plan, "portfolios"),
    },
  ];
}

/**
 * A plan as a box: its tags, its name, the price big with its period, the dollar price, its
 * line, every feature the service lists for it, its three limits as label and value, and one
 * full-width button at the foot, in the same place on every box.
 */
export function PlanBox({
  id,
  name,
  tags = [],
  price,
  per,
  alternative,
  tagline,
  features = [],
  limits,
  action,
  current = false,
  children,
}: {
  id: string;
  name: string;
  /** State tags: MOST POPULAR, CURRENT. */
  tags?: readonly string[];
  price: ReactNode;
  per?: ReactNode;
  /** The other currency's price, or a note on the price. */
  alternative?: ReactNode;
  tagline?: string | null | undefined;
  features?: readonly string[];
  limits: readonly Limit[];
  action: ReactNode;
  current?: boolean;
  /** Anything a box needs between its limits and its button (a code's discount). */
  children?: ReactNode;
}) {
  return (
    <article
      className={["plan-box", current ? "plan-box--current" : ""].filter(Boolean).join(" ")}
      aria-labelledby={id}
    >
      <div className="plan-box__tags">
        {tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>
      <h3 id={id} className="plan-box__name">
        {name}
      </h3>
      <p className="plan-box__price">
        <span className="plan-box__amount num">{price}</span>
        {per && <span className="plan-box__per">{per}</span>}
      </p>
      {alternative && <p className="plan-box__alt">{alternative}</p>}
      {tagline && <p className="plan-box__line">{tagline}</p>}
      {features.length > 0 && (
        <ul className="plan-box__features">
          {features.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      )}
      <dl className="plan-box__limits">
        {limits.map((limit) => (
          <div key={limit.label}>
            <dt>{limit.label}</dt>
            <dd>{limit.value}</dd>
          </div>
        ))}
      </dl>
      {children}
      <div className="plan-box__action">{action}</div>
    </article>
  );
}

/** A plan's features with `{deep_research}` filled from the plan's own runs. */
export function planFeatures(listing: AccountApiPublicPlan | undefined): string[] {
  if (!listing) return [];
  return listing.features.map((line) =>
    line.replaceAll("{deep_research}", String(listing.deep_research_runs ?? "")),
  );
}
