import type { Metadata } from "next";

import { updateProfile } from "@/app/account/profile/actions";
import {
  confirmAddonCheckout,
  confirmCheckout,
  startAddonCheckout,
  startCheckout,
} from "@/app/account/subscription/actions";
import { WelcomeFlow, type WelcomeProfile } from "@/components/account/welcome-flow";
import { PageHeader } from "@/components/shell/page-header";
import { ACCESS_MESSAGES } from "@/lib/account/access";
import { parsePurchaseIntent } from "@/lib/account/commerce";
import { AccountApiUnavailableError } from "@/lib/admin/account-api";
import { AccountAccessHeldError, getCurrentAccessHold } from "@/lib/dal/access";
import { requireCurrentProfile } from "@/lib/dal/account";
import { getBilling, getPublicPricing } from "@/lib/dal/billing";
import { requireCurrentSubscription } from "@/lib/dal/subscription";
import type { AccountProfileDto } from "@/lib/dto/profile";

export const metadata: Metadata = { title: "Welcome" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The account's entitlements, or null when they cannot be read now: the page still sells.
 * Anything else (a redirect to sign in) is let through.
 */
async function readSubscription() {
  try {
    return await requireCurrentSubscription();
  } catch (error) {
    if (error instanceof AccountAccessHeldError || error instanceof AccountApiUnavailableError) {
      return null;
    }
    throw error;
  }
}

/** The basics the first step edits, and the rest of the profile, sent back as it is. */
function welcomeProfile(profile: AccountProfileDto): WelcomeProfile {
  return {
    profileVersion: profile.profileVersion,
    firstName: profile.firstName,
    lastName: profile.lastName,
    company: profile.company,
    occupation: profile.occupation,
    country: profile.country,
    phone: profile.phone,
    kept: {
      displayName: profile.displayName,
      website: profile.website,
      bio: profile.bio,
      experienceLevel: profile.experienceLevel,
      primaryWorkflow: profile.primaryWorkflow,
      interests: profile.interests,
      markets: profile.markets,
    },
  };
}

/**
 * The first run after sign-up, and where the website's Buy buttons land once the person has
 * signed in: `/account/welcome?plan=&interval=&currency=&addons=` (the sign-in pages keep the
 * parameters). It can be opened again at any time; Subscription does the same for later.
 */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const intent = parsePurchaseIntent(await searchParams);
  const profile = await requireCurrentProfile();
  const hold = await getCurrentAccessHold();
  // An account waiting for approval reads its plan and the prices, and can buy nothing yet.
  const [pricing, billing, subscription] = await Promise.all([
    getPublicPricing(),
    hold ? Promise.resolve(null) : getBilling(),
    hold ? Promise.resolve(null) : readSubscription(),
  ]);
  const ready = billing?.status === "ready" ? billing.data : null;
  const entitlements = subscription?.entitlements ?? null;

  return (
    <>
      <PageHeader
        title="Welcome to Quantify Terminal"
        titleId="welcome-heading"
        description="Set up your profile, choose a plan and add-ons, and get the desktop app."
      />
      <div className="page-content">
        <WelcomeFlow
          email={profile.email ?? ""}
          profile={welcomeProfile(profile)}
          updateProfile={updateProfile}
          pricing={pricing.status === "ready" ? pricing.data : null}
          billing={ready?.billing ?? null}
          offers={ready?.offers ?? []}
          addonOffers={ready?.addon_offers ?? []}
          intent={intent}
          access={entitlements?.access ?? null}
          trialEndsAt={entitlements?.trial_ends_at ?? null}
          held={hold ? ACCESS_MESSAGES[hold] : null}
          startCheckout={startCheckout}
          confirmCheckout={confirmCheckout}
          startAddonCheckout={startAddonCheckout}
          confirmAddonCheckout={confirmAddonCheckout}
        />
      </div>
    </>
  );
}
