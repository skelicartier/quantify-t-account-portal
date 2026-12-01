import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import Link from "@/components/ui/link";

type Crumb = { href: string; label: string };

type PageHeaderProps = {
  /** Kept for callers; the side navigation names the section, so it is not drawn. */
  eyebrow?: ReactNode;
  title: ReactNode;
  titleId?: string;
  /** What the page is for, in one line under the title. */
  description?: ReactNode;
  /** The page's main action (or two), at the top right. */
  actions?: ReactNode;
  /** Inline readouts beside the title: a status pill, a count, the live indicator. */
  meta?: ReactNode;
  /**
   * The pages above a record ("Users"). Drawn on detail pages, so the way back is one press
   * away; the title under it closes the trail.
   */
  breadcrumbs?: readonly Crumb[];
  /** A summary of the record under the line of purpose: a user's plan, status and role. */
  children?: ReactNode;
};

/**
 * Every page opens the same way: where it sits (on a detail page), its title, one line saying
 * what it is for, and its main action at the top right. Titled sections follow underneath.
 */
export function PageHeader({
  title,
  titleId,
  description,
  actions,
  meta,
  breadcrumbs,
  children,
}: PageHeaderProps) {
  return (
    <header className="pagebar">
      <div className="pagebar__lead">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav className="pagebar__crumbs" aria-label="Breadcrumb">
            {breadcrumbs.map((crumb) => (
              <span key={crumb.href} className="pagebar__crumb">
                <Link href={crumb.href}>{crumb.label}</Link>
                <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
              </span>
            ))}
          </nav>
        )}
        <div className="pagebar__title-row">
          <h1 id={titleId} className="pagebar__title">
            {title}
          </h1>
          {meta && <div className="pagebar__meta">{meta}</div>}
        </div>
        {description && <p className="pagebar__desc">{description}</p>}
      </div>
      {actions && <div className="pagebar__actions">{actions}</div>}
      {children && <div className="pagebar__summary">{children}</div>}
    </header>
  );
}
