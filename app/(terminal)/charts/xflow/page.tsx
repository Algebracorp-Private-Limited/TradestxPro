import { WorkspacePage, workspaceMetadata } from "@/components/chart/suite/workspace-page";

export const metadata = workspaceMetadata("xflow");

export default function Page() {
  return <WorkspacePage id="xflow" />;
}
