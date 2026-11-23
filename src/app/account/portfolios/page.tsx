import type { Metadata } from "next";

import {
  closePortfolio,
  createPortfolio,
  makePortfolioDefault,
  renamePortfolio,
} from "@/app/account/portfolios/actions";
import { AccessHoldPage } from "@/components/account/access-banner";
import { PortfolioAccounts } from "@/components/account/portfolio-accounts";
import { PageHeader } from "@/components/shell/page-header";
import { Callout } from "@/components/ui/callout";
import { getCurrentAccessHold } from "@/lib/dal/access";
import { requireSatisfiedAssurance } from "@/lib/dal/assurance-guard";
import { getPortfolios } from "@/lib/dal/portfolios";

export const metadata: Metadata = { title: "Portfolios" };
export const dynamic = "force-dynamic";

export default async function PortfoliosPage() {
  // The passkey door is asked here, not only in the account layout: a client navigation
  // renders this page without the layout, and the layout's check does not run for it.
  await requireSatisfiedAssurance();
  const hold = await getCurrentAccessHold();
  if (hold) return <AccessHoldPage title="Portfolios" titleId="portfolios-heading" hold={hold} />;

  const view = await getPortfolios();
  if (view.status === "access") {
    return (
      <AccessHoldPage
        title="Portfolios"
        titleId="portfolios-heading"
        hold={view.access}
        withMessage
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Portfolios"
        titleId="portfolios-heading"
        description="The books your trades are recorded against."
      />
      <div className="page-content">
        {view.status === "unavailable" && (
          <Callout tone="danger" role="alert" title="The account service could not be reached">
            Your portfolios are unchanged — this is a read that failed. Reload in a moment.
          </Callout>
        )}
        {view.status === "ready" && (
          <PortfolioAccounts
            portfolios={view.data.portfolios}
            maxPortfolios={view.data.max_portfolios}
            create={createPortfolio}
            rename={renamePortfolio}
            makeDefault={makePortfolioDefault}
            close={closePortfolio}
          />
        )}
      </div>
    </>
  );
}
