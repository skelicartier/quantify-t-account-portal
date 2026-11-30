"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import { type SubscriptionListFilters, subscriptionFilterValues } from "@/lib/search-params";

/** How long typing must pause before the list is searched. */
export const SUBSCRIPTION_SEARCH_DELAY_MS = 350;

export function subscriptionsHref(filters: SubscriptionListFilters, limit?: number): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(subscriptionFilterValues(filters))) {
    if (value) params.set(name, value);
  }
  if (limit && limit !== 50) params.set("limit", String(limit));
  const query = params.toString();
  return query ? `/admin/subscriptions?${query}` : "/admin/subscriptions";
}

type Props = {
  filters: SubscriptionListFilters;
  limit: number;
  /** The server-rendered list; dimmed while a new search is in flight. */
  children: ReactNode;
};

type Choice<T extends string> = T | "";

/**
 * The search box and the filters. Typing searches after a short pause; a choice applies at
 * once. The router swaps in the new page underneath, so focus and the typed text survive.
 */
export function SubscriptionsDirectory({ filters, limit, children }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [query, setQuery] = useState(filters.q ?? "");
  const appliedQuery = filters.q ?? "";

  const apply = useCallback(
    (next: SubscriptionListFilters, mode: "push" | "replace" = "push") => {
      const href = subscriptionsHref(next, limit);
      startTransition(() => {
        if (mode === "push") router.push(href);
        else router.replace(href);
      });
    },
    [limit, router],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === appliedQuery) return undefined;
    const id = window.setTimeout(
      () => apply({ ...filters, q: trimmed || undefined }, "replace"),
      SUBSCRIPTION_SEARCH_DELAY_MS,
    );
    return () => window.clearTimeout(id);
  }, [apply, appliedQuery, filters, query]);

  const choose = <K extends keyof SubscriptionListFilters>(
    key: K,
    value: SubscriptionListFilters[K] | Choice<never>,
  ) => apply({ ...filters, q: query.trim() || undefined, [key]: value || undefined });

  const filtered = Object.values(subscriptionFilterValues(filters)).some(Boolean) || Boolean(query);

  return (
    <div className="directory">
      <form
        className="filter-bar"
        role="search"
        aria-busy={isPending}
        onSubmit={(event) => {
          event.preventDefault();
          apply({ ...filters, q: query.trim() || undefined });
        }}
      >
        <Field id="admin-subscriptions-q" label="Search">
          <Input
            id="admin-subscriptions-q"
            name="q"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Email, name or account ID"
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Field id="admin-subscriptions-plan" label="Plan">
          <Select
            id="admin-subscriptions-plan"
            value={filters.plan ?? ""}
            onChange={(event) =>
              choose("plan", event.target.value as SubscriptionListFilters["plan"])
            }
          >
            <option value="">All</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="desk">Desk</option>
            <option value="teams">Teams</option>
          </Select>
        </Field>
        <Field id="admin-subscriptions-source" label="Plan from">
          <Select
            id="admin-subscriptions-source"
            value={filters.source ?? ""}
            onChange={(event) =>
              choose("source", event.target.value as SubscriptionListFilters["source"])
            }
          >
            <option value="">All</option>
            <option value="owner">Owner: all access</option>
            <option value="paid">Paid</option>
            <option value="staff">Set by staff</option>
            <option value="trial">Trial</option>
            <option value="free">Free</option>
          </Select>
        </Field>
        <Field id="admin-subscriptions-status" label="Status">
          <Select
            id="admin-subscriptions-status"
            value={filters.status ?? ""}
            onChange={(event) =>
              choose("status", event.target.value as SubscriptionListFilters["status"])
            }
          >
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </Field>
        <Checkbox
          id="admin-subscriptions-past-due"
          label="Past due"
          checked={Boolean(filters.past_due)}
          onChange={(event) => choose("past_due", event.target.checked || undefined)}
        />
        <Checkbox
          id="admin-subscriptions-trial-ending"
          label="Trial ends within 7 days"
          checked={Boolean(filters.trial_ending)}
          onChange={(event) => choose("trial_ending", event.target.checked || undefined)}
        />
        <Checkbox
          id="admin-subscriptions-over"
          label="Over 80% of an allowance"
          checked={Boolean(filters.over_allowance)}
          onChange={(event) => choose("over_allowance", event.target.checked || undefined)}
        />
        <div className="inline-actions">
          <Button type="submit" variant="primary">
            <Search size={14} aria-hidden="true" />
            Apply
          </Button>
          {filtered && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setQuery("");
                apply({});
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </form>
      <div className="search-progress" hidden={!isPending} role="status" aria-live="polite">
        <span className="sr-only">Searching accounts…</span>
      </div>
      <div className={isPending ? "is-pending" : undefined} aria-busy={isPending}>
        {children}
      </div>
    </div>
  );
}
