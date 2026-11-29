import type { EnvironmentId } from "@t3tools/contracts";
import {
  buildLifecycleAttributesPatch,
  readWorkItemLifecycle,
  type ChangeRequestAudit,
  type CockpitWorkItemCard,
  type Project,
  type WorkflowStage,
} from "@u3code/hub-contracts";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightIcon,
  ClockIcon,
  FileTextIcon,
  InboxIcon,
  Link2Icon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { teamHubEnvironment } from "~/state/teamHub";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  CockpitArtifactIcon,
  CockpitIllustration,
  CockpitStageArtworkIcon,
  CockpitStudioBanner,
} from "./CockpitArtwork";
import {
  CockpitDiffStat,
  CockpitPriorityDot,
  CockpitSectionHeader,
  CockpitStatusDot,
  CockpitSurface,
  CockpitSurfaceRow,
  type CockpitTone,
} from "./CockpitPrimitives";
import {
  CockpitSwarmAvatar,
  isWorkItemDoneStage,
  type CockpitTeamMember,
} from "./CockpitSwarmAvatar";
import { formatCockpitCommandError } from "./cockpitError";

export interface CockpitTriageInboxViewProps {
  readonly environmentId: EnvironmentId;
  readonly project: Project | null;
  readonly cards: ReadonlyArray<CockpitWorkItemCard>;
  readonly orphanChangeRequests: ReadonlyArray<ChangeRequestAudit>;
  readonly stages: ReadonlyArray<WorkflowStage>;
  readonly roster: ReadonlyArray<CockpitTeamMember>;
  readonly onOpenWorkItem: (workItemId: string) => void;
  readonly onOpenChangeRequest: (crId: string) => void;
  readonly onLaunchPrdForItem: (card: CockpitWorkItemCard) => void;
  readonly onOpenIntake: () => void;
  readonly onRefresh: () => void;
}

type InboxFilter = "needs_triage" | "all_backlog";

const NO_MILESTONE_VALUE = "__no_milestone__";
const EARLY_STAGE_IDS = new Set(["backlog", "scoping", "intake", "prd", "spec", "triage"]);

function isCardDone(
  card: CockpitWorkItemCard,
  stageById: ReadonlyMap<string, WorkflowStage>,
): boolean {
  const stage = stageById.get(card.workItem.stage);
  if (stage && (stage.category === "done" || stage.category === "cancelled")) {
    return true;
  }
  return isWorkItemDoneStage(card.workItem.stage);
}

function isEarlyBacklogStage(
  stageId: string,
  stageById: ReadonlyMap<string, WorkflowStage>,
): boolean {
  const stage = stageById.get(stageId);
  if (stage) {
    return stage.category === "backlog";
  }
  return EARLY_STAGE_IDS.has(stageId.trim().toLowerCase());
}

function priorityWeight(priority: string): number {
  switch (priority.toLowerCase()) {
    case "p0":
      return 0;
    case "p1":
      return 1;
    case "p2":
      return 2;
    case "p3":
      return 3;
    default:
      return 4;
  }
}

function resolveAssigneeMember(
  card: CockpitWorkItemCard,
  rosterById: ReadonlyMap<string, CockpitTeamMember>,
  roster: ReadonlyArray<CockpitTeamMember>,
): CockpitTeamMember | null {
  if (card.workItem.assigneeType === "human" && card.workItem.assigneeUserId) {
    return rosterById.get(card.workItem.assigneeUserId) ?? null;
  }
  if (card.workItem.assigneeType === "runner" && card.workItem.assigneeRunnerId) {
    const target = card.workItem.assigneeRunnerId.trim().toLowerCase();
    return (
      roster.find(
        (member) =>
          member.kind === "agent" &&
          (member.handle.toLowerCase() === target || member.displayName.toLowerCase() === target),
      ) ?? null
    );
  }
  return null;
}

function ciStatusTone(ciStatus: ChangeRequestAudit["qualitySignals"]["ciStatus"]): CockpitTone {
  if (ciStatus === "failure") return "error";
  if (ciStatus === "success") return "success";
  return "neutral";
}

function ciStatusLabel(
  ciStatus: ChangeRequestAudit["qualitySignals"]["ciStatus"],
  gt: ReturnType<typeof useGT>,
): string {
  if (ciStatus === "failure") return gt("CI Failed");
  if (ciStatus === "success") return gt("CI Passed");
  return gt("CI Pending");
}

export function CockpitTriageInboxView({
  environmentId,
  project,
  cards,
  orphanChangeRequests,
  stages,
  roster,
  onOpenWorkItem,
  onOpenChangeRequest,
  onLaunchPrdForItem,
  onOpenIntake,
  onRefresh,
}: CockpitTriageInboxViewProps) {
  const gt = useGT();
  const [filter, setFilter] = useState<InboxFilter>("needs_triage");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyWorkItemIds, setBusyWorkItemIds] = useState<ReadonlyArray<string>>([]);

  const updateWorkItem = useAtomCommand(teamHubEnvironment.updateWorkItem, {
    reportFailure: false,
  });

  if (!project) {
    return (
      <CockpitSurface variant="grouped">
        <Empty size="compact">
          <EmptyMedia>
            <CockpitIllustration className="w-72 sm:w-80" kind="empty_triage" />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              <T>Select a project first</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>
                Choose or create a project to triage incoming requirements, assign cycles and
                phases, and link orphan pull requests.
              </T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CockpitSurface>
    );
  }

  const cycles = project.workflowConfig.cycles ?? [];
  const activeCycle = cycles.find((cycle) => cycle.status === "active") ?? null;
  const cycleById = new Map(cycles.map((cycle) => [cycle.id, cycle] as const));
  const milestones = project.workflowConfig.milestones ?? [];
  const milestoneById = new Map(milestones.map((milestone) => [milestone.id, milestone] as const));
  const stageById = new Map(stages.map((stage) => [stage.id, stage] as const));
  const rosterById = new Map(roster.map((member) => [member.id, member] as const));

  const enrichedActiveCards = cards
    .filter((card) => !isCardDone(card, stageById))
    .map((card) => {
      const lifecycle = readWorkItemLifecycle(card.workItem);
      const earlyStage = isEarlyBacklogStage(card.workItem.stage, stageById);
      const missingPrd = lifecycle.prdStatus === "none";
      const unscheduled = !lifecycle.cycleId;
      const missingPhase = !lifecycle.milestoneId;
      const unassigned = card.workItem.assigneeType === "unassigned";
      const isDeferred = lifecycle.roadmapHorizon === "later" && !lifecycle.cycleId;
      const needsTriage =
        !isDeferred && ((unscheduled && missingPhase) || (missingPrd && earlyStage) || unassigned);
      const missingScore =
        (missingPrd ? 1 : 0) +
        (unscheduled ? 1 : 0) +
        (missingPhase ? 1 : 0) +
        (unassigned ? 1 : 0);

      return {
        card,
        lifecycle,
        missingPrd,
        unscheduled,
        missingPhase,
        unassigned,
        isDeferred,
        needsTriage,
        missingScore,
      };
    })
    .toSorted((left, right) => {
      if (left.needsTriage !== right.needsTriage) {
        return left.needsTriage ? -1 : 1;
      }
      const pDiff =
        priorityWeight(left.card.workItem.priority) - priorityWeight(right.card.workItem.priority);
      if (pDiff !== 0) return pDiff;
      if (left.missingScore !== right.missingScore) {
        return right.missingScore - left.missingScore;
      }
      return right.card.workItem.updatedAt.localeCompare(left.card.workItem.updatedAt);
    });

  const needsTriageEntries = enrichedActiveCards.filter((entry) => entry.needsTriage);
  const activeBacklogEntries = enrichedActiveCards.filter(
    (entry) => entry.unscheduled || entry.needsTriage || entry.isDeferred,
  );
  const allActiveEntries =
    activeBacklogEntries.length > 0 ? activeBacklogEntries : enrichedActiveCards;

  const missingPrdCount = needsTriageEntries.filter((entry) => entry.missingPrd).length;
  const unassignedCount = needsTriageEntries.filter((entry) => entry.unassigned).length;
  const totalTriageSignalCount = needsTriageEntries.length + orphanChangeRequests.length;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const baseEntries = filter === "needs_triage" ? needsTriageEntries : allActiveEntries;
  const visibleEntries = normalizedQuery
    ? baseEntries.filter((entry) => {
        const stageLabel =
          stageById.get(entry.card.workItem.stage)?.label ?? entry.card.workItem.stage;
        const milestoneName = entry.lifecycle.milestoneId
          ? (milestoneById.get(entry.lifecycle.milestoneId)?.name ?? "")
          : "";
        const cycleName = entry.lifecycle.cycleId
          ? (cycleById.get(entry.lifecycle.cycleId)?.name ?? "")
          : "";
        const haystack =
          `${entry.card.workItem.code} ${entry.card.workItem.title} ${stageLabel} ${milestoneName} ${cycleName}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : baseEntries;

  const visibleOrphanPrs = normalizedQuery
    ? orphanChangeRequests.filter((cr) => {
        const haystack =
          `${cr.repoFullName}#${cr.number} ${cr.title} ${cr.authorVcsLogin} ${cr.headBranch} ${cr.baseBranch}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : orphanChangeRequests;

  const markItemBusy = (workItemId: string, busy: boolean) => {
    setBusyWorkItemIds((prev) =>
      busy
        ? prev.includes(workItemId)
          ? prev
          : [...prev, workItemId]
        : prev.filter((id) => id !== workItemId),
    );
  };

  const handleAcceptToActiveCycle = async (card: CockpitWorkItemCard) => {
    if (!activeCycle) return;
    markItemBusy(card.workItem.id, true);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: card.workItem.id,
        attributes: buildLifecycleAttributesPatch({
          cycleId: activeCycle.id,
          roadmapHorizon: "now",
        }),
      },
    });
    markItemBusy(card.workItem.id, false);

    if (res._tag === "Success") {
      toastManager.add({
        title: gt("Accepted {code} into {cycleName}", {
          code: card.workItem.code,
          cycleName: activeCycle.name,
        }),
        type: "success",
      });
      onRefresh();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(
          res,
          gt("Failed to schedule work item into active cycle."),
        ),
        type: "error",
      });
    }
  };

  const handleAssignMilestone = async (card: CockpitWorkItemCard, nextMilestoneValue: string) => {
    const nextMilestoneId = nextMilestoneValue === NO_MILESTONE_VALUE ? null : nextMilestoneValue;
    const targetMilestone = nextMilestoneId ? (milestoneById.get(nextMilestoneId) ?? null) : null;

    markItemBusy(card.workItem.id, true);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: card.workItem.id,
        attributes: buildLifecycleAttributesPatch({
          milestoneId: nextMilestoneId,
          ...(targetMilestone ? { roadmapHorizon: targetMilestone.horizon } : {}),
        }),
      },
    });
    markItemBusy(card.workItem.id, false);

    if (res._tag === "Success") {
      toastManager.add({
        title: targetMilestone
          ? gt("Assigned {code} to {milestone}", {
              code: card.workItem.code,
              milestone: targetMilestone.name,
            })
          : gt("Cleared phase for {code}", { code: card.workItem.code }),
        type: "success",
      });
      onRefresh();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to assign phase.")),
        type: "error",
      });
    }
  };

  const handleDeferLater = async (card: CockpitWorkItemCard) => {
    markItemBusy(card.workItem.id, true);
    const res = await updateWorkItem({
      environmentId,
      input: {
        workItemId: card.workItem.id,
        attributes: buildLifecycleAttributesPatch({
          roadmapHorizon: "later",
          cycleId: null,
        }),
      },
    });
    markItemBusy(card.workItem.id, false);

    if (res._tag === "Success") {
      toastManager.add({
        title: gt("Deferred {code} to Later", { code: card.workItem.code }),
        type: "success",
      });
      onRefresh();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to defer work item.")),
        type: "error",
      });
    }
  };

  const showInboxZero =
    filter === "needs_triage" &&
    !normalizedQuery &&
    visibleEntries.length === 0 &&
    orphanChangeRequests.length === 0;

  return (
    <div className="space-y-6">
      <CockpitStudioBanner
        actions={
          <Button size="sm" variant="default" onClick={onOpenIntake}>
            <PlusIcon />
            <T>New Requirement</T>
          </Button>
        }
        art="swarm_board"
        compact
        description={
          <T>
            Review new ideas, missing PRDs, unscheduled work items, and orphan PRs before pulling
            them into active delivery cycles.
          </T>
        }
        eyebrow={
          <span className="inline-flex items-center gap-1.5 text-2xs font-medium tracking-wider text-muted-foreground uppercase">
            <CockpitStatusDot
              ring={totalTriageSignalCount > 0}
              tone={totalTriageSignalCount > 0 ? "warning" : "success"}
            />
            <T>Linear Triage Inbox</T>
          </span>
        }
        meta={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CockpitStatusDot tone={needsTriageEntries.length > 0 ? "warning" : "success"} />
              <span className="font-medium text-foreground">
                {gt(
                  "{count, plural, one {{count} item to triage} other {{count} items to triage}}",
                  {
                    count: needsTriageEntries.length,
                  },
                )}
              </span>
            </span>
            {missingPrdCount > 0 ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="tabular-nums">
                  {gt("{count, plural, one {{count} missing PRD} other {{count} missing PRDs}}", {
                    count: missingPrdCount,
                  })}
                </span>
              </>
            ) : null}
            {unassignedCount > 0 ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="tabular-nums">
                  {gt("{count, plural, one {{count} unassigned} other {{count} unassigned}}", {
                    count: unassignedCount,
                  })}
                </span>
              </>
            ) : null}
            {orphanChangeRequests.length > 0 ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <CockpitStatusDot tone="warning" />
                  <span>
                    {gt("{count, plural, one {{count} orphan PR} other {{count} orphan PRs}}", {
                      count: orphanChangeRequests.length,
                    })}
                  </span>
                </span>
              </>
            ) : null}
            {activeCycle ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CockpitStatusDot tone="success" />
                  <span>
                    <T>
                      Active: <Var>{activeCycle.name}</Var>
                    </T>
                  </span>
                </span>
              </>
            ) : null}
          </div>
        }
        title={<T>Incoming Requirements &amp; Unassigned Work</T>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          aria-label={gt("Triage inbox queue filter")}
          size="segmented"
          value={[filter]}
          variant="segmented"
          onValueChange={(next) => {
            const value = next[0];
            if (value === "needs_triage" || value === "all_backlog") {
              setFilter(value);
            }
          }}
        >
          <Toggle value="needs_triage">
            <InboxIcon />
            <T>Needs Triage</T>
            <span className="ml-1 font-mono text-2xs tabular-nums opacity-70">
              {needsTriageEntries.length}
            </span>
          </Toggle>
          <Toggle value="all_backlog">
            <T>All Active Backlog</T>
            <span className="ml-1 font-mono text-2xs tabular-nums opacity-70">
              {allActiveEntries.length}
            </span>
          </Toggle>
        </ToggleGroup>

        <div className="flex items-center gap-2">
          <div className="relative w-56 sm:w-64">
            <Input
              aria-label={gt("Search triage queue")}
              placeholder={gt("Filter by code, title, phase...")}
              size="sm"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>
          {searchQuery ? (
            <Button
              aria-label={gt("Clear search")}
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => setSearchQuery("")}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
      </div>

      {showInboxZero ? (
        <CockpitSurface
          className="border-border/60 bg-linear-to-b from-card/80 to-card/45 py-4 shadow-xs ring-1 ring-inset ring-foreground/5"
          variant="grouped"
        >
          <Empty size="compact">
            <EmptyMedia>
              <CockpitIllustration className="w-72 sm:w-80" kind="empty_triage" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                <T>Triage inbox is clear</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Triage inbox is clear. Every active requirement is scoped and scheduled.</T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="default" onClick={onOpenIntake}>
                  <PlusIcon />
                  <T>New Requirement</T>
                </Button>
                {allActiveEntries.length > 0 ? (
                  <Button size="sm" variant="outline" onClick={() => setFilter("all_backlog")}>
                    <T>View Active Backlog</T>
                  </Button>
                ) : null}
              </div>
            </EmptyContent>
          </Empty>
        </CockpitSurface>
      ) : (
        <div className="space-y-6">
          <section className="space-y-3">
            <CockpitSectionHeader
              count={visibleEntries.length}
              icon={
                <CockpitStageArtworkIcon
                  className="size-3.5 shrink-0 text-primary"
                  stage="intake"
                />
              }
              title={
                filter === "needs_triage" ? (
                  <T>Requirements Needing Triage</T>
                ) : (
                  <T>Active Backlog Queue</T>
                )
              }
            />

            {visibleEntries.length === 0 ? (
              <CockpitSurface variant="subtle" padding="md">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
                    <SearchIcon className="size-3.5 shrink-0 opacity-70" />
                    {normalizedQuery ? (
                      <T>No requirements match the current search filter.</T>
                    ) : (
                      <T>
                        All active requirements are triaged. Review any orphan pull requests below.
                      </T>
                    )}
                  </div>
                  {normalizedQuery ? (
                    <Button size="xs" variant="outline" onClick={() => setSearchQuery("")}>
                      <T>Clear search</T>
                    </Button>
                  ) : null}
                </div>
              </CockpitSurface>
            ) : (
              <CockpitSurface divided variant="grouped">
                {visibleEntries.map((entry) => {
                  const { card, lifecycle } = entry;
                  const isBusy = busyWorkItemIds.includes(card.workItem.id);
                  const stageLabel =
                    stageById.get(card.workItem.stage)?.label ?? card.workItem.stage;
                  const assignedCycle = lifecycle.cycleId
                    ? (cycleById.get(lifecycle.cycleId) ?? null)
                    : null;
                  const assignedMilestone = lifecycle.milestoneId
                    ? (milestoneById.get(lifecycle.milestoneId) ?? null)
                    : null;
                  const assigneeMember = resolveAssigneeMember(card, rosterById, roster);

                  return (
                    <CockpitSurfaceRow
                      key={card.workItem.id}
                      className="flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between"
                      interactive
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <CockpitPriorityDot priority={card.workItem.priority} />
                          <CockpitArtifactIcon
                            className="size-3.5 shrink-0 text-muted-foreground"
                            kind={card.workItem.itemType}
                          />
                          <span className="font-mono text-2xs font-medium text-muted-foreground tabular-nums">
                            {card.workItem.code}
                          </span>
                          <button
                            className="min-w-0 cursor-pointer truncate rounded-sm text-left text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            type="button"
                            onClick={() => onOpenWorkItem(card.workItem.id)}
                          >
                            {card.workItem.title}
                          </button>
                          <Badge size="sm" variant="outline">
                            {stageLabel}
                          </Badge>
                          {lifecycle.storyPoints !== null ? (
                            <Badge size="sm" variant="secondary">
                              <T>
                                <Var>{lifecycle.storyPoints}</Var> pt
                              </T>
                            </Badge>
                          ) : null}
                          {entry.isDeferred ? (
                            <Badge size="sm" variant="secondary">
                              <T>Later</T>
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {entry.missingPrd ? (
                            <Badge size="sm" variant="warning">
                              <T>No PRD</T>
                            </Badge>
                          ) : null}
                          {entry.unscheduled ? (
                            <Badge size="sm" variant="info">
                              <T>Unscheduled</T>
                            </Badge>
                          ) : assignedCycle ? (
                            <Badge size="sm" variant="success">
                              {assignedCycle.name}
                            </Badge>
                          ) : null}
                          {entry.missingPhase ? (
                            <Badge size="sm" variant="outline">
                              <T>No Phase</T>
                            </Badge>
                          ) : assignedMilestone ? (
                            <Badge size="sm" variant="secondary">
                              {assignedMilestone.name}
                            </Badge>
                          ) : null}
                          {entry.unassigned ? (
                            <Badge size="sm" variant="error">
                              <T>Unassigned</T>
                            </Badge>
                          ) : assigneeMember ? (
                            <span className="inline-flex items-center gap-1.5 rounded-sm border border-border/55 bg-muted/25 px-1.5 py-0.5 text-2xs text-foreground">
                              <CockpitSwarmAvatar
                                displayName={assigneeMember.displayName}
                                handle={assigneeMember.handle}
                                kind={assigneeMember.kind}
                                size="sm"
                              />
                              <span className="max-w-28 truncate">
                                {assigneeMember.displayName}
                              </span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0 lg:justify-end">
                        {activeCycle && lifecycle.cycleId !== activeCycle.id ? (
                          <Button
                            disabled={isBusy}
                            size="xs"
                            variant="default"
                            onClick={() => void handleAcceptToActiveCycle(card)}
                          >
                            <ArrowRightIcon />
                            <T>
                              Accept to <Var>{activeCycle.name}</Var>
                            </T>
                          </Button>
                        ) : null}

                        <Button
                          disabled={isBusy}
                          size="xs"
                          variant="outline"
                          onClick={() => onLaunchPrdForItem(card)}
                        >
                          <FileTextIcon />
                          <T>AI Draft PRD</T>
                        </Button>

                        {milestones.length > 0 ? (
                          <div className="w-36 sm:w-40">
                            <Select
                              disabled={isBusy}
                              value={lifecycle.milestoneId ?? NO_MILESTONE_VALUE}
                              onValueChange={(nextValue) => {
                                if (!nextValue) return;
                                void handleAssignMilestone(card, nextValue);
                              }}
                            >
                              <SelectTrigger aria-label={gt("Assign phase")} size="compact">
                                <SelectValue>
                                  {assignedMilestone ? assignedMilestone.name : gt("Assign phase")}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectPopup align="end">
                                <SelectItem value={NO_MILESTONE_VALUE}>{gt("No phase")}</SelectItem>
                                {milestones.map((milestone) => (
                                  <SelectItem key={milestone.id} value={milestone.id}>
                                    {milestone.name}
                                  </SelectItem>
                                ))}
                              </SelectPopup>
                            </Select>
                          </div>
                        ) : null}

                        {!entry.isDeferred ? (
                          <Button
                            disabled={isBusy}
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => void handleDeferLater(card)}
                          >
                            <ClockIcon />
                            <T>Defer to Later</T>
                          </Button>
                        ) : null}
                      </div>
                    </CockpitSurfaceRow>
                  );
                })}
              </CockpitSurface>
            )}
          </section>

          {visibleOrphanPrs.length > 0 ? (
            <section className="space-y-3">
              <CockpitSectionHeader
                count={visibleOrphanPrs.length}
                icon={
                  <CockpitStageArtworkIcon
                    className="size-3.5 shrink-0 text-warning-foreground"
                    stage="pr"
                  />
                }
                title={<T>Orphan Pull Requests</T>}
              />
              <p className="px-0.5 text-xs text-muted-foreground">
                <T>
                  Open pull requests not yet linked to a tracked requirement. Inspect and link them
                  so delivery metrics and release gates stay accurate.
                </T>
              </p>

              <CockpitSurface divided variant="grouped">
                {visibleOrphanPrs.map((cr) => (
                  <CockpitSurfaceRow
                    key={cr.id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    interactive
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <CockpitStageArtworkIcon
                          className="size-3.5 shrink-0 text-warning-foreground"
                          stage="pr"
                        />
                        <span className="font-mono text-2xs font-medium text-muted-foreground tabular-nums">
                          {cr.repoFullName}#{cr.number}
                        </span>
                        <button
                          className="min-w-0 cursor-pointer truncate rounded-sm text-left text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          type="button"
                          onClick={() => onOpenChangeRequest(cr.id)}
                        >
                          {cr.title}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                        <span className="font-mono">@{cr.authorVcsLogin}</span>
                        <span aria-hidden className="opacity-35">
                          ·
                        </span>
                        <span className="truncate font-mono">
                          {cr.headBranch} → {cr.baseBranch}
                        </span>
                        <CockpitDiffStat additions={cr.additions} deletions={cr.deletions} />
                        <span className="inline-flex items-center gap-1">
                          <CockpitStatusDot tone={ciStatusTone(cr.qualitySignals.ciStatus)} />
                          <span>{ciStatusLabel(cr.qualitySignals.ciStatus, gt)}</span>
                        </span>
                        {cr.isOversized ? (
                          <Badge size="sm" variant="warning">
                            <T>Oversized diff</T>
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenChangeRequest(cr.id)}
                      >
                        <Link2Icon />
                        <T>Inspect &amp; Link PR</T>
                      </Button>
                    </div>
                  </CockpitSurfaceRow>
                ))}
              </CockpitSurface>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
