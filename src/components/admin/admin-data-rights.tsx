import {
  AdminDataRightEditor,
  type DataRightEditAction,
} from "@/components/admin/admin-data-right-editor";
import { AdminGate } from "@/components/admin/admin-gate";
import { PageHeader } from "@/components/shell/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Timestamp } from "@/components/ui/timestamp";
import type { AdminDataRightsAccess } from "@/lib/admin/access";
import {
  DATA_RIGHTS_USES,
  type AccountApiAdminDataRights,
  type AccountApiDataRightsSource,
} from "@/lib/admin/account-api";
import { describeCell, describeSide, dataUseLabel, dataUseNote } from "@/lib/admin/data-rights";
import { formatNumber } from "@/lib/format";

type AdminDataRightsProps = {
  access: AdminDataRightsAccess;
  updateAction?: DataRightEditAction | undefined;
  now?: number | undefined;
};

const COLUMNS = [
  { key: "source", label: "Source" },
  ...DATA_RIGHTS_USES.map((use) => ({ key: use, label: dataUseLabel(use) })),
];

const HISTORY_COLUMNS = [
  { key: "when", label: "When" },
  { key: "who", label: "By" },
  { key: "source", label: "Source" },
  { key: "use", label: "Use" },
  { key: "before", label: "Before" },
  { key: "after", label: "After" },
  { key: "reason", label: "Reason" },
];

function SourceRow({ source }: { source: AccountApiDataRightsSource }) {
  return (
    <tr>
      <th scope="row">
        <span className="data-table__primary">{source.provider}</span>
        <span className="data-table__secondary">{source.terms}</span>
      </th>
      {DATA_RIGHTS_USES.map((use) => {
        const cell = describeCell(source.policy[use]);
        return (
          <td key={use}>
            <span className={cell.changed ? "data-table__primary" : undefined}>{cell.primary}</span>
            <span className="data-table__secondary">{cell.secondary}</span>
          </td>
        );
      })}
    </tr>
  );
}

function History({
  document,
  now,
}: {
  document: AccountApiAdminDataRights;
  now?: number | undefined;
}) {
  const names = new Map(document.sources.map((source) => [source.id, source.provider]));
  if (!document.history_available) {
    return (
      <Callout tone="attention" role="status" compact title="The trail could not be read">
        The policy above is as it stands; the changes that led to it could not be read just now.
      </Callout>
    );
  }
  return (
    <DataTable
      columns={HISTORY_COLUMNS}
      caption="Data policy changes"
      minWidth={860}
      isEmpty={document.history.length === 0}
      empty={<p className="quiet">No change has been made: every source is on its own terms.</p>}
    >
      {document.history.map((change) => (
        <tr key={change.id}>
          <td>
            <Timestamp value={change.occurred_at} now={now} fallback="Unknown" />
          </td>
          <td>{change.actor_email ?? "Unknown"}</td>
          <td>{names.get(change.source_id) ?? change.source_id}</td>
          <td>{dataUseLabel(change.use)}</td>
          <td>{describeSide(change.before)}</td>
          <td>
            <span className="data-table__primary">{describeSide(change.after)}</span>
            {change.beyond_terms && (
              <span className="data-table__secondary">Beyond the source&rsquo;s terms</span>
            )}
            <span className="data-table__secondary">
              {`${formatNumber(change.affected_accounts)} ${change.affected_accounts === 1 ? "account" : "accounts"} reached`}
            </span>
          </td>
          <td>{change.reason || <span className="quiet">None given</span>}</td>
        </tr>
      ))}
    </DataTable>
  );
}

/**
 * The Owner's data policy: every data source the terminal reads, what its own terms allow for
 * display, export and AI use, and where the Owner has changed that and for whom; then the
 * editor and the trail of changes.
 *
 * Each source's terms are the desktop's own licence profiles, as the service serves them; the
 * terms stay the default. Owners and Admins read the page; only the Owner is offered the editor.
 */
export function AdminDataRights({ access, updateAction, now }: AdminDataRightsProps) {
  const authorized = access.status === "authorized" ? access : null;
  const document = authorized?.document ?? null;
  const changed = document
    ? document.sources.reduce(
        (count, source) =>
          count + DATA_RIGHTS_USES.filter((use) => source.policy[use].override !== null).length,
        0,
      )
    : 0;

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Data rights"
        titleId="admin-data-rights-heading"
        description="What each data source's own terms let the terminal show, export and send to an AI model, and where the Owner has changed that. The terms stay the default."
        meta={
          document?.generated_at ? (
            <Timestamp value={document.generated_at} now={now} prefix="Updated" />
          ) : undefined
        }
        actions={
          authorized?.canEdit && updateAction ? (
            <ButtonLink href="#admin-data-rights-edit" variant="primary">
              Change a source
            </ButtonLink>
          ) : undefined
        }
      />

      <div className="page-content">
        {access.status === "unavailable" ? (
          <Callout tone="danger" role="status" title="The data policy could not be read">
            The account service did not answer. Nothing was changed; reload to try again.
          </Callout>
        ) : (
          <AdminGate access={access} section="Data rights">
            {authorized && document && (
              <>
                {!authorized.canEdit && (
                  <Callout tone="neutral" role="status" compact title="Read only">
                    Only the Owner can change the data policy. Every source is shown as it stands.
                  </Callout>
                )}

                <Section
                  id="admin-data-rights-table"
                  title="Sources by use"
                  description={`${formatNumber(document.sources.length)} sources. ${
                    changed === 0
                      ? "Every use is on its source's own terms."
                      : `${formatNumber(changed)} ${changed === 1 ? "use is" : "uses are"} changed by the Owner; an export or AI use made under an allow says so.`
                  }`}
                >
                  <DataTable
                    columns={COLUMNS.map((column) =>
                      column.key === "source"
                        ? column
                        : {
                            ...column,
                            label: (
                              <>
                                {column.label}
                                <span className="data-table__secondary">
                                  {dataUseNote(column.key)}
                                </span>
                              </>
                            ),
                          },
                    )}
                    caption="Data sources by use"
                    minWidth={960}
                  >
                    {document.sources.map((source) => (
                      <SourceRow key={source.id} source={source} />
                    ))}
                  </DataTable>
                </Section>

                {authorized.canEdit && updateAction && (
                  <Section
                    id="admin-data-rights-edit"
                    title="Change a source"
                    description="One use of one source at a time, for your own account or for every account. The accounts it reaches are served it at their next refresh, within five minutes on a desktop."
                  >
                    <AdminDataRightEditor document={document} action={updateAction} />
                  </Section>
                )}

                <Section
                  id="admin-data-rights-history"
                  title="Changes"
                  description="Every change, newest first, with what it was before and after and who made it."
                >
                  <History document={document} now={now} />
                </Section>
              </>
            )}
          </AdminGate>
        )}
      </div>
    </>
  );
}
