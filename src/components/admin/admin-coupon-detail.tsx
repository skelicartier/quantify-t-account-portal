import { AdminCouponActive } from "@/components/admin/admin-coupon-active";
import { AdminCouponForm, type AdminCouponFormCoupon } from "@/components/admin/admin-coupon-form";
import { CouponWindow } from "@/components/admin/admin-coupons";
import { AdminGate } from "@/components/admin/admin-gate";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { ShortId } from "@/components/ui/short-id";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import { intervalLabel } from "@/lib/account/billing";
import type { AdminCouponDetailAccess } from "@/lib/admin/access";
import type { AccountApiAdminCoupon } from "@/lib/admin/account-api";
import {
  couponDiscountLabel,
  couponDurationLabel,
  couponIntervalsLabel,
  couponPlansLabel,
  couponStatusLabel,
  couponStatusTone,
  couponUsageLabel,
  type AdminCouponActionState,
} from "@/lib/admin/coupons";
import { planLabel } from "@/lib/admin/plan-catalogue";
import { formatNumber, pluralize } from "@/lib/format";

type CouponAction = (
  state: AdminCouponActionState,
  formData: FormData,
) => Promise<AdminCouponActionState>;

type AdminCouponDetailProps = {
  access: AdminCouponDetailAccess;
  now?: number | undefined;
  updateAction: CouponAction;
  setActiveAction: CouponAction;
};

const REDEMPTION_COLUMNS = [
  { key: "account", label: "Account" },
  { key: "plan", label: "Plan" },
  { key: "when", label: "Redeemed" },
  { key: "subscription", label: "Razorpay subscription" },
];

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function Terms({ coupon, now }: { coupon: AccountApiAdminCoupon; now?: number | undefined }) {
  return (
    <Card eyebrow="Discount" titleId="admin-coupon-terms-card" title="What it takes off, for whom">
      <KeyValue columns={2}>
        <KeyValueRow label="Discount">{couponDiscountLabel(coupon)}</KeyValueRow>
        <KeyValueRow label="Duration">{couponDurationLabel(coupon)}</KeyValueRow>
        <KeyValueRow label="Plans">{couponPlansLabel(coupon.plans)}</KeyValueRow>
        <KeyValueRow label="Billing periods">{couponIntervalsLabel(coupon.intervals)}</KeyValueRow>
        <KeyValueRow label="Window">
          <CouponWindow coupon={coupon} now={now} />
        </KeyValueRow>
        <KeyValueRow label="Used / limit">
          <span className="num">{couponUsageLabel(coupon)}</span>
          {coupon.held > 0 && (
            <span className="data-table__secondary">
              {formatNumber(coupon.held)} held by checkouts in progress
            </span>
          )}
        </KeyValueRow>
        <KeyValueRow label="Uses per account">{formatNumber(coupon.max_per_account)}</KeyValueRow>
        <KeyValueRow label="Razorpay offer">
          <ShortId value={coupon.razorpay_offer_id} full />
        </KeyValueRow>
        <KeyValueRow label="Description">
          {coupon.description || <span className="quiet">None</span>}
        </KeyValueRow>
        <KeyValueRow label="Version">
          {formatNumber(coupon.version)}
          <span className="data-table__secondary">
            <Timestamp value={coupon.updated_at} now={now} prefix="Changed" fallback="" />
          </span>
        </KeyValueRow>
      </KeyValue>
    </Card>
  );
}

/** Only the fields the edit form shows are handed to the browser. */
function formCoupon(coupon: AccountApiAdminCoupon): AdminCouponFormCoupon {
  return {
    code: coupon.code,
    description: coupon.description,
    kind: coupon.kind,
    percent_off: coupon.percent_off,
    amount_off: coupon.amount_off,
    currency: coupon.currency,
    plans: coupon.plans,
    intervals: coupon.intervals,
    duration: coupon.duration,
    cycles: coupon.cycles,
    starts_at: coupon.starts_at,
    expires_at: coupon.expires_at,
    max_redemptions: coupon.max_redemptions,
    max_per_account: coupon.max_per_account,
    razorpay_offer_id: coupon.razorpay_offer_id,
    terms_locked: coupon.terms_locked,
    version: coupon.version,
  };
}

function NotFound({ code }: { code: string }) {
  return (
    <section className="card page-state" aria-labelledby="admin-coupon-not-found">
      <h2 id="admin-coupon-not-found">
        {code ? `There is no discount code called ${code}` : "That is not a discount code"}
      </h2>
      <p className="card__desc">The address may be mistyped, or the link may be out of date.</p>
      <div className="page-state__actions">
        <ButtonLink href="/admin/coupons">Return to coupons</ButtonLink>
      </div>
    </section>
  );
}

/**
 * One discount code: its terms, the check owed in Razorpay's Dashboard, the controls to
 * change it (Owner only), and every subscription taken out with it.
 */
export function AdminCouponDetail({
  access,
  now,
  updateAction,
  setActiveAction,
}: AdminCouponDetailProps) {
  const authorized = access.status === "authorized" ? access : null;
  const coupon = authorized?.detail.coupon ?? null;
  const redemptions = authorized?.detail.redemptions ?? [];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ href: "/admin/coupons", label: "Coupons" }]}
        title={coupon ? coupon.code : "Discount code"}
        titleId="admin-coupon-heading"
        description="A discount code's terms, the Razorpay offer behind it, and every subscription taken out with it."
        meta={
          coupon ? (
            <StatusPill
              value={coupon.status}
              label={couponStatusLabel(coupon.status)}
              tone={couponStatusTone(coupon.status)}
            />
          ) : undefined
        }
      />
      <div className="page-content">
        {access.status === "unavailable" ? (
          <Callout tone="danger" title="This discount code could not be read" role="alert">
            Nothing has been changed. Reload in a moment.
          </Callout>
        ) : access.status === "not-found" ? (
          <NotFound code={access.code} />
        ) : (
          <AdminGate access={access} section="Coupons">
            {authorized && coupon && (
              <div className="board">
                <Section eyebrow="Terms" id="admin-coupon-terms" title="Terms">
                  <div className="stack">
                    <Terms coupon={coupon} now={now} />
                    <Callout tone="attention" role="status" title="Check the offer in Razorpay">
                      {coupon.operator_check}
                    </Callout>
                    {coupon.terms_locked && (
                      <Callout role="status" title="These terms are fixed">
                        This code has been used in a checkout, so its discount, duration and
                        Razorpay offer can no longer change. Its plans, dates and limits still can.
                      </Callout>
                    )}
                  </div>
                </Section>

                <Section
                  eyebrow="Edit"
                  id="admin-coupon-change"
                  title="Change this code"
                  description="Changes need your passkey confirmed in the last few minutes."
                >
                  {authorized.canWrite ? (
                    <div className="stack">
                      <AdminCouponActive
                        code={coupon.code}
                        version={coupon.version}
                        active={coupon.active}
                        action={setActiveAction}
                      />
                      <Card eyebrow="Form" titleId="admin-coupon-edit-card" title="Edit">
                        <AdminCouponForm
                          mode="edit"
                          coupon={formCoupon(coupon)}
                          action={updateAction}
                        />
                      </Card>
                    </div>
                  ) : (
                    <Card
                      eyebrow="Owner only"
                      titleId="admin-coupon-change-locked"
                      title="Changing codes needs the Owner role"
                      description="Your role can read every code and who used it. An Owner creates, changes and turns them off."
                    />
                  )}
                </Section>

                <Section
                  eyebrow="Uses"
                  id="admin-coupon-redemptions"
                  title="Redemptions"
                  description={`${pluralize(redemptions.length, "subscription")} taken out with this code, newest first.`}
                >
                  <DataTable
                    columns={REDEMPTION_COLUMNS}
                    caption={`Redemptions of ${coupon.code}`}
                    minWidth={760}
                    isEmpty={redemptions.length === 0}
                    empty={<EmptyState title="Nobody has used this code yet." compact />}
                  >
                    {redemptions.map((redemption) => (
                      <tr key={redemption.id}>
                        <td>
                          {redemption.email ? (
                            <span className="data-table__primary">{redemption.email}</span>
                          ) : (
                            <span className="data-table__primary quiet">Erased account</span>
                          )}
                          {redemption.account_id && ACCOUNT_ID.test(redemption.account_id) && (
                            <span className="data-table__secondary">
                              <ShortId
                                value={redemption.account_id}
                                href={`/admin/users/${redemption.account_id}`}
                              />
                            </span>
                          )}
                        </td>
                        <td>
                          <span className="data-table__primary">
                            {`${planLabel(redemption.plan)}, ${intervalLabel(redemption.interval).toLowerCase()}`}
                          </span>
                          <span className="data-table__secondary">{redemption.currency}</span>
                        </td>
                        <td>
                          <Timestamp
                            value={redemption.redeemed_at}
                            now={now}
                            mode="both"
                            fallback="Not recorded"
                          />
                        </td>
                        <td>
                          <ShortId value={redemption.razorpay_subscription_id} full />
                        </td>
                      </tr>
                    ))}
                  </DataTable>
                </Section>
              </div>
            )}
          </AdminGate>
        )}
      </div>
    </>
  );
}
