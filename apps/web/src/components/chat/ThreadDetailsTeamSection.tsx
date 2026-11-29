import type { EnvironmentId, TeamBoardMessage, ThreadId, WorkItemDetail } from "@t3tools/contracts";
import {
  buildLifecycleAttributesPatch,
  isPrototypeSkipped,
  isWorkItemCancelledStage,
  isWorkItemClosedStage,
  readWorkItemLifecycle,
  resolveNextWorkflowStage,
  resolveReopenStageId,
  selectInjectedStandards,
  type ChecklistItem,
  type ProjectStandardDoc,
} from "@u3code/hub-contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightIcon,
  BanIcon,
  BookOpenIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  Link2Icon,
  MessageSquareIcon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  ShieldCheckIcon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ComposerThreadTarget } from "../../composerDraftStore";
import { readComposerDraftPrompt, useComposerDraftStore } from "../../composerDraftStore";
import { cn } from "../../lib/utils";
import {
  buildCockpitSearch,
  resolveLinkedWorkItemId,
  useCockpitBridgeStore,
} from "../../state/cockpitBridgeStore";
import { teamHubEnvironment } from "../../state/teamHub";
import { useAtomCommand } from "../../state/use-atom-command";
import { CockpitHealthDot, CockpitPriorityDot } from "../cockpit/CockpitPrimitives";
import { ThreadSyncPulseButton } from "../cockpit/ThreadSyncPulseButton";
import { formatCockpitCommandError } from "../cockpit/cockpitError";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";
import {
  appendPromptSnippet,
  buildRuleInjectionSnippet,
  computeThreadTeamDueStatus,
  evaluateWorkItemGates,
  filterWorkItemBoardMessages,
  summarizePrGuardrails,
} from "./threadDetailsTeam.logic";

export interface ThreadDetailsTeamSectionProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly onComposerFocusRequest: () => void;
  readonly compact: boolean;
}

const UNLINKED_VALUE = "__unlinked__";

export function ThreadDetailsTeamSection({
  environmentId,
  threadId,
  threadTitle,
  composerDraftTarget,
  onComposerFocusRequest,
  compact,
}: ThreadDetailsTeamSectionProps) {
  const gt = useGT();
  const navigate = useNavigate();

  const status = useCockpitBridgeStore((state) => state.status);
  const overview = useCockpitBridgeStore((state) => state.overview);
  const selectedWorkspaceId = useCockpitBridgeStore((state) => state.selectedWorkspaceId);
  const selectedProjectId = useCockpitBridgeStore((state) => state.selectedProjectId);
  const boardMessageCount = useCockpitBridgeStore((state) => state.boardMessageCount);
  const threadWorkItemLinks = useCockpitBridgeStore((state) => state.threadWorkItemLinks);
  const setSnapshot = useCockpitBridgeStore((state) => state.setSnapshot);
  const linkThreadToWorkItem = useCockpitBridgeStore((state) => state.linkThreadToWorkItem);
  const unlinkThread = useCockpitBridgeStore((state) => state.unlinkThread);

  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState("");
  const [creatingTask, setCreatingTask] = useState(false);
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [savingStage, setSavingStage] = useState(false);
  const [savingChecklistId, setSavingChecklistId] = useState<string | null>(null);
  const [savingGateKey, setSavingGateKey] = useState<string | null>(null);

  const [acExpanded, setAcExpanded] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [gatesExpanded, setGatesExpanded] = useState(false);
  const [boardExpanded, setBoardExpanded] = useState(false);
  const [boardMessages, setBoardMessages] = useState<ReadonlyArray<TeamBoardMessage>>([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardNote, setBoardNote] = useState("");
  const [postingBoardNote, setPostingBoardNote] = useState(false);

  const detailSeqRef = useRef(0);
  const boardSeqRef = useRef(0);

  const fetchOverview = useAtomCommand(teamHubEnvironment.getOverview, { reportFailure: false });
  const fetchWorkItemDetail = useAtomCommand(teamHubEnvironment.getWorkItemDetail, {
    reportFailure: false,
  });
  const createWorkItem = useAtomCommand(teamHubEnvironment.createWorkItem, {
    reportFailure: false,
  });
  const updateWorkItem = useAtomCommand(teamHubEnvironment.updateWorkItem, {
    reportFailure: false,
  });
  const approveGate = useAtomCommand(teamHubEnvironment.approveGate, { reportFailure: false });
  const listBoardMessages = useAtomCommand(teamHubEnvironment.listBoardMessages, {
    reportFailure: false,
  });
  const postBoardMessage = useAtomCommand(teamHubEnvironment.postBoardMessage, {
    reportFailure: false,
  });

  const isConnected = status?.connected === true;
  const activeWorkspaceId =
    selectedWorkspaceId || overview?.workspaceId || status?.me?.workspaces[0]?.id || "";
  const activeProjectId = selectedProjectId || overview?.project?.id || "";

  const linkedWorkItemId = isConnected
    ? resolveLinkedWorkItemId({
        threadId,
        threadTitle,
        threadWorkItemLinks,
        overview,
      })
    : null;
  const linkedCard = linkedWorkItemId
    ? (overview?.cards.find((card) => card.workItem.id === linkedWorkItemId) ?? null)
    : null;
  const linkedCardId = linkedCard?.workItem.id ?? null;

  const activeDetail =
    detail !== null && linkedCardId !== null && detail.workItem.id === linkedCardId ? detail : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch full work item checklist/gates/PRs from Team Hub RPC when this thread binds to a linked task.
  useEffect(() => {
    if (!isConnected || compact || linkedCardId === null) return;
    const reqSeq = detailSeqRef.current + 1;
    detailSeqRef.current = reqSeq;
    void fetchWorkItemDetail({
      environmentId,
      input: { workItemId: linkedCardId },
    }).then((res) => {
      if (detailSeqRef.current !== reqSeq) return;
      if (res._tag === "Success") {
        setDetail(res.value);
      }
    });
  }, [compact, environmentId, fetchWorkItemDetail, isConnected, linkedCardId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Lazy-load Team Hub overview when connected and the store has not hydrated yet.
  useEffect(() => {
    if (!isConnected || overview !== null || !activeWorkspaceId) return;
    void fetchOverview({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      },
    }).then((res) => {
      if (res._tag === "Success") {
        setSnapshot({ overview: res.value });
      }
    });
  }, [
    activeProjectId,
    activeWorkspaceId,
    environmentId,
    fetchOverview,
    isConnected,
    overview,
    setSnapshot,
  ]);

  if (!isConnected) {
    return null;
  }

  const refreshOverviewSnapshot = async () => {
    if (!activeWorkspaceId) return;
    const res = await fetchOverview({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
      },
    });
    if (res._tag === "Success") {
      setSnapshot({ overview: res.value });
    }
  };

  const refreshDetailSnapshot = async (workItemId: string) => {
    const reqSeq = detailSeqRef.current + 1;
    detailSeqRef.current = reqSeq;
    const res = await fetchWorkItemDetail({
      environmentId,
      input: { workItemId },
    });
    if (detailSeqRef.current !== reqSeq) return;
    if (res._tag === "Success") {
      setDetail(res.value);
    }
  };

  const loadWorkItemBoardMessages = async () => {
    if (!activeWorkspaceId) return;
    const reqSeq = boardSeqRef.current + 1;
    boardSeqRef.current = reqSeq;
    setLoadingBoard(true);
    const res = await listBoardMessages({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        ...(activeProjectId ? { projectId: activeProjectId } : {}),
        limit: 40,
      },
    });
    if (boardSeqRef.current !== reqSeq) return;
    setLoadingBoard(false);
    if (res._tag === "Success") {
      setBoardMessages(res.value.messages);
    }
  };

  const stages = overview?.project?.workflowConfig.stages ?? [];
  const gates = overview?.project?.workflowConfig.gates ?? [];
  const projectCycles = overview?.project?.workflowConfig.cycles ?? [];
  const projectMilestones = overview?.project?.workflowConfig.milestones ?? [];
  const activeStandards = selectInjectedStandards(
    overview?.project?.workflowConfig.standards,
    "landing_recap",
  );

  const activeWorkItem = activeDetail?.workItem ?? linkedCard?.workItem ?? null;
  const activeApprovals = activeDetail?.gateApprovals ?? linkedCard?.gateApprovals ?? [];
  const activePrs = activeDetail?.changeRequests ?? linkedCard?.changeRequests ?? [];
  const lifecycle = activeWorkItem ? readWorkItemLifecycle(activeWorkItem) : null;

  const stageOptions = stages.some((s) => s.id === "cancelled" || s.category === "cancelled")
    ? stages
    : [
        ...stages,
        { id: "cancelled", label: gt("Cancelled / Closed"), category: "cancelled" as const },
      ];
  const currentStageLabel = activeWorkItem
    ? (stageOptions.find((stage) => stage.id === activeWorkItem.stage)?.label ??
      activeWorkItem.stage)
    : "";
  const skipPrototype =
    activeWorkItem && lifecycle
      ? isPrototypeSkipped(lifecycle, activeWorkItem.previewUrls.length)
      : false;
  const isCancelledStage = activeWorkItem
    ? isWorkItemCancelledStage(activeWorkItem.stage, stageOptions)
    : false;
  const isClosedStage = activeWorkItem
    ? isWorkItemClosedStage(activeWorkItem.stage, stageOptions)
    : false;
  const doneStage = stageOptions.find((s) => s.category === "done" || s.id === "done") ?? null;
  const nextStage =
    activeWorkItem && !isClosedStage
      ? resolveNextWorkflowStage({
          currentStageId: activeWorkItem.stage,
          stages: stageOptions,
          skipPrototype,
        })
      : null;

  const linkedCycle = lifecycle?.cycleId
    ? (projectCycles.find((cycle) => cycle.id === lifecycle.cycleId) ?? null)
    : null;
  const linkedMilestone = lifecycle?.milestoneId
    ? (projectMilestones.find((milestone) => milestone.id === lifecycle.milestoneId) ?? null)
    : null;
  const dueStatus = computeThreadTeamDueStatus({
    dueDate: lifecycle?.dueAt,
    cycleEndDate: linkedCycle?.endDate,
  });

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
  const allAcVerified = totalAcCount > 0 && verifiedAcCount === totalAcCount;

  const gateSummary = evaluateWorkItemGates(gates, activeApprovals);
  const prSummary = summarizePrGuardrails(activePrs);
  const hasExplicitLink = Object.hasOwn(threadWorkItemLinks, threadId);
  const recentBoardMessages = activeWorkItem
    ? filterWorkItemBoardMessages(boardMessages, activeWorkItem.id, activeWorkItem.code, 3)
    : [];

  const openCockpit = (
    section: "kanban" | "docs_rules" | "cycles" | "board" | "pr_reviews",
    workItemId?: string,
  ) => {
    void navigate({
      to: "/cockpit",
      search: buildCockpitSearch({
        section,
        ...(workItemId ? { workItemId } : {}),
        ...(activeWorkItem?.projectId
          ? { projectId: activeWorkItem.projectId }
          : activeProjectId
            ? { projectId: activeProjectId }
            : {}),
      }),
    });
  };

  const handleLinkWorkItem = (nextId: string) => {
    if (nextId === UNLINKED_VALUE) {
      unlinkThread(threadId);
      setDetail(null);
      setLinkPickerOpen(false);
      return;
    }
    linkThreadToWorkItem(threadId, nextId);
    setLinkPickerOpen(false);
    setLinkSearch("");
    void refreshDetailSnapshot(nextId);
  };

  const handleCreateFromThread = async () => {
    if (!activeProjectId || creatingTask) return;
    const cleanTitle = threadTitle.trim() || gt("Untitled coding task");
    setCreatingTask(true);
    const res = await createWorkItem({
      environmentId,
      input: {
        projectId: activeProjectId,
        title: cleanTitle,
        itemType: "feature",
        priority: "p2",
      },
    });
    setCreatingTask(false);
    if (res._tag === "Success") {
      const created = res.value.workItem;
      linkThreadToWorkItem(threadId, created.id);
      setLinkPickerOpen(false);
      setLinkSearch("");
      toastManager.add({
        title: gt("Created and linked {code}", { code: created.code }),
        type: "success",
      });
      await refreshOverviewSnapshot();
      await refreshDetailSnapshot(created.id);
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to create team task.")),
        type: "error",
      });
    }
  };

  const handleChangeStage = async (
    nextStageId: string | null,
    extraAttributes?: Record<string, unknown>,
    customToast?: string,
  ) => {
    if (!activeWorkItem || !nextStageId || nextStageId === activeWorkItem.stage || savingStage) {
      return;
    }
    setSavingStage(true);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: activeWorkItem.id,
        stage: nextStageId,
        ...(extraAttributes ? { attributes: extraAttributes } : {}),
      },
    });
    setSavingStage(false);
    if (res._tag === "Success") {
      const updated = res.value.workItem;
      const stageLabel = stageOptions.find((s) => s.id === updated.stage)?.label ?? updated.stage;
      setDetail((prev) =>
        prev && prev.workItem.id === updated.id ? { ...prev, workItem: updated } : prev,
      );
      toastManager.add({
        title:
          customToast ?? gt("Moved {code} to {stage}", { code: updated.code, stage: stageLabel }),
        type: "success",
      });
      await refreshOverviewSnapshot();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to update work item stage.")),
        type: "error",
      });
    }
  };

  const handleCloseOrReopen = async (mode: "done" | "cancelled" | "reopen") => {
    if (!activeWorkItem || savingStage) return;
    if (mode === "reopen") {
      const target = resolveReopenStageId({
        reopenStage: lifecycle?.reopenStage,
        stages: stageOptions,
      });
      await handleChangeStage(
        target,
        buildLifecycleAttributesPatch({ closedAt: null, closedReason: null, reopenStage: null }),
        gt("Reopened {code}", { code: activeWorkItem.code }),
      );
      return;
    }
    const target = mode === "done" ? (doneStage?.id ?? "done") : "cancelled";
    await handleChangeStage(
      target,
      buildLifecycleAttributesPatch({
        reopenStage: isClosedStage ? (lifecycle?.reopenStage ?? null) : activeWorkItem.stage,
        closedAt: new Date().toISOString(),
        ...(mode === "done" ? { closedReason: null } : {}),
      }),
      mode === "done"
        ? gt("Completed {code}", { code: activeWorkItem.code })
        : gt("Closed {code}", { code: activeWorkItem.code }),
    );
  };

  const handleToggleChecklistItem = async (itemId: string, nextVerified: boolean) => {
    if (!activeWorkItem || savingChecklistId !== null) return;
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
        workItemId: activeWorkItem.id,
        checklistItems: nextItems,
      },
    });
    setSavingChecklistId(null);
    if (res._tag === "Success") {
      const updated = res.value.workItem;
      setDetail((prev) =>
        prev && prev.workItem.id === updated.id ? { ...prev, workItem: updated } : prev,
      );
      await refreshOverviewSnapshot();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to update acceptance criteria.")),
        type: "error",
      });
    }
  };

  const handleGateDecision = async (gateKey: string, decision: "approved" | "rejected") => {
    if (!activeWorkItem || savingGateKey !== null) return;
    setSavingGateKey(gateKey);
    const res = await approveGate({
      environmentId,
      input: {
        targetType: "work_item",
        targetId: activeWorkItem.id,
        gateKey,
        status: decision,
      },
    });
    setSavingGateKey(null);
    if (res._tag === "Success") {
      toastManager.add({
        title:
          decision === "approved"
            ? gt("Approved gate {gate}", { gate: gateKey })
            : gt("Rejected gate {gate}", { gate: gateKey }),
        type: decision === "approved" ? "success" : "warning",
      });
      await Promise.all([refreshDetailSnapshot(activeWorkItem.id), refreshOverviewSnapshot()]);
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to update review gate.")),
        type: "error",
      });
    }
  };

  const handleInsertRuleToComposer = (doc: ProjectStandardDoc) => {
    const existing = readComposerDraftPrompt(composerDraftTarget) ?? "";
    const snippet = buildRuleInjectionSnippet(doc);
    useComposerDraftStore
      .getState()
      .setPrompt(composerDraftTarget, appendPromptSnippet(existing, snippet));
    onComposerFocusRequest();
    toastManager.add({
      title: gt('Inserted "{title}" into composer', { title: doc.title }),
      type: "success",
    });
  };

  const handleToggleBoard = () => {
    const next = !boardExpanded;
    setBoardExpanded(next);
    if (next) {
      void loadWorkItemBoardMessages();
    }
  };

  const handlePostBoardNote = async () => {
    const trimmed = boardNote.trim();
    if (!activeWorkItem || !activeWorkspaceId || !trimmed || postingBoardNote) return;
    const prefix = `[${activeWorkItem.code}]`;
    const body = trimmed.toUpperCase().startsWith(prefix.toUpperCase())
      ? trimmed
      : `${prefix} ${trimmed}`;

    setPostingBoardNote(true);
    const res = await postBoardMessage({
      environmentId,
      input: {
        workspaceId: activeWorkspaceId,
        projectId: activeWorkItem.projectId,
        body,
        workItemId: activeWorkItem.id,
        workItemCode: activeWorkItem.code,
      },
    });
    setPostingBoardNote(false);

    if (res._tag === "Success") {
      setBoardNote("");
      setSnapshot({ boardMessageCount: boardMessageCount + 1 });
      setBoardMessages((prev) => [res.value.message, ...prev]);
      toastManager.add({
        title: gt("Posted to Team Board"),
        type: "success",
      });
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to post Team Board update.")),
        type: "error",
      });
    }
  };

  const normalizedSearch = linkSearch.trim().toLowerCase();
  const filteredCards = (overview?.cards ?? []).filter((card) => {
    if (!normalizedSearch) return true;
    return (
      card.workItem.code.toLowerCase().includes(normalizedSearch) ||
      card.workItem.title.toLowerCase().includes(normalizedSearch)
    );
  });

  if (compact) {
    return (
      <ThreadDetailsSection
        headingId="thread-details-team-heading"
        title={gt("Team")}
        showHeading={false}
      >
        {activeWorkItem ? (
          <ThreadDetailsControl
            variant="ghost"
            size="sm"
            onClick={() => openCockpit("kanban", activeWorkItem.id)}
          >
            <CockpitPriorityDot priority={activeWorkItem.priority} showLabel={false} />
            <span className="shrink-0 font-mono text-xs font-semibold text-foreground">
              {activeWorkItem.code}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs text-muted-foreground",
                THREAD_DETAILS_PANEL_LABEL_CLASS,
              )}
            >
              {currentStageLabel}
            </span>
            {totalAcCount > 0 ? (
              <span
                className={cn(
                  "shrink-0 font-mono text-2xs tabular-nums",
                  allAcVerified ? "text-success-foreground" : "text-muted-foreground",
                )}
              >
                {verifiedAcCount}/{totalAcCount}
              </span>
            ) : null}
          </ThreadDetailsControl>
        ) : (
          <ThreadDetailsControl
            variant="ghost"
            size="sm"
            tone="muted"
            onClick={() => openCockpit("kanban")}
          >
            <Link2Icon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              <T>Link team task</T>
            </span>
          </ThreadDetailsControl>
        )}
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-team-heading"
      title={gt("Team")}
      actions={
        <SharedTooltipTrigger
          label={gt("Open Team Cockpit")}
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt("Open Team Cockpit")}
              onClick={() => openCockpit("kanban", activeWorkItem?.id)}
            />
          }
        >
          <ExternalLinkIcon aria-hidden />
        </SharedTooltipTrigger>
      }
    >
      <div className="flex flex-col gap-1">
        {!activeWorkItem ? (
          <Popover open={linkPickerOpen} onOpenChange={setLinkPickerOpen}>
            <PopoverTrigger
              render={
                <ThreadDetailsControl
                  variant="ghost"
                  size="sm"
                  tone="primary"
                  aria-label={gt("Link a team work item to this thread")}
                />
              }
            >
              <PlusIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
              <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                <T>Link team task</T>
              </span>
            </PopoverTrigger>
            <PopoverPopup align="end" side="left" width="sm" padding="none">
              <div className="flex flex-col divide-y divide-border/55">
                <div className="p-2.5">
                  <Input
                    aria-label={gt("Search team work items")}
                    placeholder={gt("Search work items...")}
                    size="sm"
                    value={linkSearch}
                    onChange={(event) => setLinkSearch(event.target.value)}
                  />
                </div>
                <div className="max-h-52 space-y-0.5 overflow-y-auto p-1.5">
                  {filteredCards.length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                      <T>No matching work items in this project.</T>
                    </p>
                  ) : (
                    filteredCards.slice(0, 15).map((card) => (
                      <button
                        key={card.workItem.id}
                        type="button"
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => handleLinkWorkItem(card.workItem.id)}
                      >
                        <CockpitPriorityDot priority={card.workItem.priority} showLabel={false} />
                        <span className="shrink-0 font-mono text-2xs font-semibold text-foreground">
                          {card.workItem.code}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {card.workItem.title}
                        </span>
                      </button>
                    ))
                  )}
                </div>
                {activeProjectId ? (
                  <div className="p-2">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={creatingTask}
                      className="w-full justify-start"
                      onClick={() => void handleCreateFromThread()}
                    >
                      <PlusIcon aria-hidden />
                      <span className="truncate">
                        {creatingTask ? (
                          <T>Creating task...</T>
                        ) : (
                          <T>Create task from this thread</T>
                        )}
                      </span>
                    </Button>
                  </div>
                ) : null}
              </div>
            </PopoverPopup>
          </Popover>
        ) : (
          <>
            <div className="rounded-lg border border-border/55 bg-background/40 px-2.5 py-2">
              <div className="flex items-center gap-1.5">
                <CockpitPriorityDot priority={activeWorkItem.priority} showLabel={false} />
                <button
                  type="button"
                  className="shrink-0 cursor-pointer font-mono text-xs font-semibold tracking-tight text-foreground hover:text-primary focus-visible:outline-hidden focus-visible:underline"
                  onClick={() => openCockpit("kanban", activeWorkItem.id)}
                >
                  {activeWorkItem.code}
                </button>
                <CockpitHealthDot health={activeWorkItem.health} />
                {isCancelledStage ? (
                  <Badge size="sm" variant="secondary">
                    <T>Closed</T>
                  </Badge>
                ) : lifecycle?.deliveryTrack === "backend_service" ? (
                  <Badge size="sm" variant="info">
                    <T>Backend</T>
                  </Badge>
                ) : null}
                {lifecycle?.storyPoints ? (
                  <Badge size="sm" variant="secondary">
                    <T>
                      <Var>{lifecycle.storyPoints}</Var> pts
                    </T>
                  </Badge>
                ) : null}
                <div className="min-w-0 flex-1" />
                {isClosedStage ? (
                  <SharedTooltipTrigger
                    label={gt("Reopen work item")}
                    render={
                      <Button
                        size="icon-micro"
                        variant="ghost-muted"
                        disabled={savingStage}
                        aria-label={gt("Reopen work item")}
                        onClick={() => void handleCloseOrReopen("reopen")}
                      />
                    }
                  >
                    <RotateCcwIcon aria-hidden />
                  </SharedTooltipTrigger>
                ) : (
                  <>
                    <SharedTooltipTrigger
                      label={gt("Mark complete")}
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost-muted"
                          disabled={savingStage}
                          aria-label={gt("Mark complete")}
                          onClick={() => void handleCloseOrReopen("done")}
                        />
                      }
                    >
                      <CheckCircle2Icon aria-hidden />
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      label={gt("Close / cancel work item")}
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost-destructive"
                          disabled={savingStage}
                          aria-label={gt("Close / cancel work item")}
                          onClick={() => void handleCloseOrReopen("cancelled")}
                        />
                      }
                    >
                      <BanIcon aria-hidden />
                    </SharedTooltipTrigger>
                  </>
                )}
                {hasExplicitLink ? (
                  <SharedTooltipTrigger
                    label={gt("Unlink from this thread")}
                    render={
                      <Button
                        size="icon-micro"
                        variant="ghost-muted"
                        aria-label={gt("Unlink from this thread")}
                        onClick={() => handleLinkWorkItem(UNLINKED_VALUE)}
                      />
                    }
                  >
                    <UnlinkIcon aria-hidden />
                  </SharedTooltipTrigger>
                ) : null}
              </div>

              <button
                type="button"
                className="mt-1 line-clamp-2 w-full cursor-pointer text-left text-xs font-medium leading-snug text-foreground/90 hover:text-foreground focus-visible:outline-hidden focus-visible:underline"
                onClick={() => openCockpit("kanban", activeWorkItem.id)}
              >
                {activeWorkItem.title}
              </button>

              {stages.length > 0 ? (
                <div className="mt-2 flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <Select
                      value={activeWorkItem.stage}
                      disabled={savingStage}
                      onValueChange={(value) => void handleChangeStage(value)}
                    >
                      <SelectTrigger aria-label={gt("Change workflow stage")} size="compact">
                        <SelectValue>{currentStageLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {stageOptions.map((stage) => (
                          <SelectItem key={stage.id} value={stage.id}>
                            {stage.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                  {nextStage ? (
                    <SharedTooltipTrigger
                      label={gt("Advance to {stage}", { stage: nextStage.label })}
                      render={
                        <Button
                          size="icon-xs"
                          variant="outline"
                          disabled={savingStage}
                          aria-label={gt("Advance to {stage}", { stage: nextStage.label })}
                          onClick={() => void handleChangeStage(nextStage.id)}
                        />
                      }
                    >
                      <ArrowRightIcon aria-hidden />
                    </SharedTooltipTrigger>
                  ) : null}
                </div>
              ) : null}

              {linkedCycle || linkedMilestone || dueStatus.kind !== "none" ? (
                <button
                  type="button"
                  className="mt-2 flex w-full cursor-pointer flex-wrap items-center gap-1.5 border-t border-border/45 pt-1.5 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => openCockpit("cycles")}
                >
                  <CalendarClockIcon aria-hidden className="size-3 shrink-0" />
                  {linkedCycle ? <span className="truncate">{linkedCycle.name}</span> : null}
                  {linkedMilestone ? (
                    <span className="truncate text-foreground/75">· {linkedMilestone.name}</span>
                  ) : null}
                  {dueStatus.kind === "overdue" ? (
                    <Badge size="sm" variant="error">
                      <T>
                        Overdue <Var>{Math.abs(dueStatus.daysDelta)}</Var>d
                      </T>
                    </Badge>
                  ) : dueStatus.kind === "due_today" ? (
                    <Badge size="sm" variant="warning">
                      <T>Due today</T>
                    </Badge>
                  ) : dueStatus.kind === "due_soon" ? (
                    <Badge size="sm" variant="warning">
                      <T>
                        <Var>{dueStatus.daysDelta}</Var>d left
                      </T>
                    </Badge>
                  ) : dueStatus.kind === "on_schedule" ? (
                    <span className="tabular-nums text-muted-foreground">
                      <T>
                        <Var>{dueStatus.daysDelta}</Var>d left
                      </T>
                    </span>
                  ) : null}
                </button>
              ) : null}
            </div>

            <div data-thread-details-team-overflow className="flex flex-col gap-0.5">
              {totalAcCount > 0 ? (
                <div className="flex flex-col">
                  <ThreadDetailsControl
                    variant="ghost"
                    size="sm"
                    aria-expanded={acExpanded}
                    onClick={() => setAcExpanded((value) => !value)}
                  >
                    <CheckSquareIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                    <span
                      className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                    >
                      <T>Acceptance criteria</T>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 font-mono text-2xs tabular-nums",
                        allAcVerified ? "text-success-foreground" : "text-muted-foreground",
                      )}
                    >
                      {verifiedAcCount}/{totalAcCount}
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform",
                        !acExpanded && "-rotate-90",
                      )}
                    />
                  </ThreadDetailsControl>
                  {acExpanded ? (
                    <div className="space-y-1 px-2.5 pb-1.5 pt-0.5">
                      {checklistItems.length === 0 ? (
                        <p className="text-2xs text-muted-foreground">
                          <T>Loading checklist...</T>
                        </p>
                      ) : (
                        checklistItems.map((item) => (
                          <label
                            key={item.id}
                            className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-xs transition-colors hover:bg-accent/40"
                          >
                            <Checkbox
                              checked={item.verified}
                              disabled={savingChecklistId === item.id}
                              onCheckedChange={(checked) =>
                                void handleToggleChecklistItem(item.id, Boolean(checked))
                              }
                            />
                            <span
                              className={cn(
                                "min-w-0 flex-1 leading-snug",
                                item.verified
                                  ? "text-muted-foreground line-through"
                                  : "text-foreground/90",
                              )}
                            >
                              {item.text}
                            </span>
                          </label>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeStandards.length > 0 ? (
                <div className="flex flex-col">
                  <ThreadDetailsControl
                    variant="ghost"
                    size="sm"
                    aria-expanded={rulesExpanded}
                    onClick={() => setRulesExpanded((value) => !value)}
                  >
                    <BookOpenIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                    <span
                      className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                    >
                      <T>Team rules</T>
                    </span>
                    <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                      {activeStandards.length}
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform",
                        !rulesExpanded && "-rotate-90",
                      )}
                    />
                  </ThreadDetailsControl>
                  {rulesExpanded ? (
                    <div className="space-y-1.5 px-2.5 pb-1.5 pt-0.5">
                      {activeStandards.map((doc) => (
                        <div
                          key={doc.id}
                          className="rounded-md border border-border/50 bg-background/35 px-2 py-1.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="min-w-0 truncate text-xs font-medium text-foreground">
                              {doc.title}
                            </span>
                            <Button
                              size="micro"
                              variant="ghost-muted"
                              onClick={() => handleInsertRuleToComposer(doc)}
                            >
                              <T>Insert</T>
                            </Button>
                          </div>
                          {doc.summary ? (
                            <p className="mt-0.5 line-clamp-2 text-2xs leading-snug text-muted-foreground">
                              {doc.summary}
                            </p>
                          ) : null}
                        </div>
                      ))}
                      <button
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1 text-2xs font-medium text-muted-foreground hover:text-foreground"
                        onClick={() => openCockpit("docs_rules")}
                      >
                        <ExternalLinkIcon aria-hidden className="size-3" />
                        <T>Manage PRD & UI standards</T>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {gateSummary.totalCount > 0 || prSummary.totalCount > 0 ? (
                <div className="flex flex-col">
                  <ThreadDetailsControl
                    variant="ghost"
                    size="sm"
                    aria-expanded={gatesExpanded}
                    onClick={() => setGatesExpanded((value) => !value)}
                  >
                    <ShieldCheckIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                    <span
                      className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                    >
                      <T>Gates & PR checks</T>
                    </span>
                    {gateSummary.rejectedCount > 0 ||
                    prSummary.botBlockedCount > 0 ||
                    prSummary.ciFailedCount > 0 ? (
                      <Badge size="sm" variant="error">
                        <T>Blocked</T>
                      </Badge>
                    ) : prSummary.oversizedCount > 0 ? (
                      <Badge size="sm" variant="warning">
                        <T>Large PR</T>
                      </Badge>
                    ) : gateSummary.totalCount > 0 ? (
                      <span
                        className={cn(
                          "shrink-0 font-mono text-2xs tabular-nums",
                          gateSummary.approvedCount === gateSummary.totalCount
                            ? "text-success-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {gateSummary.approvedCount}/{gateSummary.totalCount}
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                        {prSummary.openCount} PR
                      </span>
                    )}
                    <ChevronDownIcon
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground transition-transform",
                        !gatesExpanded && "-rotate-90",
                      )}
                    />
                  </ThreadDetailsControl>
                  {gatesExpanded ? (
                    <div className="space-y-1.5 px-2.5 pb-1.5 pt-0.5">
                      {gateSummary.entries.map((entry) => (
                        <div
                          key={entry.gate.key}
                          className="flex items-center justify-between gap-1.5 rounded-md border border-border/50 bg-background/35 px-2 py-1"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-foreground">
                                {entry.gate.label}
                              </span>
                              <Badge
                                size="sm"
                                variant={
                                  entry.status === "approved"
                                    ? "success"
                                    : entry.status === "rejected"
                                      ? "error"
                                      : "secondary"
                                }
                              >
                                {entry.status === "approved" ? (
                                  <T>Approved</T>
                                ) : entry.status === "rejected" ? (
                                  <T>Rejected</T>
                                ) : (
                                  <T>Pending</T>
                                )}
                              </Badge>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <SharedTooltipTrigger
                              label={gt("Approve gate")}
                              render={
                                <Button
                                  size="icon-micro"
                                  variant="ghost-muted"
                                  disabled={savingGateKey === entry.gate.key}
                                  aria-label={gt("Approve {gate}", { gate: entry.gate.label })}
                                  onClick={() =>
                                    void handleGateDecision(entry.gate.key, "approved")
                                  }
                                />
                              }
                            >
                              <CheckIcon aria-hidden />
                            </SharedTooltipTrigger>
                            <SharedTooltipTrigger
                              label={gt("Reject gate")}
                              render={
                                <Button
                                  size="icon-micro"
                                  variant="ghost-destructive"
                                  disabled={savingGateKey === entry.gate.key}
                                  aria-label={gt("Reject {gate}", { gate: entry.gate.label })}
                                  onClick={() =>
                                    void handleGateDecision(entry.gate.key, "rejected")
                                  }
                                />
                              }
                            >
                              <XIcon aria-hidden />
                            </SharedTooltipTrigger>
                          </div>
                        </div>
                      ))}

                      {activePrs.map((pr) => {
                        const PrIcon =
                          pr.state === "merged"
                            ? PullRequestGlyph.merged
                            : pr.state === "draft"
                              ? PullRequestGlyph.draft
                              : pr.state === "closed"
                                ? PullRequestGlyph.closed
                                : PullRequestGlyph.pullRequest;
                        return (
                          <a
                            key={pr.id}
                            href={pr.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 rounded-md border border-border/50 bg-background/35 px-2 py-1 text-xs transition-colors hover:bg-accent/40"
                          >
                            <PrIcon
                              aria-hidden
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                            <span className="shrink-0 font-mono text-2xs font-semibold text-foreground">
                              #{pr.number}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">
                              {pr.title}
                            </span>
                            <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                              +{pr.additions}/-{pr.deletions}
                            </span>
                            {pr.isOversized ? (
                              <Badge size="sm" variant="warning">
                                <T>Large</T>
                              </Badge>
                            ) : null}
                          </a>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-col">
                <ThreadDetailsControl
                  variant="ghost"
                  size="sm"
                  aria-expanded={boardExpanded}
                  onClick={handleToggleBoard}
                >
                  <MessageSquareIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
                  <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    <T>Team board & mentions</T>
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                      !boardExpanded && "-rotate-90",
                    )}
                  />
                </ThreadDetailsControl>
                {boardExpanded ? (
                  <div className="space-y-2 px-2.5 pb-1.5 pt-1">
                    {loadingBoard ? (
                      <p className="text-2xs text-muted-foreground">
                        <T>Loading recent updates...</T>
                      </p>
                    ) : recentBoardMessages.length > 0 ? (
                      <div className="space-y-1">
                        {recentBoardMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className="rounded-md border border-border/45 bg-background/35 px-2 py-1 text-2xs"
                          >
                            <div className="flex items-center justify-between gap-1 text-muted-foreground">
                              <span className="truncate font-medium text-foreground/85">
                                @{msg.authorHandle}
                              </span>
                              <span className="shrink-0 font-mono">#{msg.seq}</span>
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-foreground/85">{msg.body}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-2xs text-muted-foreground">
                        <T>No board updates for this task yet.</T>
                      </p>
                    )}

                    <div className="flex items-center gap-1.5">
                      <Input
                        aria-label={gt("Post a team board update or mention")}
                        placeholder={gt("Update or @mention teammate...")}
                        size="sm"
                        value={boardNote}
                        onChange={(event) => setBoardNote(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            void handlePostBoardNote();
                          }
                        }}
                      />
                      <Button
                        size="icon-xs"
                        variant="outline"
                        disabled={!boardNote.trim() || postingBoardNote}
                        aria-label={gt("Send team board update")}
                        onClick={() => void handlePostBoardNote()}
                      >
                        <SendIcon aria-hidden />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-1.5 px-2 pt-1">
                <ThreadSyncPulseButton
                  environmentId={environmentId}
                  threadId={threadId}
                  threadTitle={threadTitle}
                  defaultWorkItemId={activeWorkItem.id}
                  triggerVariant="outline"
                  triggerLabel={gt("Sync Pulse")}
                  onPublished={() => {
                    void refreshOverviewSnapshot();
                    void refreshDetailSnapshot(activeWorkItem.id);
                  }}
                />
                <Button size="xs" variant="ghost-muted" onClick={() => openCockpit("board")}>
                  <T>Full board</T>
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </ThreadDetailsSection>
  );
}
