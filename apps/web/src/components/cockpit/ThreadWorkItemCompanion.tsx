import type { EnvironmentId, ThreadId, WorkItemDetail } from "@t3tools/contracts";
import {
  readWorkItemLifecycle,
  selectInjectedStandards,
  type ChecklistItem,
  type ProjectStandardDoc,
  type WorkItem,
} from "@u3code/hub-contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightIcon,
  BookOpenIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  Link2Icon,
  SendIcon,
  UnlinkIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import {
  buildCockpitSearch,
  resolveLinkedWorkItemId,
  useCockpitBridgeStore,
} from "~/state/cockpitBridgeStore";
import { teamHubEnvironment } from "~/state/teamHub";
import { useAtomCommand } from "~/state/use-atom-command";
import { CockpitHealthDot, CockpitPriorityDot } from "./CockpitPrimitives";
import { ThreadSyncPulseButton } from "./ThreadSyncPulseButton";
import { formatCockpitCommandError } from "./cockpitError";

const UNLINKED_WORK_ITEM_VALUE = "__unlinked__";

export interface ThreadWorkItemCompanionProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

function buildRulesAndSpecMarkdown(input: {
  readonly workItem: WorkItem;
  readonly stageLabel: string;
  readonly projectName?: string | null | undefined;
  readonly checklistItems: ReadonlyArray<ChecklistItem>;
  readonly standards: ReadonlyArray<ProjectStandardDoc>;
}): string {
  const sections: string[] = [];
  const metaParts = [
    `Stage: ${input.stageLabel}`,
    `Priority: ${input.workItem.priority.toUpperCase()}`,
    `Health: ${input.workItem.health}`,
  ];
  if (input.projectName) {
    metaParts.unshift(`Project: ${input.projectName}`);
  }
  sections.push(`# [${input.workItem.code}] ${input.workItem.title}\n${metaParts.join(" | ")}`);

  const spec = input.workItem.specMarkdown.trim();
  if (spec.length > 0) {
    sections.push(`## Spec\n${spec}`);
  }

  if (input.checklistItems.length > 0) {
    const checklistBody = input.checklistItems
      .map((item) => `- [${item.verified ? "x" : " "}] ${item.id}: ${item.text}`)
      .join("\n");
    sections.push(`## Acceptance Criteria\n${checklistBody}`);
  }

  if (input.standards.length > 0) {
    const rulesBody = input.standards
      .map((doc) => {
        const refs =
          doc.referenceUrls && doc.referenceUrls.length > 0
            ? `\nReferences: ${doc.referenceUrls.join(", ")}`
            : "";
        return `### [${doc.category}] ${doc.title}\n${doc.contentMarkdown.trim()}${refs}`;
      })
      .join("\n\n");
    sections.push(`## Active PRD / UI Design Rules\n${rulesBody}`);
  }

  return sections.join("\n\n");
}

export function ThreadWorkItemCompanion({
  environmentId,
  threadId,
  threadTitle,
}: ThreadWorkItemCompanionProps) {
  const gt = useGT();
  const navigate = useNavigate();

  const status = useCockpitBridgeStore((state) => state.status);
  const overview = useCockpitBridgeStore((state) => state.overview);
  const selectedWorkspaceId = useCockpitBridgeStore((state) => state.selectedWorkspaceId);
  const selectedProjectId = useCockpitBridgeStore((state) => state.selectedProjectId);
  const boardMessageCount = useCockpitBridgeStore((state) => state.boardMessageCount);
  const threadWorkItemLinks = useCockpitBridgeStore((state) => state.threadWorkItemLinks);
  const pendingThreadWorkItem = useCockpitBridgeStore((state) => state.pendingThreadWorkItem);
  const setSnapshot = useCockpitBridgeStore((state) => state.setSnapshot);
  const linkThreadToWorkItem = useCockpitBridgeStore((state) => state.linkThreadToWorkItem);
  const unlinkThread = useCockpitBridgeStore((state) => state.unlinkThread);
  const consumePendingThreadWorkItemFor = useCockpitBridgeStore(
    (state) => state.consumePendingThreadWorkItemFor,
  );

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [advancingStage, setAdvancingStage] = useState(false);
  const [savingChecklistId, setSavingChecklistId] = useState<string | null>(null);
  const [boardNote, setBoardNote] = useState("");
  const [postingBoardNote, setPostingBoardNote] = useState(false);

  const detailRequestSeqRef = useRef(0);

  const fetchOverview = useAtomCommand(teamHubEnvironment.getOverview, { reportFailure: false });
  const fetchWorkItemDetail = useAtomCommand(teamHubEnvironment.getWorkItemDetail, {
    reportFailure: false,
  });
  const updateWorkItem = useAtomCommand(teamHubEnvironment.updateWorkItem, {
    reportFailure: false,
  });
  const postBoardMessage = useAtomCommand(teamHubEnvironment.postBoardMessage, {
    reportFailure: false,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind a newly launched coding thread to its pending Team Hub work item from Cockpit or Sidebar.
  useEffect(() => {
    if (!pendingThreadWorkItem) return;
    consumePendingThreadWorkItemFor(threadId);
  }, [pendingThreadWorkItem, threadId, consumePendingThreadWorkItemFor]);

  if (!status?.connected) {
    return (
      <ThreadSyncPulseButton
        environmentId={environmentId}
        threadId={threadId}
        threadTitle={threadTitle}
      />
    );
  }

  const activeWorkspaceId =
    selectedWorkspaceId || overview?.workspaceId || status.me?.workspaces[0]?.id || "";
  const activeProjectId = selectedProjectId || overview?.project?.id || "";

  const linkedWorkItemId = resolveLinkedWorkItemId({
    threadId,
    threadTitle,
    threadWorkItemLinks,
    overview,
  });
  const linkedCard = linkedWorkItemId
    ? (overview?.cards.find((card) => card.workItem.id === linkedWorkItemId) ?? null)
    : null;
  const activeDetail =
    detail !== null && linkedCard !== null && detail.workItem.id === linkedCard.workItem.id
      ? detail
      : null;

  const stages = overview?.project?.workflowConfig.stages ?? [];
  const currentStageIndex = linkedCard
    ? stages.findIndex((stage) => stage.id === linkedCard.workItem.stage)
    : -1;
  const currentStageLabel = linkedCard
    ? (stages[currentStageIndex]?.label ?? linkedCard.workItem.stage)
    : "";
  const nextStage =
    currentStageIndex >= 0
      ? (stages.slice(currentStageIndex + 1).find((stage) => stage.category !== "cancelled") ??
        null)
      : null;

  const activeWorkItem = activeDetail?.workItem ?? linkedCard?.workItem ?? null;
  const lifecycle = activeWorkItem ? readWorkItemLifecycle(activeWorkItem) : null;
  const projectCycles = overview?.project?.workflowConfig.cycles ?? [];
  const projectMilestones = overview?.project?.workflowConfig.milestones ?? [];
  const linkedCycle = lifecycle?.cycleId
    ? (projectCycles.find((cycle) => cycle.id === lifecycle.cycleId) ?? null)
    : null;
  const linkedMilestone = lifecycle?.milestoneId
    ? (projectMilestones.find((milestone) => milestone.id === lifecycle.milestoneId) ?? null)
    : null;

  const checklistItems: ReadonlyArray<ChecklistItem> = activeWorkItem?.checklistItems ?? [];
  const verifiedAcCount = activeDetail
    ? checklistItems.filter((item) => item.verified).length
    : linkedCard && linkedCard.checklistTotalCount > 0
      ? linkedCard.checklistVerifiedCount
      : checklistItems.filter((item) => item.verified).length;
  const totalAcCount = activeDetail
    ? checklistItems.length
    : linkedCard && linkedCard.checklistTotalCount > 0
      ? linkedCard.checklistTotalCount
      : checklistItems.length;
  const acProgressPct = totalAcCount > 0 ? Math.round((verifiedAcCount / totalAcCount) * 100) : 0;
  const allAcVerified = totalAcCount > 0 && verifiedAcCount === totalAcCount;

  const activeStandards = selectInjectedStandards(
    overview?.project?.workflowConfig.standards,
    "landing_recap",
  );
  const hasExplicitLink = Object.hasOwn(threadWorkItemLinks, threadId);

  const refreshOverviewSnapshot = async () => {
    if (!activeWorkspaceId) return;
    const overviewRes = await fetchOverview({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      },
    });
    if (overviewRes._tag === "Success") {
      setSnapshot({ overview: overviewRes.value });
    }
  };

  const loadWorkItemDetail = async (workItemId: string) => {
    const requestSeq = detailRequestSeqRef.current + 1;
    detailRequestSeqRef.current = requestSeq;
    setLoadingDetail(true);
    const res = await fetchWorkItemDetail({
      environmentId,
      input: { workItemId },
    });
    if (detailRequestSeqRef.current !== requestSeq) return;
    setLoadingDetail(false);
    if (res._tag === "Success") {
      setDetail(res.value);
    }
  };

  const handlePopoverOpenChange = (nextOpen: boolean) => {
    setPopoverOpen(nextOpen);
    if (!nextOpen) return;
    if (!overview && activeWorkspaceId) {
      void refreshOverviewSnapshot();
    }
    if (linkedCard) {
      void loadWorkItemDetail(linkedCard.workItem.id);
    }
  };

  const handleSelectWorkItem = (nextValue: string | null) => {
    if (!nextValue || nextValue === UNLINKED_WORK_ITEM_VALUE) {
      unlinkThread(threadId);
      setDetail(null);
      return;
    }
    linkThreadToWorkItem(threadId, nextValue);
    void loadWorkItemDetail(nextValue);
  };

  const handleAdvanceStage = async () => {
    if (!linkedCard || !nextStage || advancingStage) return;
    setAdvancingStage(true);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: linkedCard.workItem.id,
        stage: nextStage.id,
      },
    });
    setAdvancingStage(false);
    if (res._tag === "Success") {
      const updatedWorkItem = res.value.workItem;
      setDetail((prev) =>
        prev && prev.workItem.id === updatedWorkItem.id
          ? { ...prev, workItem: updatedWorkItem }
          : prev,
      );
      toastManager.add({
        title: gt("Advanced {code} to {stage}", {
          code: linkedCard.workItem.code,
          stage: nextStage.label,
        }),
        type: "success",
      });
      await refreshOverviewSnapshot();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to advance work item stage.")),
        type: "error",
      });
    }
  };

  const handleToggleChecklistItem = async (itemId: string, nextVerified: boolean) => {
    if (!linkedCard || savingChecklistId !== null) return;
    const nextItems: ChecklistItem[] = checklistItems.map((item) =>
      item.id === itemId
        ? {
            ...item,
            verified: nextVerified,
            verifiedAt: nextVerified ? new Date().toISOString() : null,
          }
        : item,
    );
    setSavingChecklistId(itemId);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: linkedCard.workItem.id,
        checklistItems: nextItems,
      },
    });
    setSavingChecklistId(null);
    if (res._tag === "Success") {
      const updatedWorkItem = res.value.workItem;
      setDetail((prev) =>
        prev && prev.workItem.id === updatedWorkItem.id
          ? { ...prev, workItem: updatedWorkItem }
          : prev,
      );
      await refreshOverviewSnapshot();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to update acceptance criteria.")),
        type: "error",
      });
    }
  };

  const handleCopyRulesAndSpec = async () => {
    if (!activeWorkItem) return;
    const text = buildRulesAndSpecMarkdown({
      workItem: activeWorkItem,
      stageLabel: currentStageLabel,
      projectName: overview?.project?.name,
      checklistItems,
      standards: activeStandards,
    });
    const copied = await copyTextToClipboard(text);
    toastManager.add({
      title: copied ? gt("Rules and spec copied to clipboard") : gt("Could not copy to clipboard"),
      type: copied ? "success" : "error",
    });
  };

  const handleViewRules = () => {
    setPopoverOpen(false);
    void navigate({
      to: "/cockpit",
      search: buildCockpitSearch({
        section: "docs_rules",
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      }),
    });
  };

  const handleOpenInCockpit = () => {
    setPopoverOpen(false);
    void navigate({
      to: "/cockpit",
      search: buildCockpitSearch({
        section: "kanban",
        ...(linkedCard ? { workItemId: linkedCard.workItem.id } : {}),
        ...(linkedCard?.workItem.projectId
          ? { projectId: linkedCard.workItem.projectId }
          : activeProjectId
            ? { projectId: activeProjectId }
            : {}),
      }),
    });
  };

  const handlePostBoardUpdate = async () => {
    const trimmed = boardNote.trim();
    if (!linkedCard || !activeWorkspaceId || !trimmed || postingBoardNote) return;
    const codePrefix = `[${linkedCard.workItem.code}]`;
    const body = trimmed.toUpperCase().startsWith(codePrefix.toUpperCase())
      ? trimmed
      : `${codePrefix} ${trimmed}`;

    setPostingBoardNote(true);
    const res = await postBoardMessage({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        projectId: linkedCard.workItem.projectId,
        body,
        workItemId: linkedCard.workItem.id,
        workItemCode: linkedCard.workItem.code,
      },
    });
    setPostingBoardNote(false);

    if (res._tag === "Success") {
      setBoardNote("");
      setSnapshot({ boardMessageCount: boardMessageCount + 1 });
      toastManager.add({
        title: gt("Update posted to Team Board"),
        type: "success",
      });
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to post Team Board update.")),
        type: "error",
      });
    }
  };

  const cards = overview?.cards ?? [];
  const selectValue = linkedCard ? linkedCard.workItem.id : UNLINKED_WORK_ITEM_VALUE;

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Popover open={popoverOpen} onOpenChange={handlePopoverOpenChange}>
        {linkedCard ? (
          <PopoverTrigger
            render={
              <button
                aria-label={gt("Team Hub work item {code}: {title}", {
                  code: linkedCard.workItem.code,
                  title: linkedCard.workItem.title,
                })}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border/60 bg-card/70 px-2 py-0.5 text-xs text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                type="button"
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
            <ChevronDownIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
          </PopoverTrigger>
        ) : (
          <PopoverTrigger
            render={
              <Button
                aria-label={gt("Link a Team Hub work item to this thread")}
                size="xs"
                variant="ghost-muted"
              >
                <Link2Icon />
                <span>
                  <T>Link Task</T>
                </span>
              </Button>
            }
          />
        )}

        <PopoverPopup align="end" keepMounted padding="none" side="bottom" width="lg">
          <div className="divide-y divide-border/55">
            <div className="space-y-2 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  <T>Linked Work Item</T>
                </span>
                {linkedCard && hasExplicitLink ? (
                  <Button
                    size="micro"
                    variant="ghost-muted"
                    onClick={() => handleSelectWorkItem(UNLINKED_WORK_ITEM_VALUE)}
                  >
                    <UnlinkIcon />
                    <span>
                      <T>Unlink</T>
                    </span>
                  </Button>
                ) : null}
              </div>

              <Select value={selectValue} onValueChange={handleSelectWorkItem}>
                <SelectTrigger aria-label={gt("Select Team Hub work item")} size="compact">
                  <SelectValue>
                    {linkedCard ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                        <span className="shrink-0 font-mono text-xs font-semibold">
                          {linkedCard.workItem.code}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {linkedCard.workItem.title}
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        <T>Select a work item to link...</T>
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={UNLINKED_WORK_ITEM_VALUE}>
                    <T>No linked work item</T>
                  </SelectItem>
                  {cards.map((card) => (
                    <SelectItem key={card.workItem.id} value={card.workItem.id}>
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 font-mono text-xs font-medium">
                          {card.workItem.code}
                        </span>
                        <span className="truncate">{card.workItem.title}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>

            {linkedCard && activeWorkItem ? (
              <>
                <div className="space-y-2.5 px-3.5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <CockpitPriorityDot priority={activeWorkItem.priority} />
                        <span className="font-mono text-2xs text-muted-foreground">
                          {activeWorkItem.code}
                        </span>
                        <CockpitHealthDot health={activeWorkItem.health} />
                      </div>
                      <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                        {activeWorkItem.title}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge size="sm" variant="secondary">
                      {currentStageLabel}
                    </Badge>
                    {lifecycle?.storyPoints !== null && lifecycle?.storyPoints !== undefined ? (
                      <Badge size="sm" variant="outline">
                        {gt("{points}pt", { points: lifecycle.storyPoints })}
                      </Badge>
                    ) : null}
                    {linkedCycle ? (
                      <Badge
                        size="sm"
                        variant={linkedCycle.status === "active" ? "success" : "outline"}
                      >
                        {linkedCycle.name}
                      </Badge>
                    ) : null}
                    {linkedMilestone ? (
                      <Badge size="sm" variant="info">
                        {linkedMilestone.name}
                      </Badge>
                    ) : null}
                  </div>

                  {nextStage ? (
                    <div className="pt-0.5">
                      <Button
                        disabled={advancingStage}
                        size="xs"
                        variant="outline"
                        onClick={() => void handleAdvanceStage()}
                      >
                        <span>
                          {advancingStage ? (
                            <T>Advancing...</T>
                          ) : (
                            <T>
                              Advance to <Var>{nextStage.label}</Var>
                            </T>
                          )}
                        </span>
                        <ArrowRightIcon />
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-2 px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <CheckSquareIcon aria-hidden className="size-3.5 text-muted-foreground" />
                      <span>
                        <T>Acceptance Criteria</T>
                      </span>
                    </div>
                    {totalAcCount > 0 ? (
                      <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                        {verifiedAcCount}/{totalAcCount}
                      </span>
                    ) : null}
                  </div>

                  {totalAcCount > 0 ? (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/65">
                      <div
                        className="h-full rounded-full bg-success transition-[width] duration-200"
                        style={{ width: `${acProgressPct}%` }}
                      />
                    </div>
                  ) : null}

                  {loadingDetail && checklistItems.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>Loading acceptance criteria...</T>
                    </p>
                  ) : checklistItems.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No acceptance criteria defined yet.</T>
                    </p>
                  ) : (
                    <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                      {checklistItems.map((item) => {
                        const checkboxId = `thread-companion-ac-${linkedCard.workItem.id}-${item.id}`;
                        return (
                          <label
                            key={item.id}
                            className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 text-xs transition-colors hover:bg-accent/40"
                            htmlFor={checkboxId}
                          >
                            <span className="mt-0.5 shrink-0">
                              <Checkbox
                                checked={item.verified}
                                disabled={savingChecklistId !== null}
                                id={checkboxId}
                                onCheckedChange={(checked) =>
                                  void handleToggleChecklistItem(item.id, checked === true)
                                }
                              />
                            </span>
                            <span className="min-w-0 flex-1 leading-snug">
                              <span className="mr-1.5 font-mono text-2xs text-muted-foreground">
                                {item.id}
                              </span>
                              <span
                                className={
                                  item.verified
                                    ? "text-muted-foreground line-through"
                                    : "text-foreground"
                                }
                              >
                                {item.text}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/55 bg-muted/20 px-2.5 py-2">
                    <div className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <BookOpenIcon aria-hidden className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {activeStandards.length > 0 ? (
                          gt(
                            "{count, plural, one {{count} PRD/UI rule active} other {{count} PRD/UI rules active}}",
                            { count: activeStandards.length },
                          )
                        ) : (
                          <T>No PRD/UI rules active</T>
                        )}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="micro"
                        variant="outline"
                        onClick={() => void handleCopyRulesAndSpec()}
                      >
                        <CopyIcon />
                        <span>
                          <T>Copy Rules &amp; Spec</T>
                        </span>
                      </Button>
                      <Button size="micro" variant="ghost-muted" onClick={handleViewRules}>
                        <span>
                          <T>View Rules</T>
                        </span>
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="px-3.5 py-2.5">
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handlePostBoardUpdate();
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <Input
                        aria-label={gt("Post quick update to Team Board")}
                        disabled={postingBoardNote}
                        placeholder={gt("Post quick update to Team Board...")}
                        size="compact"
                        value={boardNote}
                        onChange={(event) => setBoardNote(event.target.value)}
                      />
                    </div>
                    <Button
                      aria-label={gt("Post update")}
                      disabled={postingBoardNote || boardNote.trim().length === 0}
                      size="xs"
                      type="submit"
                      variant="outline"
                    >
                      <SendIcon />
                      <span>{postingBoardNote ? <T>Posting...</T> : <T>Post</T>}</span>
                    </Button>
                  </form>
                </div>

                <div className="flex items-center justify-between gap-2 bg-muted/20 px-3.5 py-2.5">
                  <ThreadSyncPulseButton
                    defaultWorkItemId={linkedCard.workItem.id}
                    environmentId={environmentId}
                    threadId={threadId}
                    threadTitle={threadTitle}
                    triggerVariant="outline"
                    onPublished={() => void refreshOverviewSnapshot()}
                  />
                  <Button size="xs" variant="ghost-muted" onClick={handleOpenInCockpit}>
                    <ExternalLinkIcon />
                    <span>
                      <T>Open in Cockpit</T>
                    </span>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-2.5 px-3.5 py-3">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {cards.length > 0 ? (
                    <T>
                      Link this coding thread to a Team Hub work item to track acceptance criteria,
                      design rules, and stage progress inline.
                    </T>
                  ) : (
                    <T>No active work items found in this Team Hub project yet.</T>
                  )}
                </p>
                <div className="flex items-center justify-end">
                  <Button size="xs" variant="ghost-muted" onClick={handleOpenInCockpit}>
                    <ExternalLinkIcon />
                    <span>
                      <T>Open in Cockpit</T>
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </PopoverPopup>
      </Popover>

      {!linkedCard ? (
        <ThreadSyncPulseButton
          environmentId={environmentId}
          threadId={threadId}
          threadTitle={threadTitle}
          onPublished={() => void refreshOverviewSnapshot()}
        />
      ) : null}
    </div>
  );
}
