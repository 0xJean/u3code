import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  computeCockpitInsights,
  isWorkItemDoneStage,
  readWorkItemLifecycle,
  selectInjectedStandards,
  type CockpitWorkItemCard,
  type DeliveryHealthGrade,
} from "@u3code/hub-contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale } from "gt-react";
import {
  BookOpenIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  CompassIcon,
  InboxIcon,
  KanbanIcon,
  LayoutDashboardIcon,
  PlayIcon,
  PlusIcon,
  RepeatIcon,
  ScrollTextIcon,
} from "lucide-react";
import { memo, useEffect, useEffectEvent, type ReactNode } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import {
  buildCockpitSearch,
  parseCockpitSection,
  useCockpitBridgeStore,
  type CockpitSection,
} from "~/state/cockpitBridgeStore";
import { useProjects } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { teamHubEnvironment } from "~/state/teamHub";
import { useAtomCommand } from "~/state/use-atom-command";
import { CockpitPriorityDot, CockpitStatusDot } from "../cockpit/CockpitPrimitives";
import { buildWorkItemThreadPrompt, pickMatchingWorkspaceProject } from "../cockpit/workItemPrompt";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

const TEAM_SPACE_EXPANDED_STORAGE_KEY = "u3code:sidebar-team-space-expanded";
const FOCUS_TASKS_LIMIT = 4;

const PRIORITY_RANK: Readonly<Record<string, number>> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

function selectFocusWorkItemCards(input: {
  readonly activeCards: ReadonlyArray<CockpitWorkItemCard>;
  readonly currentUserId: string | null;
  readonly activeCycleId: string | null;
  readonly limit?: number;
}): ReadonlyArray<CockpitWorkItemCard> {
  const { activeCards, currentUserId, activeCycleId, limit = FOCUS_TASKS_LIMIT } = input;
  if (activeCards.length === 0) return [];

  const rankCard = (card: CockpitWorkItemCard): number => {
    const isAssignedToMe =
      currentUserId !== null &&
      card.workItem.assigneeType === "human" &&
      card.workItem.assigneeUserId === currentUserId;
    const lifecycle = readWorkItemLifecycle(card.workItem);
    const isInActiveCycle = activeCycleId !== null && lifecycle.cycleId === activeCycleId;
    const isHighPriority = card.workItem.priority === "p0" || card.workItem.priority === "p1";
    const priorityRank = PRIORITY_RANK[card.workItem.priority.toLowerCase()] ?? 4;

    return (
      (isAssignedToMe ? 0 : 1000) +
      (isInActiveCycle ? 0 : 100) +
      (isHighPriority ? 0 : 20) +
      priorityRank
    );
  };

  return activeCards
    .toSorted(
      (left, right) =>
        rankCard(left) - rankCard(right) ||
        right.workItem.updatedAt.localeCompare(left.workItem.updatedAt) ||
        left.workItem.code.localeCompare(right.workItem.code),
    )
    .slice(0, limit);
}

interface QuickAccessItem {
  readonly section: CockpitSection;
  readonly label: string;
  readonly icon: ReactNode;
  readonly badge?: number | string | undefined;
  readonly emphasis?: "primary" | "success" | "warning" | "error" | undefined;
}

function insightsScoreEmphasis(
  grade: DeliveryHealthGrade,
): "primary" | "success" | "warning" | "error" {
  switch (grade) {
    case "excellent":
      return "success";
    case "healthy":
      return "primary";
    case "watch":
      return "warning";
    case "critical":
      return "error";
  }
}

export const SidebarTeamHubSection = memo(function SidebarTeamHubSection() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const localProjects = useProjects();
  const handleNewThread = useNewThreadHandler();

  const status = useCockpitBridgeStore((state) => state.status);
  const overview = useCockpitBridgeStore((state) => state.overview);
  const reviewItems = useCockpitBridgeStore((state) => state.reviewItems);
  const lastSyncedAtMs = useCockpitBridgeStore((state) => state.lastSyncedAtMs);

  const [expanded, setExpanded] = useLocalStorage(
    TEAM_SPACE_EXPANDED_STORAGE_KEY,
    true,
    Schema.Boolean,
  );

  const cockpitLocation = useLocation({
    select: (location) => ({
      isCockpit: location.pathname === "/cockpit",
      searchStr: location.searchStr,
    }),
    structuralSharing: true,
  });

  const fetchStatus = useAtomCommand(teamHubEnvironment.status, {
    reportFailure: false,
    reportDefect: false,
  });
  const fetchOverview = useAtomCommand(teamHubEnvironment.getOverview, {
    reportFailure: false,
    reportDefect: false,
  });
  const fetchReviewQueue = useAtomCommand(teamHubEnvironment.getReviewQueue, {
    reportFailure: false,
    reportDefect: false,
  });

  const hydrateTeamHubSnapshot = useEffectEvent(
    (envId: EnvironmentId, cancelled: () => boolean) => {
      if (useCockpitBridgeStore.getState().lastSyncedAtMs !== null) {
        return;
      }

      void fetchStatus({ environmentId: envId, input: {} }).then((statusRes) => {
        if (cancelled() || statusRes._tag !== "Success") return;
        const statusValue = statusRes.value;
        const firstWorkspaceId = statusValue.me?.workspaces[0]?.id ?? "";

        if (!statusValue.connected || !firstWorkspaceId) {
          useCockpitBridgeStore.getState().setSnapshot({
            status: statusValue,
            selectedWorkspaceId: firstWorkspaceId,
            selectedProjectId: "",
            overview: null,
            reviewItems: [],
          });
          return;
        }

        const currentState = useCockpitBridgeStore.getState();
        const targetWorkspaceId = statusValue.me?.workspaces.some(
          (workspace) => workspace.id === currentState.selectedWorkspaceId,
        )
          ? currentState.selectedWorkspaceId
          : firstWorkspaceId;

        void Promise.all([
          fetchOverview({
            environmentId: envId,
            input: {
              workspaceId: targetWorkspaceId,
              projectId: currentState.selectedProjectId || null,
            },
          }),
          fetchReviewQueue({
            environmentId: envId,
            input: { workspaceId: targetWorkspaceId },
          }),
        ]).then(([overviewRes, queueRes]) => {
          if (cancelled()) return;
          const nextOverview = overviewRes._tag === "Success" ? overviewRes.value : null;
          const resolvedProjectId =
            currentState.selectedProjectId ||
            nextOverview?.project?.id ||
            nextOverview?.projects[0]?.id ||
            "";
          useCockpitBridgeStore.getState().setSnapshot({
            status: statusValue,
            selectedWorkspaceId: targetWorkspaceId,
            selectedProjectId: resolvedProjectId,
            ...(nextOverview ? { overview: nextOverview } : {}),
            ...(queueRes._tag === "Success" ? { reviewItems: queueRes.value.items } : {}),
          });
        });
      });
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hydrate lightweight Team Hub workspace snapshot for the main sidebar when connected to a primary environment.
  useEffect(() => {
    if (!primaryEnvironmentId || lastSyncedAtMs !== null) return;
    let cancelled = false;
    hydrateTeamHubSnapshot(primaryEnvironmentId, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [lastSyncedAtMs, primaryEnvironmentId]);

  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  const navigateToCockpit = (input: {
    readonly section?: CockpitSection;
    readonly workItemId?: string;
  }) => {
    closeMobileSidebar();
    void navigate({
      to: "/cockpit",
      search: buildCockpitSearch(input),
    });
  };

  const isConnected = Boolean(status?.connected);
  const searchParams = cockpitLocation.isCockpit
    ? new URLSearchParams(cockpitLocation.searchStr)
    : null;
  const activeCockpitSection: CockpitSection | null = cockpitLocation.isCockpit
    ? (parseCockpitSection(searchParams?.get("section")) ?? "overview")
    : null;
  const activeCockpitWorkItemId = searchParams?.get("workItemId") ?? null;

  if (!isConnected) {
    return (
      <section
        aria-label={gt("Team Space")}
        data-slot="sidebar-team-hub-section"
        className="border-b border-sidebar-border/60 px-2 pb-2"
      >
        <button
          type="button"
          data-testid="sidebar-team-space-connect"
          onClick={() => navigateToCockpit({})}
          className={cn(
            "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active",
            cockpitLocation.isCockpit
              ? "bg-sidebar-row-selected text-sidebar-foreground"
              : "text-sidebar-muted-foreground",
          )}
        >
          <LayoutDashboardIcon
            aria-hidden
            className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground/90">
            <T>Team Space</T>
          </span>
          <span className="shrink-0 rounded-sm border border-sidebar-border/80 bg-sidebar-control-surface px-1.5 py-0.5 text-2xs leading-none font-medium text-sidebar-muted-foreground">
            <T>Connect</T>
          </span>
        </button>
      </section>
    );
  }

  const activeProject = overview?.project ?? null;
  const stages = activeProject?.workflowConfig.stages ?? [];
  const cycles = activeProject?.workflowConfig.cycles ?? [];
  const activeCycle = cycles.find((cycle) => cycle.status === "active") ?? null;
  const allCards = overview?.cards ?? [];
  const doneStageIds = new Set(
    stages
      .filter((stage) => stage.category === "done" || stage.category === "cancelled")
      .map((stage) => stage.id),
  );
  const earlyStageIds = new Set(
    stages.filter((stage) => stage.category === "backlog").map((stage) => stage.id),
  );
  const isCardDone = (card: CockpitWorkItemCard) =>
    doneStageIds.has(card.workItem.stage) || isWorkItemDoneStage(card.workItem.stage);

  const activeCards = allCards.filter((card) => !isCardDone(card));
  const activeWorkItemsCount = activeCards.length;
  const orphanChangeRequests =
    overview?.orphanChangeRequests ?? reviewItems.filter((cr) => !cr.workItemId);
  const untriagedCardsCount = activeCards.filter((card) => {
    const lifecycle = readWorkItemLifecycle(card.workItem);
    const isDeferred = lifecycle.roadmapHorizon === "later" && !lifecycle.cycleId;
    if (isDeferred) return false;
    const isUnscheduled = !lifecycle.cycleId && !lifecycle.milestoneId;
    const isEarlyMissingPrd =
      lifecycle.prdStatus === "none" && earlyStageIds.has(card.workItem.stage);
    const isUnassigned = card.workItem.assigneeType === "unassigned";
    return isUnscheduled || isEarlyMissingPrd || isUnassigned;
  }).length;
  const triageInboxCount = untriagedCardsCount + orphanChangeRequests.length;
  const activeInjectedRulesCount = selectInjectedStandards(
    activeProject?.workflowConfig.standards,
    "landing_recap",
  ).length;
  const publishedUpdatesCount = activeProject?.workflowConfig.projectUpdates?.length ?? 0;
  const insightsSummary =
    activeProject && allCards.length > 0
      ? computeCockpitInsights({
          project: activeProject,
          cards: allCards,
          reviewItems,
        })
      : null;
  const blockingPrCount = reviewItems.filter(
    (cr) =>
      cr.triageBucket === "bot_blocked" ||
      cr.triageBucket === "ci_blocked" ||
      cr.automatedReview.status === "blocking",
  ).length;

  const focusCards = selectFocusWorkItemCards({
    activeCards,
    currentUserId: status?.me?.user.id ?? null,
    activeCycleId: activeCycle?.id ?? null,
  });

  const quickAccessItems: ReadonlyArray<QuickAccessItem> = [
    {
      section: "overview",
      label: gt("Overview", { $context: "team cockpit overview tab" }),
      icon: <CompassIcon aria-hidden className="size-3 shrink-0" />,
    },
    {
      section: "insights",
      label: gt("Insights", { $context: "team cockpit data insights" }),
      icon: <ChartNoAxesColumnIcon aria-hidden className="size-3 shrink-0" />,
      badge: insightsSummary !== null ? insightsSummary.healthScore : undefined,
      emphasis:
        insightsSummary !== null ? insightsScoreEmphasis(insightsSummary.healthGrade) : undefined,
    },
    {
      section: "triage_inbox",
      label: gt("Triage", { $context: "work items triage inbox" }),
      icon: <InboxIcon aria-hidden className="size-3 shrink-0" />,
      badge: triageInboxCount > 0 ? triageInboxCount : undefined,
      emphasis: triageInboxCount > 0 ? "primary" : undefined,
    },
    {
      section: "cycles",
      label: gt("Cycles"),
      icon: <RepeatIcon aria-hidden className="size-3 shrink-0" />,
      badge: activeCycle ? `C${activeCycle.number}` : cycles.length > 0 ? cycles.length : undefined,
      emphasis: activeCycle ? "success" : undefined,
    },
    {
      section: "kanban",
      label: gt("Board", { $context: "work items kanban board view" }),
      icon: <KanbanIcon aria-hidden className="size-3 shrink-0" />,
      badge: activeWorkItemsCount > 0 ? activeWorkItemsCount : undefined,
    },
    {
      section: "pr_reviews",
      label: gt("PR Reviews"),
      icon: <PullRequestGlyph.pullRequest aria-hidden className="size-3 shrink-0" />,
      badge: reviewItems.length > 0 ? reviewItems.length : undefined,
      emphasis: blockingPrCount > 0 ? "error" : reviewItems.length > 0 ? "warning" : undefined,
    },
    {
      section: "docs_rules",
      label: gt("Docs & Rules"),
      icon: <BookOpenIcon aria-hidden className="size-3 shrink-0" />,
      badge: activeInjectedRulesCount > 0 ? activeInjectedRulesCount : undefined,
      emphasis: activeInjectedRulesCount > 0 ? "success" : undefined,
    },
    {
      section: "recaps",
      label: gt("Recaps"),
      icon: <ScrollTextIcon aria-hidden className="size-3 shrink-0" />,
      badge: publishedUpdatesCount > 0 ? publishedUpdatesCount : undefined,
    },
  ];

  const handleStartCodingAgent = (card: CockpitWorkItemCard) => {
    const target = pickMatchingWorkspaceProject(
      localProjects,
      overview?.repos ?? [],
      activeProject,
    );
    if (!target) {
      toastManager.add({
        title: gt("Add a local repository in the sidebar to start a coding agent."),
        type: "info",
      });
      navigateToCockpit({ section: "kanban", workItemId: card.workItem.id });
      return;
    }

    const prompt = buildWorkItemThreadPrompt({
      workItem: card.workItem,
      project: activeProject,
      changeRequests: card.changeRequests,
      repoFullName: overview?.repos[0]?.repoFullName ?? null,
      locale,
    });
    useCockpitBridgeStore.getState().setPendingThreadWorkItem(card.workItem.id, card.workItem.code);
    closeMobileSidebar();
    void handleNewThread(scopeProjectRef(target.environmentId, target.id), { prompt });
  };

  return (
    <section
      aria-label={gt("Team Space")}
      data-slot="sidebar-team-hub-section"
      className="border-b border-sidebar-border/60 px-2 pb-2.5"
    >
      <button
        type="button"
        aria-expanded={expanded}
        data-testid="sidebar-team-space-toggle"
        onClick={() => setExpanded((current) => !current)}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active"
      >
        <CockpitStatusDot tone="success" ring />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-foreground">
          {activeProject ? `${activeProject.key} · ${activeProject.name}` : <T>Team Space</T>}
        </span>
        {activeCycle ? (
          <span className="shrink-0 rounded-sm border border-success/25 bg-success/10 px-1.5 py-0.5 font-mono text-2xs leading-none font-medium text-success-foreground tabular-nums">
            {`C${activeCycle.number}`}
          </span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform",
            !expanded && "-rotate-90",
          )}
        />
      </button>

      {expanded ? (
        <div className="mt-1.5 flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-1" role="navigation" aria-label={gt("Team Space")}>
            {quickAccessItems.map((item) => {
              const isActive = activeCockpitSection === item.section;
              return (
                <button
                  key={item.section}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => navigateToCockpit({ section: item.section })}
                  className={cn(
                    "flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs font-medium outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset",
                    isActive
                      ? "bg-sidebar-row-selected text-sidebar-foreground shadow-2xs ring-1 ring-inset ring-sidebar-border/70"
                      : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground active:bg-sidebar-row-active",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center",
                      isActive ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
                    )}
                  >
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.badge !== undefined ? (
                    <span
                      className={cn(
                        "shrink-0 font-mono text-3xs tabular-nums",
                        item.emphasis === "error"
                          ? "font-semibold text-destructive"
                          : item.emphasis === "warning"
                            ? "font-semibold text-warning-foreground"
                            : item.emphasis === "primary"
                              ? "font-semibold text-primary"
                              : item.emphasis === "success"
                                ? "font-semibold text-success-foreground"
                                : "text-sidebar-muted-foreground/80",
                      )}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {overview ? (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-1 px-1.5 pb-0.5">
                <span className="text-3xs font-medium tracking-wider text-sidebar-muted-foreground/80 uppercase">
                  <T>Active Tasks</T>
                </span>
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost-muted"
                      aria-label={gt("Open task board")}
                      onClick={() => navigateToCockpit({ section: "kanban" })}
                    />
                  }
                  label={gt("Open task board")}
                >
                  <PlusIcon aria-hidden />
                </SharedTooltipTrigger>
              </div>

              {focusCards.length > 0 ? (
                <ul className="flex flex-col gap-px">
                  {focusCards.map((card) => {
                    const storyPoints = readWorkItemLifecycle(card.workItem).storyPoints;
                    const isTaskActive =
                      cockpitLocation.isCockpit && activeCockpitWorkItemId === card.workItem.id;
                    return (
                      <li key={card.workItem.id} className="group/team-task relative list-none">
                        <button
                          type="button"
                          onClick={() =>
                            navigateToCockpit({ section: "kanban", workItemId: card.workItem.id })
                          }
                          className={cn(
                            "flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active group-hover/team-task:pr-7 group-focus-within/team-task:pr-7 pointer-coarse:pr-7",
                            isTaskActive
                              ? "bg-sidebar-row-selected text-sidebar-foreground"
                              : "text-sidebar-foreground/90",
                          )}
                        >
                          <CockpitPriorityDot priority={card.workItem.priority} showLabel={false} />
                          <span className="shrink-0 font-mono text-2xs font-medium text-sidebar-muted-foreground tabular-nums">
                            {card.workItem.code}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-xs text-sidebar-foreground/90">
                            {card.workItem.title}
                          </span>
                          {storyPoints !== null ? (
                            <span className="shrink-0 font-mono text-3xs text-sidebar-muted-foreground/75 tabular-nums group-hover/team-task:hidden group-focus-within/team-task:hidden pointer-coarse:hidden">
                              {gt("{points}pt", { points: storyPoints })}
                            </span>
                          ) : null}
                        </button>
                        <span className="absolute inset-y-0 right-1 flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/team-task:opacity-100 pointer-coarse:opacity-100">
                          <SharedTooltipTrigger
                            render={
                              <Button
                                size="icon-micro"
                                variant="ghost-muted"
                                aria-label={gt("Start Coding Agent for {code}", {
                                  code: card.workItem.code,
                                })}
                                onClick={() => handleStartCodingAgent(card)}
                              />
                            }
                            label={gt("Start Coding Agent")}
                          >
                            <PlayIcon aria-hidden />
                          </SharedTooltipTrigger>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <button
                  type="button"
                  onClick={() => navigateToCockpit({ section: "kanban" })}
                  className="flex h-7 w-full cursor-pointer items-center rounded-md px-1.5 text-left text-2xs text-sidebar-muted-foreground/80 outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset"
                >
                  <T>No active tasks</T>
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
});
