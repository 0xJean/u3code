import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useEffect, type MouseEvent } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { getClientSettings, updateClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import {
  buildCockpitSearch,
  resolveLinkedWorkItemId,
  useCockpitBridgeStore,
} from "~/state/cockpitBridgeStore";
import { setThreadDetailsItem, THREAD_DETAILS_ITEMS } from "../chat/threadDetailsItems";
import { CockpitPriorityDot } from "./CockpitPrimitives";

export interface ThreadWorkItemCompanionProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly onOpenTeamDetails?: (() => void) | undefined;
}

const TEAM_TASK_DETAILS_ITEM = THREAD_DETAILS_ITEMS.find((item) => item.id === "teamTask");

export function ThreadWorkItemCompanion({
  threadId,
  threadTitle,
  onOpenTeamDetails,
}: ThreadWorkItemCompanionProps) {
  const gt = useGT();
  const navigate = useNavigate();

  const status = useCockpitBridgeStore((state) => state.status);
  const overview = useCockpitBridgeStore((state) => state.overview);
  const selectedProjectId = useCockpitBridgeStore((state) => state.selectedProjectId);
  const threadWorkItemLinks = useCockpitBridgeStore((state) => state.threadWorkItemLinks);
  const pendingThreadWorkItem = useCockpitBridgeStore((state) => state.pendingThreadWorkItem);
  const consumePendingThreadWorkItemFor = useCockpitBridgeStore(
    (state) => state.consumePendingThreadWorkItemFor,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind a newly launched coding thread to its pending Team Hub work item from Cockpit or Sidebar.
  useEffect(() => {
    if (!pendingThreadWorkItem) return;
    consumePendingThreadWorkItemFor(threadId);
  }, [pendingThreadWorkItem, threadId, consumePendingThreadWorkItemFor]);

  if (!status?.connected) {
    return null;
  }

  const linkedWorkItemId = resolveLinkedWorkItemId({
    threadId,
    threadTitle,
    threadWorkItemLinks,
    overview,
  });
  const linkedCard = linkedWorkItemId
    ? (overview?.cards.find((card) => card.workItem.id === linkedWorkItemId) ?? null)
    : null;

  // Unlinked threads stay quiet in ChatHeader; "+ Link team task" lives natively in ThreadDetailsPanel.
  if (!linkedCard) {
    return null;
  }

  const stages = overview?.project?.workflowConfig.stages ?? [];
  const currentStageLabel =
    stages.find((stage) => stage.id === linkedCard.workItem.stage)?.label ??
    linkedCard.workItem.stage;
  const verifiedAcCount =
    linkedCard.checklistTotalCount > 0
      ? linkedCard.checklistVerifiedCount
      : linkedCard.workItem.checklistItems.filter((item) => item.verified).length;
  const totalAcCount =
    linkedCard.checklistTotalCount > 0
      ? linkedCard.checklistTotalCount
      : linkedCard.workItem.checklistItems.length;
  const allAcVerified = totalAcCount > 0 && verifiedAcCount === totalAcCount;
  const activeProjectId =
    linkedCard.workItem.projectId || selectedProjectId || overview?.project?.id;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || !onOpenTeamDetails) {
      void navigate({
        to: "/cockpit",
        search: buildCockpitSearch({
          section: "kanban",
          workItemId: linkedCard.workItem.id,
          ...(activeProjectId ? { projectId: activeProjectId } : {}),
        }),
      });
      return;
    }
    if (TEAM_TASK_DETAILS_ITEM) {
      const currentSettings = getClientSettings();
      if (currentSettings.threadDetailsItems.teamTask === false) {
        updateClientSettings({
          threadDetailsItems: setThreadDetailsItem(currentSettings, TEAM_TASK_DETAILS_ITEM, true),
        });
      }
    }
    onOpenTeamDetails();
  };

  return (
    <SharedTooltipTrigger
      label={gt("Open team task in right panel (⌘-click for Cockpit)")}
      render={
        <button
          aria-label={gt("Team Hub work item {code}: {title}", {
            code: linkedCard.workItem.code,
            title: linkedCard.workItem.title,
          })}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border/60 bg-card/70 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          type="button"
          onClick={handleClick}
        />
      }
    >
      <CockpitPriorityDot priority={linkedCard.workItem.priority} showLabel={false} />
      <span className="font-mono font-semibold tracking-tight text-foreground">
        {linkedCard.workItem.code}
      </span>
      <span className="max-w-24 truncate text-muted-foreground">{currentStageLabel}</span>
      {totalAcCount > 0 ? (
        <span
          className={cn(
            "rounded px-1 py-0.5 font-mono text-2xs leading-none tabular-nums",
            allAcVerified
              ? "bg-success/12 text-success-foreground"
              : "bg-muted/65 text-muted-foreground",
          )}
        >
          <T>
            AC <Var>{verifiedAcCount}</Var>/<Var>{totalAcCount}</Var>
          </T>
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}
