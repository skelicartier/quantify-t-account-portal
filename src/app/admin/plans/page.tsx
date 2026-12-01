import type { Metadata } from "next";

import {
  updateAddon,
  updateAdminPlan,
  updateListing,
  updatePlanModules,
  updateSignupApproval,
  updateTrialOnSignup,
} from "@/app/admin/plans/actions";
import { AdminPlans } from "@/components/admin/admin-plans";
import { getAdminPlansAccess } from "@/lib/admin/access";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Plans" };
export const dynamic = "force-dynamic";

export default async function AdminPlansPage() {
  const access = await getAdminPlansAccess();
  return (
    <AdminPlans
      access={access}
      updateAction={updateAdminPlan}
      signupApprovalAction={updateSignupApproval}
      trialOnSignupAction={updateTrialOnSignup}
      modulesAction={updatePlanModules}
      addonAction={updateAddon}
      listingAction={updateListing}
      now={requestNow()}
    />
  );
}
