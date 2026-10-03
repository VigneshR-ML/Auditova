import { WorkspacePlatformPage } from "@/app/_components/workspace-platform-page";
import { workspaceTabFromQuery } from "@/app/_components/workspace-route";

export default async function WorkspaceCampaignListPage({
  params,
  searchParams,
}: {
  params: Promise<{ case: string; report: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [{ case: caseId, report: reportId }, query] = await Promise.all([params, searchParams]);

  return (
    <WorkspacePlatformPage
      caseId={caseId}
      reportId={reportId}
      tab={workspaceTabFromQuery(query)}
    />
  );
}
