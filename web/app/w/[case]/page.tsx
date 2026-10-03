import { WorkspacePlatformPage } from "@/app/_components/workspace-platform-page";
import { workspaceTabFromQuery } from "@/app/_components/workspace-route";

export default async function WorkspaceCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ case: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [{ case: caseId }, query] = await Promise.all([params, searchParams]);

  return <WorkspacePlatformPage caseId={caseId} tab={workspaceTabFromQuery(query)} />;
}
