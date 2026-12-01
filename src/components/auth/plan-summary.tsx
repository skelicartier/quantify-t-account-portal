import { Fragment } from "react";

import { planIntentSummaryParts, type PlanIntent } from "@/lib/auth/plan-intent";

const PRICING_PAGE = "https://www.quantifyterminal.com/pricing";

/**
 * The plan chosen on the website, said in one quiet line above the form under a small
 * label, with a way back to change it. Built only from fixed labels (see
 * `planIntentSummary`), so whatever was in the URL is never written onto the page.
 *
 * "Change" is drawn on the label row but comes after the plan in the reading order, so a
 * screen reader hears what was chosen before it is offered a way to change it.
 */
export function PlanSummary({
  intent,
  trial = null,
}: {
  intent: PlanIntent;
  /** Only when the price list says a trial starts on sign-up. */
  trial?: { days: number; plan: string | null } | null;
}) {
  return (
    <div className="auth-plan">
      <p className="auth-plan__label">Selected plan</p>
      <p className="auth-plan__value">
        {/* Each part stays whole; a narrow screen breaks the line between parts. */}
        {planIntentSummaryParts(intent, trial).map((part, index) => (
          <Fragment key={part}>
            {index > 0 && " · "}
            <span className="auth-plan__part">{part}</span>
          </Fragment>
        ))}
      </p>
      <a className="auth-plan__change" href={PRICING_PAGE} rel="noreferrer">
        Change<span className="sr-only"> plan</span>
      </a>
    </div>
  );
}
