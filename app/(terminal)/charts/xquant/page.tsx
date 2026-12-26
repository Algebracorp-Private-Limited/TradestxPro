import { WorkspacePage, workspaceMetadata } from "@/components/chart/suite/workspace-page";

export const metadata = workspaceMetadata("xquant");

export default function Page() {
  return <WorkspacePage id="xquant" />;
}
