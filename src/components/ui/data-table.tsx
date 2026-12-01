import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";

import Link from "@/components/ui/link";
import { RowLinkScope } from "@/components/ui/row-link-scope";

export type DataTableColumn = {
  key: string;
  label: ReactNode;
  align?: "start" | "end";
  width?: string;
  /** The column can order the table; `sort` on the table says how. */
  sortable?: boolean;
};

export type SortDirection = "asc" | "desc";

export type DataTableSort = {
  key: string;
  direction: SortDirection;
  /** The address that orders the table by a column, in a direction. */
  href: (key: string, direction: SortDirection) => string;
};

type DataTableProps = {
  caption: string;
  columns: readonly DataTableColumn[];
  /** When true the frame renders `empty` instead of an empty `<table>`. */
  isEmpty?: boolean;
  empty?: ReactNode;
  minWidth?: number;
  /**
   * Let the frame grow to its rows instead of capping and scrolling. For a table whose
   * length is fixed by the product (the nine entitlement features, say) the cap only ever
   * clips the last row.
   */
  scroll?: boolean;
  /** How the table is ordered, for columns marked `sortable`. */
  sort?: DataTableSort | undefined;
  /**
   * A press anywhere on a row opens its record: the row's `.row-link` (or `[data-row-link]`)
   * is clicked. The link stays the keyboard and screen-reader control.
   */
  rowLinks?: boolean;
  children: ReactNode;
};

function SortHeader({ column, sort }: { column: DataTableColumn; sort: DataTableSort }) {
  const active = sort.key === column.key;
  const next: SortDirection = active && sort.direction === "asc" ? "desc" : "asc";
  const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <Link
      className="data-table__sort"
      href={sort.href(column.key, active ? next : "asc")}
      data-sorted={active || undefined}
      scroll={false}
    >
      {column.label}
      <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
    </Link>
  );
}

/**
 * Bounded, scrollable table with a sticky header. Rows are plain `<tr>` children so
 * pages keep full control of cell content; the frame only owns the chrome. The frame is
 * a named, focusable region so keyboard users can scroll it.
 */
export function DataTable({
  caption,
  columns,
  isEmpty = false,
  empty,
  minWidth,
  scroll = true,
  sort,
  rowLinks = false,
  children,
}: DataTableProps) {
  if (isEmpty) return <>{empty ?? null}</>;
  const frame = (
    <div
      className={scroll ? "table-frame" : "table-frame table-frame--full"}
      role="region"
      aria-label={caption}
      tabIndex={0}
      data-row-links={rowLinks || undefined}
    >
      <table className="data-table" style={minWidth ? { minWidth } : undefined}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort && column.sortable && sort.key === column.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={column.align === "end" ? "data-table__num" : undefined}
                  style={column.width ? { width: column.width } : undefined}
                  aria-sort={
                    sorted ? (sort.direction === "asc" ? "ascending" : "descending") : undefined
                  }
                >
                  {sort && column.sortable ? (
                    <SortHeader column={column} sort={sort} />
                  ) : (
                    column.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
  return rowLinks ? <RowLinkScope>{frame}</RowLinkScope> : frame;
}

export function CategoryRow({ label, span }: { label: ReactNode; span: number }) {
  return (
    <tr className="data-table__category">
      <td colSpan={span}>{label}</td>
    </tr>
  );
}
