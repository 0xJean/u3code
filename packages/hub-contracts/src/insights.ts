import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type {
  ChangeRequestAudit,
  CockpitWorkItemCard,
  Project,
  ReleaseCard,
  WorkItemType,
} from "./cockpit.ts";
import {
  deriveWorkItemPipelinePhase,
  readWorkItemLifecycle,
  resolveWorkItemSchedule,
  type PipelinePhase,
} from "./lifecycle.ts";
import { isWorkItemDoneStage } from "./recap.ts";
import type { AgileHorizon } from "./workflow.ts";

export type DeliveryHealthGrade = "excellent" | "healthy" | "watch" | "critical";

export interface HealthPillarScore {
  readonly key: "schedule" | "acceptance" | "pr_quality" | "flow";
  readonly score: number;
  readonly weight: number;
}

export interface StageDistributionDatum {
  readonly phase: PipelinePhase;
  readonly items: number;
  readonly points: number;
  readonly sharePct: number;
  readonly isBottleneck: boolean;
}

export interface VelocityCycleDatum {
  readonly cycleId: string;
  readonly number: number;
  readonly name: string;
  readonly status: "upcoming" | "active" | "completed";
  readonly committedItems: number;
  readonly deliveredItems: number;
  readonly committedPoints: number;
  readonly deliveredPoints: number;
  readonly capacityPoints: number | null;
}

export interface WorkloadMemberDatum {
  readonly key: string;
  readonly kind: "human" | "runner" | "unassigned";
  readonly doneItems: number;
  readonly activeItems: number;
  readonly blockedItems: number;
  readonly totalItems: number;
  readonly donePoints: number;
  readonly activePoints: number;
  readonly blockedPoints: number;
  readonly totalPoints: number;
}

export interface PrQualityBreakdown {
  readonly total: number;
  readonly open: number;
  readonly merged: number;
  readonly cleanReady: number;
  readonly awaitingHuman: number;
  readonly oversized: number;
  readonly blocked: number;
  readonly passRatePct: number;
  readonly totalAdditions: number;
  readonly totalDeletions: number;
}

export interface WorkMixDatum {
  readonly itemType: WorkItemType;
  readonly items: number;
  readonly points: number;
  readonly sharePct: number;
}

export interface HorizonAllocationDatum {
  readonly horizon: AgileHorizon | "unassigned";
  readonly items: number;
  readonly points: number;
  readonly sharePct: number;
}

export interface ScheduleRiskBreakdown {
  readonly onTrack: number;
  readonly atRisk: number;
  readonly overdue: number;
  readonly done: number;
}

export interface CockpitInsightsSummary {
  readonly totalItems: number;
  readonly activeItems: number;
  readonly doneItems: number;
  readonly blockedItems: number;
  readonly totalPoints: number;
  readonly deliveredPoints: number;
  readonly completionRatePct: number;
  readonly verifiedAcCount: number;
  readonly totalAcCount: number;
  readonly acPassRatePct: number;
  readonly averageVelocityPoints: number;
  readonly averageVelocityItems: number;
  readonly featureRatioPct: number;
  readonly healthScore: number;
  readonly healthGrade: DeliveryHealthGrade;
  readonly pillars: ReadonlyArray<HealthPillarScore>;
  readonly stageDistribution: ReadonlyArray<StageDistributionDatum>;
  readonly velocitySeries: ReadonlyArray<VelocityCycleDatum>;
  readonly workloadSeries: ReadonlyArray<WorkloadMemberDatum>;
  readonly prQuality: PrQualityBreakdown;
  readonly workMix: ReadonlyArray<WorkMixDatum>;
  readonly horizonAllocation: ReadonlyArray<HorizonAllocationDatum>;
  readonly scheduleRisk: ScheduleRiskBreakdown;
  readonly activeReleaseCount: number;
  readonly shippedReleaseCount: number;
}

const PIPELINE_PHASES: ReadonlyArray<PipelinePhase> = [
  "intake",
  "prd",
  "prototype",
  "dev",
  "review",
  "release",
  "done",
];

const WORK_ITEM_TYPES: ReadonlyArray<WorkItemType> = [
  "feature",
  "bug",
  "refactor",
  "security",
  "chore",
];

const HORIZON_BUCKETS: ReadonlyArray<AgileHorizon | "unassigned"> = [
  "now",
  "next",
  "later",
  "unassigned",
];

const ISO_DATE_PREFIX_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const PR_LINE_BUDGET = 400;
const MAX_VELOCITY_CYCLES = 6;
const PILLAR_WEIGHT = 0.25;

function readOptionalFilter(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const prefixMatch = ISO_DATE_PREFIX_PATTERN.exec(trimmed);
  if (prefixMatch) {
    const year = Number(prefixMatch[1]);
    const month = Number(prefixMatch[2]);
    const day = Number(prefixMatch[3]);
    const candidate = DateTime.make({ year, month, day });
    if (Option.isSome(candidate)) {
      const parts = DateTime.toPartsUtc(candidate.value);
      if (parts.year === year && parts.month === month && parts.day === day) {
        return `${prefixMatch[1]}-${prefixMatch[2]}-${prefixMatch[3]}`;
      }
    }
    return null;
  }

  const parsed = DateTime.make(trimmed);
  if (Option.isNone(parsed)) return null;
  return DateTime.formatIsoDateUtc(parsed.value);
}

function resolveToday(todayIso?: string): string {
  return normalizeIsoDate(todayIso) ?? DateTime.formatIsoDateUtc(DateTime.nowUnsafe());
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function isCardDone(
  card: CockpitWorkItemCard,
  stageCategoryMap: ReadonlyMap<string, string>,
): boolean {
  const normalized = card.workItem.stage.trim().toLowerCase();
  const category = stageCategoryMap.get(normalized);
  if (category === "done" || category === "cancelled") {
    return true;
  }
  return isWorkItemDoneStage(normalized);
}

function cardChecklistCounts(card: CockpitWorkItemCard): {
  readonly verified: number;
  readonly total: number;
} {
  if (card.checklistTotalCount > 0) {
    return {
      verified: Math.max(0, Math.min(card.checklistVerifiedCount, card.checklistTotalCount)),
      total: card.checklistTotalCount,
    };
  }
  const items = card.workItem.checklistItems;
  if (items.length === 0) {
    return { verified: 0, total: 0 };
  }
  return {
    verified: items.filter((item) => item.verified).length,
    total: items.length,
  };
}

function resolveAssigneeBucket(card: CockpitWorkItemCard): {
  readonly key: string;
  readonly kind: WorkloadMemberDatum["kind"];
} {
  const { assigneeType, assigneeUserId, assigneeRunnerId } = card.workItem;
  if (assigneeType === "human") {
    const cleanUserId = typeof assigneeUserId === "string" ? assigneeUserId.trim() : "";
    if (cleanUserId.length > 0) {
      return { key: cleanUserId, kind: "human" };
    }
  }
  if (assigneeType === "runner") {
    const cleanRunnerId = typeof assigneeRunnerId === "string" ? assigneeRunnerId.trim() : "";
    if (cleanRunnerId.length > 0) {
      return { key: `runner:${cleanRunnerId}`, kind: "runner" };
    }
  }
  return { key: "unassigned", kind: "unassigned" };
}

export function computeCockpitInsights(input: {
  readonly project: Project | null;
  readonly cards: ReadonlyArray<CockpitWorkItemCard>;
  readonly reviewItems?: ReadonlyArray<ChangeRequestAudit> | undefined;
  readonly releases?: ReadonlyArray<ReleaseCard> | undefined;
  readonly filterCycleId?: string | null | undefined;
  readonly filterMilestoneId?: string | null | undefined;
  readonly todayIso?: string | undefined;
}): CockpitInsightsSummary {
  const { project, cards, reviewItems = [], releases = [] } = input;
  const today = resolveToday(input.todayIso);
  const filterCycleId = readOptionalFilter(input.filterCycleId);
  const filterMilestoneId = readOptionalFilter(input.filterMilestoneId);
  const hasScopeFilter = filterCycleId !== null || filterMilestoneId !== null;

  const stages = project?.workflowConfig.stages ?? [];
  const stageCategoryMap = new Map<string, string>(
    stages.map((stage) => [stage.id.trim().toLowerCase(), stage.category]),
  );
  const milestones = project?.workflowConfig.milestones ?? [];
  const milestoneById = new Map(milestones.map((milestone) => [milestone.id, milestone]));
  const cycles = project?.workflowConfig.cycles ?? [];

  const annotatedCards = cards.map((card) => {
    const lifecycle = readWorkItemLifecycle(card.workItem);
    const done = isCardDone(card, stageCategoryMap);
    return {
      card,
      lifecycle,
      done,
      points: lifecycle.storyPoints ?? 0,
    };
  });

  const milestoneFilteredCards =
    filterMilestoneId === null
      ? annotatedCards
      : annotatedCards.filter((entry) => entry.lifecycle.milestoneId === filterMilestoneId);

  const filteredCards =
    filterCycleId === null
      ? milestoneFilteredCards
      : milestoneFilteredCards.filter((entry) => entry.lifecycle.cycleId === filterCycleId);

  const stageCounts = new Map<PipelinePhase, { items: number; points: number }>(
    PIPELINE_PHASES.map((phase) => [phase, { items: 0, points: 0 }]),
  );
  const workMixCounts = new Map<WorkItemType, { items: number; points: number }>(
    WORK_ITEM_TYPES.map((itemType) => [itemType, { items: 0, points: 0 }]),
  );
  const horizonCounts = new Map<AgileHorizon | "unassigned", { items: number; points: number }>(
    HORIZON_BUCKETS.map((horizon) => [horizon, { items: 0, points: 0 }]),
  );
  const workloadMap = new Map<
    string,
    {
      key: string;
      kind: WorkloadMemberDatum["kind"];
      doneItems: number;
      activeItems: number;
      blockedItems: number;
      totalItems: number;
      donePoints: number;
      activePoints: number;
      blockedPoints: number;
      totalPoints: number;
    }
  >();

  let totalItems = 0;
  let doneItems = 0;
  let blockedItems = 0;
  let totalPoints = 0;
  let deliveredPoints = 0;
  let verifiedAcCount = 0;
  let totalAcCount = 0;
  let onTrackCount = 0;
  let atRiskCount = 0;
  let overdueCount = 0;
  let featureItems = 0;

  for (const { card, lifecycle, done, points } of filteredCards) {
    totalItems += 1;
    totalPoints += points;

    const ac = cardChecklistCounts(card);
    verifiedAcCount += ac.verified;
    totalAcCount += ac.total;

    if (card.workItem.itemType === "feature") {
      featureItems += 1;
    }

    const phase: PipelinePhase = done ? "done" : deriveWorkItemPipelinePhase(card);
    const stageEntry = stageCounts.get(phase);
    if (stageEntry) {
      stageEntry.items += 1;
      stageEntry.points += points;
    }

    const mixEntry = workMixCounts.get(card.workItem.itemType);
    if (mixEntry) {
      mixEntry.items += 1;
      mixEntry.points += points;
    }

    const milestoneHorizon = lifecycle.milestoneId
      ? (milestoneById.get(lifecycle.milestoneId)?.horizon ?? null)
      : null;
    const horizon: AgileHorizon | "unassigned" =
      lifecycle.roadmapHorizon ?? milestoneHorizon ?? "unassigned";
    const horizonEntry = horizonCounts.get(horizon);
    if (horizonEntry) {
      horizonEntry.items += 1;
      horizonEntry.points += points;
    }

    const assignee = resolveAssigneeBucket(card);
    let member = workloadMap.get(assignee.key);
    if (!member) {
      member = {
        key: assignee.key,
        kind: assignee.kind,
        doneItems: 0,
        activeItems: 0,
        blockedItems: 0,
        totalItems: 0,
        donePoints: 0,
        activePoints: 0,
        blockedPoints: 0,
        totalPoints: 0,
      };
      workloadMap.set(assignee.key, member);
    }
    member.totalItems += 1;
    member.totalPoints += points;

    if (done) {
      doneItems += 1;
      deliveredPoints += points;
      member.doneItems += 1;
      member.donePoints += points;
    } else {
      const isBlocked = card.workItem.health === "blocked";
      if (isBlocked) {
        blockedItems += 1;
        member.blockedItems += 1;
        member.blockedPoints += points;
      } else {
        member.activeItems += 1;
        member.activePoints += points;
      }

      const schedule = resolveWorkItemSchedule(card.workItem, today);
      if (schedule.isOverdue) {
        overdueCount += 1;
      } else if (card.workItem.health === "at_risk" || isBlocked) {
        atRiskCount += 1;
      } else {
        onTrackCount += 1;
      }
    }
  }

  const activeItems = totalItems - doneItems;
  const completionRatePct = totalItems === 0 ? 0 : Math.round((doneItems / totalItems) * 100);
  const acPassRatePct =
    totalAcCount === 0 ? 100 : clampPercent(Math.round((verifiedAcCount / totalAcCount) * 100));
  const featureRatioPct = totalItems === 0 ? 0 : Math.round((featureItems / totalItems) * 100);

  let bottleneckPhase: PipelinePhase | null = null;
  let bottleneckItems = 0;
  let bottleneckPoints = -1;
  for (const phase of PIPELINE_PHASES) {
    if (phase === "done") continue;
    const entry = stageCounts.get(phase);
    if (!entry || entry.items <= 0) continue;
    if (
      entry.items > bottleneckItems ||
      (entry.items === bottleneckItems && entry.points > bottleneckPoints)
    ) {
      bottleneckPhase = phase;
      bottleneckItems = entry.items;
      bottleneckPoints = entry.points;
    }
  }

  const stageDistribution: ReadonlyArray<StageDistributionDatum> = PIPELINE_PHASES.map((phase) => {
    const entry = stageCounts.get(phase) ?? { items: 0, points: 0 };
    return {
      phase,
      items: entry.items,
      points: entry.points,
      sharePct: totalItems === 0 ? 0 : Math.round((entry.items / totalItems) * 100),
      isBottleneck: bottleneckPhase === phase,
    };
  });

  const cycleCardStats = new Map<
    string,
    {
      committedItems: number;
      deliveredItems: number;
      committedPoints: number;
      deliveredPoints: number;
    }
  >();
  for (const { lifecycle, done, points } of milestoneFilteredCards) {
    if (!lifecycle.cycleId) continue;
    let stat = cycleCardStats.get(lifecycle.cycleId);
    if (!stat) {
      stat = {
        committedItems: 0,
        deliveredItems: 0,
        committedPoints: 0,
        deliveredPoints: 0,
      };
      cycleCardStats.set(lifecycle.cycleId, stat);
    }
    stat.committedItems += 1;
    stat.committedPoints += points;
    if (done) {
      stat.deliveredItems += 1;
      stat.deliveredPoints += points;
    }
  }

  const sortedCycles = cycles
    .toSorted(
      (a, b) =>
        a.number - b.number || a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id),
    )
    .slice(-MAX_VELOCITY_CYCLES);

  const velocitySeries: ReadonlyArray<VelocityCycleDatum> = sortedCycles.map((cycle) => {
    const stat = cycleCardStats.get(cycle.id);
    const committedItems = stat?.committedItems ?? 0;
    const deliveredItems = stat?.deliveredItems ?? 0;
    const committedPoints = stat?.committedPoints ?? 0;
    const cardDeliveredPoints = stat?.deliveredPoints ?? 0;

    // Only apply cycle-level completedPoints when not filtered to a single milestone.
    const recordedCompletedPoints =
      filterMilestoneId === null &&
      cycle.status === "completed" &&
      typeof cycle.completedPoints === "number" &&
      Number.isFinite(cycle.completedPoints) &&
      cycle.completedPoints >= 0
        ? cycle.completedPoints
        : null;
    const cycleDeliveredPoints =
      recordedCompletedPoints !== null
        ? Math.max(recordedCompletedPoints, cardDeliveredPoints)
        : cardDeliveredPoints;

    const capacityPoints =
      typeof cycle.capacityPoints === "number" &&
      Number.isFinite(cycle.capacityPoints) &&
      cycle.capacityPoints > 0
        ? cycle.capacityPoints
        : null;

    return {
      cycleId: cycle.id,
      number: cycle.number,
      name: cycle.name,
      status: cycle.status,
      committedItems,
      deliveredItems,
      committedPoints,
      deliveredPoints: cycleDeliveredPoints,
      capacityPoints,
    };
  });

  const completedVelocity = velocitySeries.filter((cycle) => cycle.status === "completed");
  const velocityBasis =
    completedVelocity.length > 0
      ? completedVelocity
      : velocitySeries.filter(
          (cycle) =>
            cycle.status === "active" && (cycle.deliveredPoints > 0 || cycle.deliveredItems > 0),
        );
  const averageVelocityPoints =
    velocityBasis.length > 0
      ? Math.round(
          (velocityBasis.reduce((sum, cycle) => sum + cycle.deliveredPoints, 0) /
            velocityBasis.length) *
            10,
        ) / 10
      : 0;
  const averageVelocityItems =
    velocityBasis.length > 0
      ? Math.round(
          (velocityBasis.reduce((sum, cycle) => sum + cycle.deliveredItems, 0) /
            velocityBasis.length) *
            10,
        ) / 10
      : 0;

  const workloadSeries: ReadonlyArray<WorkloadMemberDatum> = [...workloadMap.values()].toSorted(
    (a, b) =>
      b.totalItems - a.totalItems ||
      b.totalPoints - a.totalPoints ||
      (a.kind === "unassigned" ? 1 : 0) - (b.kind === "unassigned" ? 1 : 0) ||
      a.key.localeCompare(b.key),
  );

  const uniquePrMap = new Map<string, ChangeRequestAudit>();
  const filteredCardIds = new Set(filteredCards.map((entry) => entry.card.workItem.id));
  for (const { card } of filteredCards) {
    for (const cr of card.changeRequests) {
      uniquePrMap.set(cr.id, cr);
    }
  }
  if (hasScopeFilter) {
    for (const cr of reviewItems) {
      if (cr.workItemId !== null && filteredCardIds.has(cr.workItemId)) {
        uniquePrMap.set(cr.id, cr);
      }
    }
  } else {
    for (const cr of reviewItems) {
      uniquePrMap.set(cr.id, cr);
    }
  }

  let prOpen = 0;
  let prMerged = 0;
  let prCleanReady = 0;
  let prAwaitingHuman = 0;
  let prOversized = 0;
  let prBlocked = 0;
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const cr of uniquePrMap.values()) {
    const isMerged = cr.state === "merged" || cr.mergedAt !== null;
    const isOpen = !isMerged && (cr.state === "open" || cr.state === "draft");
    if (isMerged) {
      prMerged += 1;
    } else if (isOpen) {
      prOpen += 1;
    }

    totalAdditions += Math.max(0, cr.additions);
    totalDeletions += Math.max(0, cr.deletions);

    if (
      cr.triageBucket === "bot_blocked" ||
      cr.triageBucket === "ci_blocked" ||
      cr.automatedReview.status === "blocking"
    ) {
      prBlocked += 1;
    } else if (cr.isOversized || cr.additions + cr.deletions > PR_LINE_BUDGET) {
      prOversized += 1;
    } else if (isOpen && cr.triageBucket === "ready_for_human_review") {
      prAwaitingHuman += 1;
    } else {
      prCleanReady += 1;
    }
  }

  const prTotal = uniquePrMap.size;
  const prPassRatePct =
    prTotal === 0
      ? 100
      : clampPercent(Math.round(((prTotal - prBlocked - prOversized) / prTotal) * 100));

  const prQuality: PrQualityBreakdown = {
    total: prTotal,
    open: prOpen,
    merged: prMerged,
    cleanReady: prCleanReady,
    awaitingHuman: prAwaitingHuman,
    oversized: prOversized,
    blocked: prBlocked,
    passRatePct: prPassRatePct,
    totalAdditions,
    totalDeletions,
  };

  const workMix: ReadonlyArray<WorkMixDatum> = WORK_ITEM_TYPES.map((itemType) => {
    const entry = workMixCounts.get(itemType) ?? { items: 0, points: 0 };
    return {
      itemType,
      items: entry.items,
      points: entry.points,
      sharePct: totalItems === 0 ? 0 : Math.round((entry.items / totalItems) * 100),
    };
  });

  const horizonAllocation: ReadonlyArray<HorizonAllocationDatum> = HORIZON_BUCKETS.map(
    (horizon) => {
      const entry = horizonCounts.get(horizon) ?? { items: 0, points: 0 };
      return {
        horizon,
        items: entry.items,
        points: entry.points,
        sharePct: totalItems === 0 ? 0 : Math.round((entry.items / totalItems) * 100),
      };
    },
  );

  const scheduleRisk: ScheduleRiskBreakdown = {
    onTrack: onTrackCount,
    atRisk: atRiskCount,
    overdue: overdueCount,
    done: doneItems,
  };

  const scheduleScore =
    activeItems === 0
      ? 100
      : clampPercent(Math.round(((activeItems - overdueCount) / activeItems) * 100));
  const acceptanceScore = acPassRatePct;
  const prQualityScore = prQuality.passRatePct;
  const flowScore =
    activeItems === 0
      ? 100
      : clampPercent(Math.round(((activeItems - blockedItems) / activeItems) * 100));

  const pillars: ReadonlyArray<HealthPillarScore> = [
    { key: "schedule", score: scheduleScore, weight: PILLAR_WEIGHT },
    { key: "acceptance", score: acceptanceScore, weight: PILLAR_WEIGHT },
    { key: "pr_quality", score: prQualityScore, weight: PILLAR_WEIGHT },
    { key: "flow", score: flowScore, weight: PILLAR_WEIGHT },
  ];

  const healthScore = clampPercent(
    Math.round(pillars.reduce((sum, pillar) => sum + pillar.score * pillar.weight, 0)),
  );
  const healthGrade: DeliveryHealthGrade =
    healthScore >= 85
      ? "excellent"
      : healthScore >= 70
        ? "healthy"
        : healthScore >= 50
          ? "watch"
          : "critical";

  let activeReleaseCount = 0;
  let shippedReleaseCount = 0;
  for (const entry of releases) {
    if (entry.release.status === "released") {
      shippedReleaseCount += 1;
    } else if (
      entry.release.status === "planning" ||
      entry.release.status === "staging" ||
      entry.release.status === "ready"
    ) {
      activeReleaseCount += 1;
    }
  }

  return {
    totalItems,
    activeItems,
    doneItems,
    blockedItems,
    totalPoints,
    deliveredPoints,
    completionRatePct,
    verifiedAcCount,
    totalAcCount,
    acPassRatePct,
    averageVelocityPoints,
    averageVelocityItems,
    featureRatioPct,
    healthScore,
    healthGrade,
    pillars,
    stageDistribution,
    velocitySeries,
    workloadSeries,
    prQuality,
    workMix,
    horizonAllocation,
    scheduleRisk,
    activeReleaseCount,
    shippedReleaseCount,
  };
}
