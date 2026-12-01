import type { ReactNode } from "react";

type SummaryItem = { label: string; value: ReactNode };

/**
 * A record's facts in one bordered strip: name and value, cell by cell. Words rather than
 * figures (a plan, a status, a date); `StatGrid` is the strip for numbers.
 */
export function SummaryList({ label, items }: { label: string; items: readonly SummaryItem[] }) {
  return (
    <dl className="summary-list" aria-label={label}>
      {items.map((item) => (
        <div key={item.label} className="summary-list__item">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type JumpLink = { id: string; label: string };

/**
 * The sections of a long page, in order, as links: where each one is, one press away. The
 * sections keep a fixed order, so the same place on every record holds the same thing.
 */
export function SectionLinks({ label, links }: { label: string; links: readonly JumpLink[] }) {
  return (
    <nav className="section-links" aria-label={label}>
      {links.map((link) => (
        <a key={link.id} href={`#${link.id}`}>
          {link.label}
        </a>
      ))}
    </nav>
  );
}
