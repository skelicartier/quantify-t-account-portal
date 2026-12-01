import type { CSSProperties, ReactNode } from "react";

type SummaryItem = {
  label: string;
  value: ReactNode;
  /** Two cells wide: for a value that is long by nature, such as an email address. */
  wide?: boolean;
};

/**
 * A record's facts in one bordered strip: name and value, cell by cell. Words rather than
 * figures (a plan, a status, a date); `StatGrid` is the strip for numbers.
 */
export function SummaryList({ label, items }: { label: string; items: readonly SummaryItem[] }) {
  return (
    // One row of cells on a wide screen, however many facts there are; fewer per row below.
    <dl
      className="summary-list"
      aria-label={label}
      style={
        {
          "--summary-columns": items.reduce((sum, item) => sum + (item.wide ? 2 : 1), 0),
        } as CSSProperties
      }
    >
      {items.map((item) => (
        <div
          key={item.label}
          className={
            item.wide ? "summary-list__item summary-list__item--wide" : "summary-list__item"
          }
        >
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
