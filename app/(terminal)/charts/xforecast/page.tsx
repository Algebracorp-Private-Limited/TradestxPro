import { WorkspacePage, workspaceMetadata } from "@/components/chart/suite/workspace-page";

export const metadata = workspaceMetadata("xforecast");

export default function Page() {
  return <WorkspacePage id="xforecast" />;
}
