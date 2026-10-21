import { WorkspacePlatformPage } from "@/app/_components/workspace-platform-page";
import { workspaceTabFromQuery, workspaceRunFromQuery } from "@/app/_components/workspace-route";

export default async function WorkspaceCampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ case: string; report: string; campaign: string }>;
  searchParams: Promise<{ tab?: string | string[]; run?: string | string[] }>;
}) {
  const [{ case: caseId, report: reportId, campaign: campaignId }, query] = await Promise.all([
    params,
    searchParams,
  ]);

  return (
    <WorkspacePlatformPage
      caseId={caseId}
      reportId={reportId}
      campaignId={campaignId}
      tab={workspaceTabFromQuery(query)}
      runId={workspaceRunFromQuery(query)}
    />
  );
}
