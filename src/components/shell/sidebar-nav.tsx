"use client";

import Link from "@/components/ui/link";
import { usePathname } from "next/navigation";

import { groupLinks, type NavLink } from "@/components/shell/nav-links";
import { usePendingPath } from "@/components/shell/pending-route";

type SidebarNavProps = {
  /** The landmark's name, for screen readers ("Account sections"). */
  label: string;
  /** The group's visible heading in the rail ("Account"). */
  heading: string;
  links: readonly NavLink[];
  collapsed?: boolean;
};

/**
 * One section of the side navigation: its heading, then its links in titled groups. The
 * current link is filled and marked on its leading edge.
 */
export function SidebarNav({ label, heading, links, collapsed = false }: SidebarNavProps) {
  const committed = usePathname();
  // The section a pressed link is opening, marked from the press rather than from the
  // moment its page starts to arrive.
  const pathname = usePendingPath() ?? committed;
  return (
    <nav className="rail__group" aria-label={label}>
      <p className="rail__group-label">{heading}</p>
      {groupLinks(links).map((group, index) => (
        <div key={`${group.label}-${index}`} className="rail__subgroup">
          {group.label && <p className="rail__subgroup-label">{group.label}</p>}
          <ul>
            {group.links.map(({ href, label: text, icon: Icon, activePrefix, fullLoad }) => {
              const current =
                pathname === href || (activePrefix ? pathname.startsWith(activePrefix) : false);
              // A plain anchor is a document load; the look is the same either way.
              const Anchor = fullLoad ? "a" : Link;
              return (
                <li key={href}>
                  <Anchor
                    href={href}
                    aria-current={current ? "page" : undefined}
                    title={collapsed ? text : undefined}
                  >
                    <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span className="rail__link-label">{text}</span>
                  </Anchor>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
