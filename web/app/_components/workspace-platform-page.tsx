import { AuditovaPlatform } from "./auditova-platform";
import { workspaceRouteFromParts } from "./workspace-route";

/**
 * Server entry shared by every workspace depth so a link that carries only a
 * case, a case and a report, or a full campaign selection renders the same
 * durable workspace shell.
 */
export function WorkspacePlatformPage({
  caseId,
  reportId,
  campaignId,
  tab,
  runId,
}: {
  caseId?: string;
  reportId?: string;
  campaignId?: string;
  tab?: string | null;
  runId?: string | null;
}) {
  return (
    <AuditovaPlatform
      initialWorkspace={workspaceRouteFromParts({ caseId, reportId, campaignId, tab, runId })}
    />
  );
}
