"use client";

import type { MouseEvent, ReactNode } from "react";

const INTERACTIVE =
  "a, button, input, select, textarea, label, summary, details, form, [role=button]";

/**
 * Makes a table row open its record when it is pressed anywhere, not only on its link.
 *
 * The row's own link stays the real control: keyboard users tab to it, screen readers name
 * it, and a press on the row simply clicks it, so the page change shows the console's
 * spinner like any other link. A press on another control in the row (Approve, Revoke), a
 * press that selects text, and a modified press are left alone.
 */
export function RowLinkScope({ children }: { children: ReactNode }) {
  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(INTERACTIVE)) return;
    const row = target.closest("tbody tr");
    if (!row) return;
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection && selection.toString().length > 0) return;
    // The row's own link when it names one, otherwise its first link.
    const link =
      row.querySelector<HTMLAnchorElement>("a[data-row-link]") ??
      row.querySelector<HTMLAnchorElement>("a.row-link");
    link?.click();
  }
  return (
    <div className="row-link-scope" onClick={onClick}>
      {children}
    </div>
  );
}
