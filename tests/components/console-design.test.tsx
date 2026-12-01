import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PageHeader } from "@/components/shell/page-header";
import { ACCOUNT_LINKS, ADMIN_LINKS, groupLinks } from "@/components/shell/nav-links";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { DataTable } from "@/components/ui/data-table";
import { SectionLinks, SummaryList } from "@/components/ui/summary-list";
import { parseUserView } from "@/lib/search-params";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/users/abc",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

describe("the page header", () => {
  it("opens every page the same way: title, one line of purpose, the main action", () => {
    render(
      <PageHeader
        title="Users"
        description="Everyone with an account."
        actions={<button type="button">Export CSV</button>}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
    // The purpose is said, not hidden behind a disclosure.
    expect(screen.getByText("Everyone with an account.")).toBeVisible();
    expect(screen.queryByText("About")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeVisible();
  });

  it("draws the way back above a record, and the record's summary under it", () => {
    render(
      <PageHeader title="Sam Rivera" breadcrumbs={[{ href: "/admin/users", label: "Users" }]}>
        <SummaryList label="Account summary" items={[{ label: "Plan", value: "Desk" }]} />
      </PageHeader>,
    );
    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(trail).getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "/admin/users",
    );
    const summary = screen.getByLabelText("Account summary");
    expect(within(summary).getByText("Plan")).toBeVisible();
    expect(within(summary).getByText("Desk")).toBeVisible();
  });

  it("links a long page's sections in order", () => {
    render(
      <SectionLinks
        label="Sections"
        links={[
          { id: "a", label: "Billing" },
          { id: "b", label: "Support" },
        ]}
      />,
    );
    const links = within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["#a", "#b"]);
  });
});

describe("the grouped navigation", () => {
  it("puts every link in a titled group, a link without one joining the group before it", () => {
    expect(groupLinks(ADMIN_LINKS).map((group) => group.label)).toEqual([
      "Operations",
      "Customers",
      "Messaging",
      "Security",
      "Platform",
    ]);
    expect(groupLinks(ACCOUNT_LINKS).map((group) => group.label)).toEqual([
      "Your account",
      "Workspace",
      "Records",
    ]);
    const grouped = groupLinks([
      ...ADMIN_LINKS,
      { href: "/admin/later", label: "Later", icon: ADMIN_LINKS[0]!.icon },
    ]);
    expect(grouped.at(-1)!.links.at(-1)!.label).toBe("Later");
  });

  it("names each group and keeps the current page marked inside it", () => {
    render(
      <SidebarNav label="Administration sections" heading="Administration" links={ADMIN_LINKS} />,
    );
    const nav = screen.getByRole("navigation", { name: "Administration sections" });
    expect(within(nav).getByText("Customers")).toBeVisible();
    expect(within(nav).getByRole("link", { name: "Users" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("tables", () => {
  const columns = [
    { key: "name", label: "Name", sortable: true },
    { key: "note", label: "Note" },
  ];

  it("lets a sortable column order the table, and says which order is in force", () => {
    render(
      <DataTable
        caption="People"
        columns={columns}
        sort={{
          key: "name",
          direction: "desc",
          href: (key, direction) => `?sort=${direction === "desc" ? "-" : ""}${key}`,
        }}
      >
        <tr>
          <td>Ana</td>
          <td>-</td>
        </tr>
      </DataTable>,
    );
    const head = screen.getByRole("columnheader", { name: /name/i });
    expect(head).toHaveAttribute("aria-sort", "descending");
    expect(within(head).getByRole("link")).toHaveAttribute("href", "?sort=name");
    // A column that is not sortable is a plain head.
    expect(
      within(screen.getByRole("columnheader", { name: "Note" })).queryByRole("link"),
    ).toBeNull();
  });

  it("opens a row's record from a press anywhere on the row, but not from its other controls", async () => {
    const user = userEvent.setup();
    const opened = vi.fn((event: Event) => event.preventDefault());
    const approved = vi.fn();
    render(
      <DataTable caption="People" columns={columns} rowLinks>
        <tr>
          <td>
            <a className="row-link" href="#ana" onClick={(event) => opened(event.nativeEvent)}>
              Ana
            </a>
          </td>
          <td>
            <span>Waiting</span>
            <button type="button" onClick={approved}>
              Approve
            </button>
          </td>
        </tr>
      </DataTable>,
    );
    await user.click(screen.getByText("Waiting"));
    expect(opened).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(approved).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe("the directory's own filters", () => {
  it("keeps a known role, plan and column order and drops anything else", () => {
    expect(parseUserView({ role: "support", plan: "desk", sort: "-joined" })).toEqual({
      role: "support",
      plan: "desk",
      sort: "joined",
      direction: "desc",
    });
    expect(parseUserView({ role: "root", plan: "gold", sort: "password" })).toEqual({});
    // Not a value the service takes: Free is "none" now.
    expect(parseUserView({ role: "support_manager", plan: "free" })).toEqual({
      role: "support_manager",
    });
  });
});
