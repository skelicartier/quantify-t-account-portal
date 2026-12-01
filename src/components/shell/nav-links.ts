import {
  Activity,
  Bell,
  CreditCard,
  Database,
  Download,
  RadioTower,
  FileText,
  Gauge,
  KeyRound,
  KeySquare,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  MonitorSmartphone,
  Rocket,
  Scale,
  ScrollText,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sunrise,
  Tags,
  TicketPercent,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type NavLink = {
  href: string;
  label: string;
  icon: LucideIcon;
  /**
   * The group the link opens under in the side navigation ("Customers"). A link without one
   * joins the group of the link before it, so a new link added beside its neighbours lands in
   * their group.
   */
  group?: string;
  /** Marks the link current for nested routes (e.g. a user detail page under Users). */
  activePrefix?: string;
  /**
   * Opens the page as a document of its own rather than in place. The subscription page's
   * own response is the only one whose policy lets Razorpay's checkout run, and a page
   * reached in place keeps the policy of the document it started from.
   */
  fullLoad?: boolean;
  /**
   * Shown only to someone who holds this capability, as `me` reports it. For a section a
   * whole role is kept out of, such as discount codes, which Support never reads.
   */
  capability?: string;
};

export const ACCOUNT_LINKS: readonly NavLink[] = [
  { href: "/account", label: "Overview", icon: LayoutDashboard, group: "Your account" },
  { href: "/account/profile", label: "Profile", icon: UserRound },
  { href: "/account/subscription", label: "Subscription", icon: CreditCard, fullLoad: true },
  { href: "/account/download", label: "Download", icon: Download },
  { href: "/account/security", label: "Security", icon: ShieldCheck },
  { href: "/account/sessions", label: "Sessions", icon: MonitorSmartphone },
  { href: "/account/overnight", label: "Overnight", icon: Sunrise, group: "Workspace" },
  { href: "/account/portfolios", label: "Portfolios", icon: Wallet },
  { href: "/account/brokers", label: "Brokers", icon: Landmark },
  { href: "/account/preferences", label: "Preferences", icon: SlidersHorizontal },
  { href: "/account/activity", label: "Activity", icon: Activity, group: "Records" },
  { href: "/account/notifications", label: "Notifications", icon: Bell },
  { href: "/account/data", label: "Data", icon: Database },
];

export const ADMIN_LINKS: readonly NavLink[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, group: "Operations" },
  {
    href: "/admin/users",
    label: "Users",
    icon: Users,
    activePrefix: "/admin/users/",
    group: "Customers",
  },
  { href: "/admin/subscriptions", label: "Subscriptions", icon: Gauge },
  {
    href: "/admin/coupons",
    label: "Coupons",
    icon: TicketPercent,
    activePrefix: "/admin/coupons/",
    capability: "coupons:read",
  },
  { href: "/admin/plans", label: "Plans", icon: Tags },
  { href: "/admin/support", label: "Support", icon: LifeBuoy, activePrefix: "/admin/support/" },
  { href: "/admin/notifications", label: "Notifications", icon: Bell, group: "Messaging" },
  { href: "/admin/email", label: "Email", icon: Mail },
  { href: "/admin/access", label: "Access control", icon: UsersRound, group: "Security" },
  { href: "/admin/roles", label: "Roles", icon: UserCog },
  { href: "/admin/audit", label: "Audit", icon: ScrollText },
  { href: "/admin/reports", label: "Reports", icon: FileText },
  { href: "/admin/releases", label: "Releases", icon: Rocket, group: "Platform" },
  { href: "/admin/configuration", label: "Configuration", icon: Settings2 },
  { href: "/admin/secrets", label: "Provider keys", icon: KeySquare },
  { href: "/admin/credentials", label: "Platform credentials", icon: KeyRound },
  {
    href: "/admin/data-rights",
    label: "Data rights",
    icon: Scale,
    capability: "data-rights:read",
  },
  {
    href: "/admin/data-sources",
    label: "Data sources",
    icon: RadioTower,
    capability: "secrets:read",
  },
];

export type NavGroup = { label: string; links: readonly NavLink[] };

/** The links in their groups, in order: each group starts at a link that names one. */
export function groupLinks(links: readonly NavLink[]): readonly NavGroup[] {
  const groups: { label: string; links: NavLink[] }[] = [];
  for (const link of links) {
    const last = groups[groups.length - 1];
    if (link.group || !last) groups.push({ label: link.group ?? "", links: [link] });
    else last.links.push(link);
  }
  return groups;
}

/** The links this caller may see: every link without a capability, and those whose they hold. */
export function linksFor(
  links: readonly NavLink[],
  capabilities: readonly string[] = [],
): readonly NavLink[] {
  return links.filter((link) => !link.capability || capabilities.includes(link.capability));
}
