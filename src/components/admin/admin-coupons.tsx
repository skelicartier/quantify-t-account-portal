import Link from "@/components/ui/link";

import { AdminCouponForm } from "@/components/admin/admin-coupon-form";
import { AdminGate } from "@/components/admin/admin-gate";
import { PageHeader } from "@/components/shell/page-header";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminCouponsAccess } from "@/lib/admin/access";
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
import { formatNumber, pluralize } from "@/lib/format";

type CouponAction = (
  state: AdminCouponActionState,
  formData: FormData,
) => Promise<AdminCouponActionState>;

type AdminCouponsProps = {
  access: AdminCouponsAccess;
  now?: number | undefined;
  createAction: CouponAction;
};

const COLUMNS = [
  { key: "code", label: "Code" },
  { key: "discount", label: "Discount" },
  { key: "applies", label: "Plans" },
  { key: "duration", label: "Duration" },
  { key: "window", label: "Window" },
  { key: "used", label: "Used / limit", align: "end" as const },
  { key: "status", label: "Status" },
];

/** When a code can be used: from, until, both, or at any time. */
export function CouponWindow({
  coupon,
  now,
}: {
  coupon: Pick<AccountApiAdminCoupon, "starts_at" | "expires_at">;
  now?: number | undefined;
}) {
  if (!coupon.starts_at && !coupon.expires_at) return <span className="quiet">Any time</span>;
  return (
    <>
      <span className="data-table__primary">
        {coupon.starts_at ? (
          <Timestamp value={coupon.starts_at} now={now} mode="absolute" prefix="From" />
        ) : (
          "From now"
        )}
      </span>
      <span className="data-table__secondary">
        {coupon.expires_at ? (
          <Timestamp value={coupon.expires_at} now={now} mode="absolute" prefix="Until" />
        ) : (
          "No end"
        )}
      </span>
    </>
  );
}

function CouponRow({ coupon, now }: { coupon: AccountApiAdminCoupon; now?: number | undefined }) {
  return (
    <tr>
      <td>
        <Link
          href={`/admin/coupons/${encodeURIComponent(coupon.code)}`}
          className="row-link data-table__primary"
        >
          <code className="mono">{coupon.code}</code>
        </Link>
        {coupon.description && <span className="data-table__secondary">{coupon.description}</span>}
      </td>
      <td>
        <span className="data-table__primary">{couponDiscountLabel(coupon)}</span>
      </td>
      <td>
        <span className="data-table__primary">{couponPlansLabel(coupon.plans)}</span>
        <span className="data-table__secondary">{couponIntervalsLabel(coupon.intervals)}</span>
      </td>
      <td>{couponDurationLabel(coupon)}</td>
      <td>
        <CouponWindow coupon={coupon} now={now} />
      </td>
      <td className="data-table__num">
        <span className="data-table__primary num">{couponUsageLabel(coupon)}</span>
        {coupon.held > 0 && (
          <span className="data-table__secondary">
            {formatNumber(coupon.held)} held by checkouts in progress
          </span>
        )}
      </td>
      <td>
        <StatusPill
          value={coupon.status}
          label={couponStatusLabel(coupon.status)}
          tone={couponStatusTone(coupon.status)}
        />
        {coupon.terms_locked && <span className="data-table__secondary">Terms fixed</span>}
      </td>
    </tr>
  );
}

/**
 * The discount codes: every one, how far it has been used, and a form to make another.
 *
 * Owners and Admins read the list; only an Owner (`coupons:write`) is shown the form, and the
 * page says why to anyone else. A list that could not be read is said to be unreadable, never
 * shown as empty: "no codes" would be a claim about what customers can use.
 */
export function AdminCoupons({ access, now, createAction }: AdminCouponsProps) {
  const authorized = access.status === "authorized" ? access : null;
  const coupons = authorized?.coupons.coupons ?? [];
  const live = coupons.filter((coupon) => coupon.status === "active").length;

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Coupons"
        titleId="admin-coupons-heading"
        description="Discount codes customers can enter when they subscribe."
        meta={
          authorized ? (
            <>
              {`${pluralize(coupons.length, "code")} · ${formatNumber(live)} active`}
              {authorized.coupons.generated_at && (
                <>
                  {" · "}
                  <Timestamp value={authorized.coupons.generated_at} now={now} prefix="Read" />
                </>
              )}
            </>
          ) : undefined
        }
      />
      <div className="page-content">
        {access.status === "unavailable" ? (
          <Callout tone="danger" title="The discount codes could not be read" role="alert">
            Nothing has been changed. This is a read failure, not an empty list. Reload in a moment.
          </Callout>
        ) : (
          <AdminGate access={access} section="Coupons">
            {authorized && (
              <div className="board">
                <Section
                  eyebrow="Codes"
                  id="admin-coupons-list"
                  title="Discount codes"
                  description="Newest first."
                  note="A use counts once the subscription is authorised; a checkout in progress holds one for half an hour."
                >
                  <DataTable
                    rowLinks
                    columns={COLUMNS}
                    caption="Discount codes"
                    minWidth={1040}
                    isEmpty={coupons.length === 0}
                    empty={
                      <EmptyState
                        title="No discount codes yet."
                        description={
                          authorized.canWrite
                            ? "Create the first one below."
                            : "An Owner creates them."
                        }
                        compact
                      />
                    }
                  >
                    {coupons.map((coupon) => (
                      <CouponRow key={coupon.code} coupon={coupon} now={now} />
                    ))}
                  </DataTable>
                </Section>

                <Section
                  eyebrow="New"
                  id="admin-coupons-create"
                  title="New discount code"
                  description="Create the offer in the Razorpay Dashboard first, then the code that lets customers use it."
                >
                  {authorized.canWrite ? (
                    <Card eyebrow="Form" titleId="admin-coupons-create-card" title="Create a code">
                      <AdminCouponForm mode="create" action={createAction} />
                    </Card>
                  ) : (
                    <Card
                      eyebrow="Owner only"
                      titleId="admin-coupons-create-locked"
                      title="Creating codes needs the Owner role"
                      description="Your role can read every code and who used it. An Owner creates and changes them."
                    />
                  )}
                </Section>
              </div>
            )}
          </AdminGate>
        )}
      </div>
    </>
  );
}
