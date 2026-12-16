import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FeaturePending } from "@/components/dashboard/feature-pending";
import { Card } from "@/components/ui/card";
import { PageHeader } from "./page-header";

/** A portal page whose capability isn't built yet: real frame, honest body. */
export function FeaturePage({
  title,
  description,
  icon,
  pendingTitle,
  pendingDescription,
  actions,
  children,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  pendingTitle: string;
  pendingDescription: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} description={description} actions={actions} />
      {children}
      <Card>
        <FeaturePending icon={icon} title={pendingTitle} description={pendingDescription} />
      </Card>
    </>
  );
}
