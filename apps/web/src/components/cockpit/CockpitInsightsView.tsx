import {
  computeCockpitInsights,
  type ChangeRequestAudit,
  type CockpitInsightsSummary,
  type CockpitWorkItemCard,
  type DeliveryHealthGrade,
  type HorizonAllocationDatum,
  type PipelinePhase,
  type Project,
  type ReleaseCard,
  type WorkItemType,
} from "@u3code/hub-contracts";
import { T, useGT, Var } from "gt-react";
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  BarChart3Icon,
  BotIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  CompassIcon,
  GaugeIcon,
  InboxIcon,
  LayersIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import type { CockpitSection } from "~/state/cockpitBridgeStore";
import {
  CockpitArtifactIcon,
  CockpitIllustration,
  CockpitStageArtworkIcon,
  CockpitStudioBanner,
} from "./CockpitArtwork";
import {
  CockpitDiffStat,
  CockpitIconBadge,
  CockpitSectionHeader,
  CockpitStatusDot,
  CockpitSurface,
  CockpitSurfaceRow,
  type CockpitIconBadgeTone,
  type CockpitTone,
} from "./CockpitPrimitives";
import { CockpitSwarmAvatar, type CockpitTeamMember } from "./CockpitSwarmAvatar";

export interface CockpitInsightsViewProps {
  readonly project: Project | null;
  readonly cards: ReadonlyArray<CockpitWorkItemCard>;
  readonly reviewItems: ReadonlyArray<ChangeRequestAudit>;
  readonly releases: ReadonlyArray<ReleaseCard>;
  readonly roster: ReadonlyArray<CockpitTeamMember>;
  readonly onNavigateSection: (section: CockpitSection) => void;
  readonly onOpenIntake: () => void;
}

type InsightsMetricUnit = "items" | "points";
type PrSegmentKey = "cleanReady" | "awaitingHuman" | "oversized" | "blocked";
type HealthPillarDatum = CockpitInsightsSummary["pillars"][number];
type StageDatum = CockpitInsightsSummary["stageDistribution"][number];
type VelocityDatum = CockpitInsightsSummary["velocitySeries"][number];
type WorkloadDatum = CockpitInsightsSummary["workloadSeries"][number];

const ALL_SCOPE_VALUE = "__all__";
const MAX_VISIBLE_WORKLOAD_ROWS = 7;
const RAW_USER_ID_PATTERN = /^usr_[a-z0-9_-]+$/i;

interface DonutArcSegment {
  readonly key: string;
  readonly value: number;
  readonly strokeClass: string;
  readonly dashArray: string;
  readonly dashOffset: number;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatVelocityValue(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function buildDonutArcs(
  segments: ReadonlyArray<{
    readonly key: string;
    readonly value: number;
    readonly strokeClass: string;
  }>,
  radius: number,
  gapLength = 3.5,
): ReadonlyArray<DonutArcSegment> {
  const circumference = 2 * Math.PI * radius;
  const active = segments.filter((segment) => segment.value > 0);
  const total = active.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0 || active.length === 0) return [];

  if (active.length === 1) {
    const only = active[0];
    if (!only) return [];
    return [
      {
        key: only.key,
        value: only.value,
        strokeClass: only.strokeClass,
        dashArray: `${circumference.toFixed(2)} 0`,
        dashOffset: 0,
      },
    ];
  }

  const totalGap = gapLength * active.length;
  const usable = Math.max(1, circumference - totalGap);
  const minArc = Math.min(5, usable / active.length);
  const rawArcs = active.map((segment) => Math.max(minArc, (segment.value / total) * usable));
  const rawSum = rawArcs.reduce((sum, length) => sum + length, 0);
  const scale = usable / rawSum;

  let offsetCursor = 0;
  return active.map((segment, index) => {
    const arcLength = Math.max(1, (rawArcs[index] ?? minArc) * scale);
    const dashOffset = -offsetCursor;
    offsetCursor += arcLength + gapLength;
    return {
      key: segment.key,
      value: segment.value,
      strokeClass: segment.strokeClass,
      dashArray: `${arcLength.toFixed(2)} ${(circumference - arcLength).toFixed(2)}`,
      dashOffset,
    };
  });
}

function healthGradeStrokeClass(grade: DeliveryHealthGrade): string {
  switch (grade) {
    case "excellent":
      return "stroke-success";
    case "healthy":
      return "stroke-primary";
    case "watch":
      return "stroke-warning";
    case "critical":
      return "stroke-destructive";
  }
}

function healthGradeBadgeVariant(
  grade: DeliveryHealthGrade,
): "success" | "info" | "warning" | "error" {
  switch (grade) {
    case "excellent":
      return "success";
    case "healthy":
      return "info";
    case "watch":
      return "warning";
    case "critical":
      return "error";
  }
}

function healthGradeIconTone(grade: DeliveryHealthGrade): CockpitIconBadgeTone {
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

function healthGradeDotTone(grade: DeliveryHealthGrade): CockpitTone {
  switch (grade) {
    case "excellent":
      return "success";
    case "healthy":
      return "info";
    case "watch":
      return "warning";
    case "critical":
      return "error";
  }
}

function healthGradeLabel(grade: DeliveryHealthGrade, gt: ReturnType<typeof useGT>): string {
  switch (grade) {
    case "excellent":
      return gt("Excellent", { $context: "delivery health grade" });
    case "healthy":
      return gt("Healthy", { $context: "delivery health grade" });
    case "watch":
      return gt("Needs Watch", { $context: "delivery health grade" });
    case "critical":
      return gt("At Risk", { $context: "delivery health grade" });
  }
}

function pillarBarClass(score: number): string {
  if (score >= 85) return "bg-success";
  if (score >= 70) return "bg-primary";
  if (score >= 50) return "bg-warning";
  return "bg-destructive";
}

function pillarLabel(key: HealthPillarDatum["key"], gt: ReturnType<typeof useGT>): string {
  switch (key) {
    case "schedule":
      return gt("Schedule");
    case "acceptance":
      return gt("Acceptance");
    case "pr_quality":
      return gt("PR Quality");
    case "flow":
      return gt("Blocker-Free Flow");
  }
}

function pillarTargetSection(key: HealthPillarDatum["key"]): CockpitSection {
  switch (key) {
    case "schedule":
      return "gantt";
    case "acceptance":
      return "kanban";
    case "pr_quality":
      return "pr_reviews";
    case "flow":
      return "kanban";
  }
}

function pipelinePhaseLabel(phase: PipelinePhase, gt: ReturnType<typeof useGT>): string {
  switch (phase) {
    case "intake":
      return gt("Intake");
    case "prd":
      return gt("PRD");
    case "prototype":
      return gt("Prototype");
    case "dev":
      return gt("Dev");
    case "review":
      return gt("Review");
    case "release":
      return gt("Release");
    case "done":
      return gt("Done", { $context: "work item pipeline stage" });
  }
}

function pipelinePhaseTargetSection(phase: PipelinePhase): CockpitSection {
  if (phase === "review") return "pr_reviews";
  if (phase === "release") return "releases";
  return "kanban";
}

function pipelinePhaseBarFillClass(datum: StageDatum, value: number): string {
  if (datum.isBottleneck) return "fill-warning";
  if (value <= 0) return "fill-muted-foreground/20";
  switch (datum.phase) {
    case "done":
      return "fill-success";
    case "release":
      return "fill-info";
    case "review":
      return "fill-guest";
    default:
      return "fill-primary";
  }
}

function renderPhaseIcon(phase: PipelinePhase) {
  if (phase === "done") {
    return <CheckCircle2Icon aria-hidden className="size-3.5 shrink-0 text-success-foreground" />;
  }
  return <CockpitStageArtworkIcon className="size-3.5 shrink-0" stage={phase} />;
}

function workTypeLabel(itemType: WorkItemType, gt: ReturnType<typeof useGT>): string {
  switch (itemType) {
    case "feature":
      return gt("Feature");
    case "bug":
      return gt("Bug");
    case "refactor":
      return gt("Refactor");
    case "security":
      return gt("Security");
    case "chore":
      return gt("Chore");
  }
}

function workTypeStrokeClass(itemType: WorkItemType): string {
  switch (itemType) {
    case "feature":
      return "stroke-primary";
    case "bug":
      return "stroke-destructive";
    case "refactor":
      return "stroke-guest";
    case "security":
      return "stroke-warning";
    case "chore":
      return "stroke-muted-foreground/60";
  }
}

function workTypeDotClass(itemType: WorkItemType): string {
  switch (itemType) {
    case "feature":
      return "bg-primary";
    case "bug":
      return "bg-destructive";
    case "refactor":
      return "bg-guest";
    case "security":
      return "bg-warning";
    case "chore":
      return "bg-muted-foreground/60";
  }
}

function workTypeIconClass(itemType: WorkItemType): string {
  switch (itemType) {
    case "feature":
      return "text-primary";
    case "bug":
      return "text-destructive";
    case "refactor":
      return "text-guest-foreground";
    case "security":
      return "text-warning-foreground";
    case "chore":
      return "text-muted-foreground";
  }
}

function horizonLabel(
  horizon: HorizonAllocationDatum["horizon"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (horizon) {
    case "now":
      return gt("Now", { $context: "roadmap horizon" });
    case "next":
      return gt("Next", { $context: "roadmap horizon" });
    case "later":
      return gt("Later", { $context: "roadmap horizon" });
    case "unassigned":
      return gt("Unassigned");
  }
}

function horizonBarClass(horizon: HorizonAllocationDatum["horizon"]): string {
  switch (horizon) {
    case "now":
      return "bg-primary";
    case "next":
      return "bg-info";
    case "later":
      return "bg-guest";
    case "unassigned":
      return "bg-muted-foreground/35";
  }
}

function cycleStatusDotTone(status: VelocityDatum["status"]): CockpitTone {
  switch (status) {
    case "active":
      return "success";
    case "upcoming":
      return "info";
    case "completed":
      return "neutral";
  }
}

function resolveWorkloadIdentity(
  datum: WorkloadDatum,
  roster: ReadonlyArray<CockpitTeamMember>,
  gt: ReturnType<typeof useGT>,
): {
  readonly displayName: string;
  readonly handle: string;
  readonly avatarKind: "human" | "agent" | "unassigned";
  readonly presence: "working" | "standing_by" | undefined;
} {
  if (datum.kind === "unassigned") {
    return {
      displayName: gt("Unassigned"),
      handle: "unassigned",
      avatarKind: "unassigned",
      presence: undefined,
    };
  }

  if (datum.kind === "runner") {
    const rawRunner = datum.key.startsWith("runner:")
      ? datum.key.slice("runner:".length).trim()
      : datum.key.trim();
    const normalized = rawRunner.toLowerCase().replace(/^@+/, "");
    const matched =
      roster.find(
        (member) =>
          member.id === datum.key ||
          member.handle === normalized ||
          member.displayName.toLowerCase() === normalized,
      ) ?? null;
    const fallbackName = rawRunner || gt("AI Agent");
    return {
      displayName: matched?.displayName ?? fallbackName,
      handle: matched?.handle ?? (normalized || "agent"),
      avatarKind: "agent",
      presence: matched?.state,
    };
  }

  const normalizedKey = datum.key.trim().toLowerCase();
  const matched =
    roster.find((member) => member.id === datum.key || member.handle === normalizedKey) ?? null;
  if (matched) {
    return {
      displayName: matched.displayName,
      handle: matched.handle,
      avatarKind: matched.kind,
      presence: matched.state,
    };
  }
  const safeLabel = RAW_USER_ID_PATTERN.test(datum.key) ? gt("Team Member") : datum.key;
  return {
    displayName: safeLabel,
    handle: RAW_USER_ID_PATTERN.test(datum.key) ? "member" : normalizedKey || "member",
    avatarKind: "human",
    presence: undefined,
  };
}

function formatMetricAmount(
  value: number,
  metricUnit: InsightsMetricUnit,
  gt: ReturnType<typeof useGT>,
): string {
  if (metricUnit === "points") {
    return gt("{count} pt", { count: value });
  }
  return gt("{count, plural, one {{count} item} other {{count} items}}", { count: value });
}

function formatShortMetric(
  value: number,
  metricUnit: InsightsMetricUnit,
  gt: ReturnType<typeof useGT>,
): string {
  return metricUnit === "points" ? gt("{count} pt", { count: value }) : String(value);
}

function DeliveryHealthGaugeCard({
  summary,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const score = clampPct(summary.healthScore);
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - score / 100);
  const strokeClass = healthGradeStrokeClass(summary.healthGrade);
  const gradeLabel = healthGradeLabel(summary.healthGrade, gt);

  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5 lg:col-span-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone={healthGradeIconTone(summary.healthGrade)}>
            <ShieldCheckIcon />
          </CockpitIconBadge>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">
              <T>Delivery Health</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground">
              <T>Composite score across 4 live pillars</T>
            </p>
          </div>
        </div>
        <Badge size="sm" variant={healthGradeBadgeVariant(summary.healthGrade)}>
          {gradeLabel}
        </Badge>
      </div>

      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
        <div
          aria-label={gt("Delivery health score {score} out of 100, {grade}", {
            score,
            grade: gradeLabel,
          })}
          className="relative flex size-38 shrink-0 items-center justify-center"
          role="img"
        >
          <svg aria-hidden="true" className="size-full" viewBox="0 0 160 160">
            <circle
              className="stroke-border/55"
              cx={80}
              cy={80}
              fill="none"
              r={70}
              strokeDasharray="2 6"
              strokeWidth={1.5}
            />
            <circle
              className="stroke-muted/80"
              cx={80}
              cy={80}
              fill="none"
              r={radius}
              strokeWidth={12}
            />
            {score > 0 ? (
              <>
                <circle
                  className={cn(strokeClass, "opacity-15")}
                  cx={80}
                  cy={80}
                  fill="none"
                  r={radius}
                  strokeDasharray={circumference.toFixed(2)}
                  strokeDashoffset={dashOffset.toFixed(2)}
                  strokeLinecap="round"
                  strokeWidth={18}
                  transform="rotate(-90 80 80)"
                />
                <circle
                  className={cn(strokeClass, "transition-[stroke-dashoffset] duration-300")}
                  cx={80}
                  cy={80}
                  fill="none"
                  r={radius}
                  strokeDasharray={circumference.toFixed(2)}
                  strokeDashoffset={dashOffset.toFixed(2)}
                  strokeLinecap="round"
                  strokeWidth={12}
                  transform="rotate(-90 80 80)"
                />
              </>
            ) : null}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-3xl leading-none font-semibold tracking-tight text-foreground tabular-nums">
              {score}
            </span>
            <span className="mt-1 font-mono text-3xs text-muted-foreground tabular-nums">
              <T>/ 100</T>
            </span>
          </div>
        </div>

        <div className="w-full min-w-0 flex-1 space-y-2">
          {summary.pillars.map((pillar) => {
            const pillarPct = clampPct(pillar.score);
            const weightPct = Math.round(pillar.weight * 100);
            const target = pillarTargetSection(pillar.key);
            return (
              <button
                key={pillar.key}
                className="group block w-full cursor-pointer rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                type="button"
                onClick={() => onNavigateSection(target)}
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-foreground">
                    {pillarLabel(pillar.key, gt)}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-2xs tabular-nums">
                    <span className="text-muted-foreground/70">
                      {gt("{pct}%", { pct: weightPct })}
                    </span>
                    <span className="font-semibold text-foreground">
                      {gt("{pct}%", { pct: pillarPct })}
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/75">
                  <div
                    className={cn(
                      "h-full rounded-full transition-[width] duration-300",
                      pillarBarClass(pillarPct),
                    )}
                    style={{ width: `${pillarPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ExecutiveKpiGrid({
  summary,
  metricUnit,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly metricUnit: InsightsMetricUnit;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const pointsCompletionPct =
    summary.totalPoints > 0
      ? clampPct((summary.deliveredPoints / summary.totalPoints) * 100)
      : summary.completionRatePct;
  const displayedCompletionPct =
    metricUnit === "points" ? pointsCompletionPct : clampPct(summary.completionRatePct);
  const featurePct = clampPct(summary.featureRatioPct);
  const maintenancePct = Math.max(0, 100 - featurePct);
  const prPassPct = clampPct(summary.prQuality.passRatePct);
  const prTone: CockpitIconBadgeTone =
    summary.prQuality.blocked > 0
      ? "error"
      : summary.prQuality.oversized > 0
        ? "warning"
        : "success";

  const velocitySparkValues = summary.velocitySeries.map((cycle) =>
    metricUnit === "points" ? cycle.deliveredPoints : cycle.deliveredItems,
  );
  const velocitySparkMax = Math.max(1, ...velocitySparkValues);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:col-span-7">
      <button
        className="group flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-4 text-left shadow-xs ring-1 ring-inset ring-foreground/5 transition-colors hover:border-border hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        type="button"
        onClick={() => onNavigateSection("kanban")}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CockpitIconBadge size="sm" tone="success">
              <CheckCircle2Icon />
            </CockpitIconBadge>
            <span className="text-xs font-medium text-muted-foreground">
              <T>Completion Rate</T>
            </span>
          </div>
          <ArrowRightIcon
            aria-hidden
            className="size-3.5 text-muted-foreground/55 transition-colors group-hover:text-foreground"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {gt("{pct}%", { pct: displayedCompletionPct })}
            </span>
            <span className="font-mono text-2xs text-muted-foreground tabular-nums">
              {metricUnit === "points"
                ? gt("{done} / {total} pt", {
                    done: summary.deliveredPoints,
                    total: summary.totalPoints,
                  })
                : gt("{done} / {total} done", {
                    done: summary.doneItems,
                    total: summary.totalItems,
                  })}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/75">
            <div
              className="h-full rounded-full bg-success transition-[width] duration-300"
              style={{ width: `${displayedCompletionPct}%` }}
            />
          </div>
          <div className="text-2xs text-muted-foreground tabular-nums">
            {summary.totalAcCount > 0 ? (
              <T>
                <Var>{summary.verifiedAcCount}</Var> / <Var>{summary.totalAcCount}</Var> acceptance
                criteria verified (<Var>{summary.acPassRatePct}</Var>%)
              </T>
            ) : (
              <T>
                <Var>{summary.activeItems}</Var> active · <Var>{summary.blockedItems}</Var> blocked
              </T>
            )}
          </div>
        </div>
      </button>

      <button
        className="group flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-4 text-left shadow-xs ring-1 ring-inset ring-foreground/5 transition-colors hover:border-border hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        type="button"
        onClick={() => onNavigateSection("cycles")}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CockpitIconBadge size="sm" tone="primary">
              <GaugeIcon />
            </CockpitIconBadge>
            <span className="text-xs font-medium text-muted-foreground">
              <T>Team Velocity</T>
            </span>
          </div>
          <ArrowRightIcon
            aria-hidden
            className="size-3.5 text-muted-foreground/55 transition-colors group-hover:text-foreground"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {metricUnit === "points"
                  ? formatVelocityValue(summary.averageVelocityPoints)
                  : formatVelocityValue(summary.averageVelocityItems)}
              </span>
              <span className="text-xs text-muted-foreground">
                {metricUnit === "points" ? <T>avg pt/cycle</T> : <T>avg items/cycle</T>}
              </span>
            </div>
            {velocitySparkValues.length > 0 ? (
              <svg aria-hidden="true" className="h-5 w-16 shrink-0" viewBox="0 0 64 20">
                {velocitySparkValues.map((val, idx) => {
                  const slotW = 64 / velocitySparkValues.length;
                  const barW = Math.min(8, Math.max(4, slotW - 3));
                  const barH = val > 0 ? Math.max(4, (val / velocitySparkMax) * 18) : 2;
                  const cycle = summary.velocitySeries[idx];
                  return (
                    <rect
                      key={cycle?.cycleId ?? idx}
                      className={
                        cycle?.status === "completed" ? "fill-success/85" : "fill-primary/85"
                      }
                      height={barH}
                      rx={1.5}
                      width={barW}
                      x={idx * slotW + (slotW - barW) / 2}
                      y={20 - barH}
                    />
                  );
                })}
              </svg>
            ) : null}
          </div>
          <div className="text-2xs text-muted-foreground tabular-nums">
            {metricUnit === "points" ? (
              <T>
                <Var>{formatVelocityValue(summary.averageVelocityItems)}</Var> items/cycle across{" "}
                <Var>{summary.velocitySeries.length}</Var> tracked cycles
              </T>
            ) : (
              <T>
                <Var>{formatVelocityValue(summary.averageVelocityPoints)}</Var> avg pt/cycle across{" "}
                <Var>{summary.velocitySeries.length}</Var> tracked cycles
              </T>
            )}
          </div>
        </div>
      </button>

      <button
        className="group flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-4 text-left shadow-xs ring-1 ring-inset ring-foreground/5 transition-colors hover:border-border hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        type="button"
        onClick={() => onNavigateSection("pr_reviews")}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CockpitIconBadge size="sm" tone={prTone}>
              <CockpitStageArtworkIcon stage="pr" />
            </CockpitIconBadge>
            <span className="text-xs font-medium text-muted-foreground">
              <T>PR First-Pass Rate</T>
            </span>
          </div>
          <ArrowRightIcon
            aria-hidden
            className="size-3.5 text-muted-foreground/55 transition-colors group-hover:text-foreground"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {gt("{pct}%", { pct: prPassPct })}
            </span>
            <span className="font-mono text-2xs text-muted-foreground tabular-nums">
              <T>
                <Var>{summary.prQuality.open}</Var> open · <Var>{summary.prQuality.merged}</Var>{" "}
                merged
              </T>
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/75">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-300",
                pillarBarClass(prPassPct),
              )}
              style={{ width: `${prPassPct}%` }}
            />
          </div>
          <div className="text-2xs text-muted-foreground tabular-nums">
            {summary.prQuality.blocked > 0 || summary.prQuality.oversized > 0 ? (
              <T>
                <Var>{summary.prQuality.blocked}</Var> blocked ·{" "}
                <Var>{summary.prQuality.oversized}</Var> oversized
              </T>
            ) : (
              <T>Zero guardrail blockers across audited PRs</T>
            )}
          </div>
        </div>
      </button>

      <button
        className="group flex min-w-0 cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-4 text-left shadow-xs ring-1 ring-inset ring-foreground/5 transition-colors hover:border-border hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        type="button"
        onClick={() => onNavigateSection("roadmap")}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CockpitIconBadge size="sm" tone="violet">
              <LayersIcon />
            </CockpitIconBadge>
            <span className="text-xs font-medium text-muted-foreground">
              <T>Feature Investment</T>
            </span>
          </div>
          <ArrowRightIcon
            aria-hidden
            className="size-3.5 text-muted-foreground/55 transition-colors group-hover:text-foreground"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {gt("{pct}%", { pct: featurePct })}
            </span>
            <span className="font-mono text-2xs text-muted-foreground tabular-nums">
              <T>
                <Var>{maintenancePct}</Var>% bugs &amp; debt
              </T>
            </span>
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted/75">
            <div
              className="h-full bg-primary transition-[width] duration-300"
              style={{ width: `${featurePct}%` }}
            />
            <div
              className="h-full bg-guest/70 transition-[width] duration-300"
              style={{ width: `${maintenancePct}%` }}
            />
          </div>
          <div className="text-2xs text-muted-foreground">
            <T>Product features vs. maintenance &amp; reliability</T>
          </div>
        </div>
      </button>
    </div>
  );
}

function PipelineStageDistributionCard({
  summary,
  metricUnit,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly metricUnit: InsightsMetricUnit;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const [hoveredPhase, setHoveredPhase] = useState<PipelinePhase | null>(null);

  const stages = summary.stageDistribution;
  const bottleneck = stages.find((datum) => datum.isBottleneck) ?? null;
  const totalUnitValue = stages.reduce(
    (sum, datum) => sum + (metricUnit === "points" ? datum.points : datum.items),
    0,
  );
  const maxStageValue = Math.max(
    1,
    ...stages.map((datum) => (metricUnit === "points" ? datum.points : datum.items)),
  );
  const hoveredDatum = hoveredPhase
    ? (stages.find((datum) => datum.phase === hoveredPhase) ?? null)
    : null;

  const chartWidth = 420;
  const chartHeight = 148;
  const padTop = 12;
  const padBottom = 6;
  const plotHeight = chartHeight - padTop - padBottom;
  const slotWidth = stages.length > 0 ? chartWidth / stages.length : chartWidth;
  const barWidth = Math.min(30, Math.max(18, slotWidth * 0.54));

  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5 xl:col-span-6">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone="primary">
            <CockpitStageArtworkIcon stage="dev" />
          </CockpitIconBadge>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">
              <T>Pipeline Flow &amp; Bottlenecks</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground tabular-nums">
              <T>
                <Var>{formatMetricAmount(totalUnitValue, metricUnit, gt)}</Var> distributed across 7
                delivery stages
              </T>
            </p>
          </div>
        </div>
        {bottleneck ? (
          <Badge size="sm" variant="warning">
            <AlertTriangleIcon />
            <T>
              Bottleneck: <Var>{pipelinePhaseLabel(bottleneck.phase, gt)}</Var>
            </T>
          </Badge>
        ) : (
          <Badge size="sm" variant="success">
            <T>Flow Clear</T>
          </Badge>
        )}
      </div>

      <div className="space-y-2">
        <div className="grid grid-cols-7 gap-1 px-1 text-center">
          {stages.map((datum) => {
            const value = metricUnit === "points" ? datum.points : datum.items;
            const isActive = hoveredPhase === datum.phase;
            return (
              <div
                key={datum.phase}
                className={cn(
                  "truncate font-mono text-2xs tabular-nums transition-opacity",
                  datum.isBottleneck
                    ? "font-semibold text-warning-foreground"
                    : value > 0
                      ? "font-medium text-foreground"
                      : "text-muted-foreground/50",
                  hoveredPhase !== null && !isActive && "opacity-45",
                )}
              >
                {formatShortMetric(value, metricUnit, gt)}
              </div>
            );
          })}
        </div>

        <div className="relative h-38 rounded-xl border border-border/45 bg-background/55 px-1 py-1.5">
          <svg
            aria-hidden="true"
            className="h-full w-full"
            preserveAspectRatio="none"
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          >
            {[0.25, 0.5, 0.75, 1].map((fraction) => {
              const y = padTop + plotHeight * (1 - fraction);
              return (
                <line
                  key={fraction}
                  className="stroke-border/40"
                  strokeDasharray="3 4"
                  strokeWidth={1}
                  x1={0}
                  x2={chartWidth}
                  y1={y}
                  y2={y}
                />
              );
            })}
            <line
              className="stroke-border/75"
              strokeWidth={1}
              x1={0}
              x2={chartWidth}
              y1={padTop + plotHeight}
              y2={padTop + plotHeight}
            />

            {stages.map((datum, index) => {
              const value = metricUnit === "points" ? datum.points : datum.items;
              const cx = (index + 0.5) * slotWidth;
              const x = cx - barWidth / 2;
              const barHeight = value > 0 ? Math.max(8, (value / maxStageValue) * plotHeight) : 4;
              const y = padTop + plotHeight - barHeight;
              const isDimmed = hoveredPhase !== null && hoveredPhase !== datum.phase;

              return (
                <g
                  key={datum.phase}
                  className={cn("transition-opacity duration-150", isDimmed && "opacity-40")}
                >
                  <rect
                    className={datum.isBottleneck ? "fill-warning/10" : "fill-muted/35"}
                    height={plotHeight}
                    rx={4}
                    width={barWidth}
                    x={x}
                    y={padTop}
                  />
                  <rect
                    className={pipelinePhaseBarFillClass(datum, value)}
                    height={barHeight}
                    rx={4}
                    width={barWidth}
                    x={x}
                    y={y}
                  />
                </g>
              );
            })}
          </svg>

          <div className="absolute inset-0 grid grid-cols-7 gap-1 px-1 py-1.5">
            {stages.map((datum) => {
              const value = metricUnit === "points" ? datum.points : datum.items;
              const label = pipelinePhaseLabel(datum.phase, gt);
              return (
                <button
                  key={datum.phase}
                  aria-label={gt("Open {stage} stage ({amount})", {
                    stage: label,
                    amount: formatMetricAmount(value, metricUnit, gt),
                  })}
                  className="h-full w-full cursor-pointer rounded-lg transition-colors hover:bg-foreground/4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  tabIndex={-1}
                  type="button"
                  onClick={() => onNavigateSection(pipelinePhaseTargetSection(datum.phase))}
                  onMouseEnter={() => setHoveredPhase(datum.phase)}
                  onMouseLeave={() => setHoveredPhase(null)}
                />
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 px-0.5">
          {stages.map((datum) => {
            const value = metricUnit === "points" ? datum.points : datum.items;
            const sharePct =
              metricUnit === "points"
                ? totalUnitValue > 0
                  ? Math.round((value / totalUnitValue) * 100)
                  : 0
                : clampPct(datum.sharePct);
            const isHovered = hoveredPhase === datum.phase;
            return (
              <button
                key={datum.phase}
                className={cn(
                  "flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isHovered ? "bg-accent/65 text-foreground" : "hover:bg-accent/40",
                )}
                type="button"
                onBlur={() => setHoveredPhase(null)}
                onClick={() => onNavigateSection(pipelinePhaseTargetSection(datum.phase))}
                onFocus={() => setHoveredPhase(datum.phase)}
                onMouseEnter={() => setHoveredPhase(datum.phase)}
                onMouseLeave={() => setHoveredPhase(null)}
              >
                <span
                  className={cn(
                    datum.isBottleneck ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                >
                  {renderPhaseIcon(datum.phase)}
                </span>
                <span className="max-w-full truncate text-3xs font-medium text-foreground">
                  {pipelinePhaseLabel(datum.phase, gt)}
                </span>
                <span className="font-mono text-3xs text-muted-foreground tabular-nums">
                  {gt("{pct}%", { pct: sharePct })}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-3 text-2xs text-muted-foreground">
        {hoveredDatum ? (
          <span className="tabular-nums text-foreground">
            <T>
              <Var>{pipelinePhaseLabel(hoveredDatum.phase, gt)}</Var>:{" "}
              <Var>{hoveredDatum.items}</Var> items · <Var>{hoveredDatum.points}</Var> pt
            </T>
          </span>
        ) : (
          <span>
            <T>Click any stage column to inspect work items or reviews</T>
          </span>
        )}
        <Button size="xs" variant="ghost-muted" onClick={() => onNavigateSection("kanban")}>
          <T>Kanban</T>
          <ArrowRightIcon />
        </Button>
      </div>
    </div>
  );
}

function CycleVelocityCard({
  summary,
  metricUnit,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly metricUnit: InsightsMetricUnit;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const [hoveredCycleId, setHoveredCycleId] = useState<string | null>(null);

  const series = summary.velocitySeries;
  const avgValue =
    metricUnit === "points" ? summary.averageVelocityPoints : summary.averageVelocityItems;
  const hoveredCycle = hoveredCycleId
    ? (series.find((cycle) => cycle.cycleId === hoveredCycleId) ?? null)
    : null;

  const chartWidth = 420;
  const chartHeight = 176;
  const padTop = 16;
  const padBottom = 10;
  const padLeft = 10;
  const padRight = 10;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const baseY = padTop + plotHeight;

  let maxRawValue = Math.max(1, avgValue);
  for (const cycle of series) {
    const committed = metricUnit === "points" ? cycle.committedPoints : cycle.committedItems;
    const delivered = metricUnit === "points" ? cycle.deliveredPoints : cycle.deliveredItems;
    if (committed > maxRawValue) maxRawValue = committed;
    if (delivered > maxRawValue) maxRawValue = delivered;
    if (metricUnit === "points" && cycle.capacityPoints && cycle.capacityPoints > maxRawValue) {
      maxRawValue = cycle.capacityPoints;
    }
  }
  const yCeiling = maxRawValue * 1.15;
  const toHeight = (value: number): number => {
    if (value <= 0) return 3;
    return Math.max(6, (value / yCeiling) * plotHeight);
  };
  const avgY = baseY - (avgValue / yCeiling) * plotHeight;
  const slotWidth = series.length > 0 ? plotWidth / series.length : plotWidth;
  const barWidth = Math.min(22, Math.max(10, slotWidth * 0.27));
  const barGap = 4;

  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5 xl:col-span-6">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone="info">
            <BarChart3Icon />
          </CockpitIconBadge>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">
              <T>Cycle Velocity</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground">
              <T>Committed vs. delivered with average baseline</T>
            </p>
          </div>
        </div>
        {series.length > 0 ? (
          <Badge size="sm" variant="info">
            {metricUnit === "points" ? (
              <T>
                Avg <Var>{formatVelocityValue(avgValue)}</Var> pt
              </T>
            ) : (
              <T>
                Avg <Var>{formatVelocityValue(avgValue)}</Var> items
              </T>
            )}
          </Badge>
        ) : null}
      </div>

      {series.length === 0 ? (
        <div className="relative flex flex-1 flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed border-border/70 bg-muted/15 px-5 py-7 text-center">
          <svg
            aria-hidden="true"
            className="pointer-events-none h-16 w-48 opacity-35"
            viewBox="0 0 180 64"
          >
            <line
              className="stroke-info"
              strokeDasharray="4 4"
              strokeWidth={1.5}
              x1={6}
              x2={174}
              y1={24}
              y2={24}
            />
            {[
              { x: 18, c: 36, d: 28 },
              { x: 64, c: 44, d: 38 },
              { x: 110, c: 40, d: 36 },
              { x: 150, c: 48, d: 44 },
            ].map((bar) => (
              <g key={bar.x}>
                <rect
                  className="fill-muted-foreground/35"
                  height={bar.c}
                  rx={3}
                  width={10}
                  x={bar.x}
                  y={60 - bar.c}
                />
                <rect
                  className="fill-primary/55"
                  height={bar.d}
                  rx={3}
                  width={10}
                  x={bar.x + 12}
                  y={60 - bar.d}
                />
              </g>
            ))}
          </svg>
          <div className="max-w-xs space-y-1">
            <div className="text-xs font-medium text-foreground">
              <T>No sprint cycles tracked yet</T>
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              <T>
                Launch your first timeboxed cycle to measure committed scope against delivered
                velocity.
              </T>
            </p>
          </div>
          <Button size="compact" variant="outline" onClick={() => onNavigateSection("cycles")}>
            <PlusIcon />
            <T>Start Cycle 1</T>
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="relative rounded-xl border border-border/45 bg-background/55 px-2 py-2">
            <svg
              aria-hidden="true"
              className="h-44 w-full"
              preserveAspectRatio="none"
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            >
              {[0.25, 0.5, 0.75, 1].map((fraction) => {
                const y = padTop + plotHeight * (1 - fraction);
                return (
                  <line
                    key={fraction}
                    className="stroke-border/40"
                    strokeDasharray="3 4"
                    strokeWidth={1}
                    x1={padLeft}
                    x2={padLeft + plotWidth}
                    y1={y}
                    y2={y}
                  />
                );
              })}
              <line
                className="stroke-border/75"
                strokeWidth={1}
                x1={padLeft}
                x2={padLeft + plotWidth}
                y1={baseY}
                y2={baseY}
              />

              {series.map((cycle, index) => {
                const committed =
                  metricUnit === "points" ? cycle.committedPoints : cycle.committedItems;
                const delivered =
                  metricUnit === "points" ? cycle.deliveredPoints : cycle.deliveredItems;
                const committedH = toHeight(committed);
                const deliveredH = toHeight(delivered);
                const cx = padLeft + (index + 0.5) * slotWidth;
                const leftX = cx - barWidth - barGap / 2;
                const rightX = cx + barGap / 2;
                const isDimmed = hoveredCycleId !== null && hoveredCycleId !== cycle.cycleId;

                return (
                  <g
                    key={cycle.cycleId}
                    className={cn("transition-opacity duration-150", isDimmed && "opacity-40")}
                  >
                    <rect
                      className="fill-muted-foreground/30"
                      height={committedH}
                      rx={4}
                      width={barWidth}
                      x={leftX}
                      y={baseY - committedH}
                    />
                    <rect
                      className={cycle.status === "completed" ? "fill-success" : "fill-primary"}
                      height={deliveredH}
                      rx={4}
                      width={barWidth}
                      x={rightX}
                      y={baseY - deliveredH}
                    />
                  </g>
                );
              })}

              {avgValue > 0 ? (
                <g>
                  <line
                    className="stroke-info"
                    strokeDasharray="5 4"
                    strokeWidth={1.75}
                    x1={padLeft}
                    x2={padLeft + plotWidth}
                    y1={avgY}
                    y2={avgY}
                  />
                  <circle className="fill-info" cx={padLeft + plotWidth - 2} cy={avgY} r={3} />
                </g>
              ) : null}
            </svg>
            <div
              className="absolute inset-0 grid px-2 py-2"
              style={{ gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))` }}
            >
              {series.map((cycle) => (
                <button
                  key={cycle.cycleId}
                  aria-label={gt("Inspect {cycle}", { cycle: cycle.name })}
                  className="h-full w-full cursor-pointer rounded-lg transition-colors hover:bg-foreground/4"
                  tabIndex={-1}
                  type="button"
                  onClick={() => onNavigateSection("cycles")}
                  onMouseEnter={() => setHoveredCycleId(cycle.cycleId)}
                  onMouseLeave={() => setHoveredCycleId(null)}
                />
              ))}
            </div>
          </div>

          <div
            className="grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))` }}
          >
            {series.map((cycle) => {
              const committed =
                metricUnit === "points" ? cycle.committedPoints : cycle.committedItems;
              const delivered =
                metricUnit === "points" ? cycle.deliveredPoints : cycle.deliveredItems;
              const isHovered = hoveredCycleId === cycle.cycleId;
              return (
                <button
                  key={cycle.cycleId}
                  className={cn(
                    "flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-lg border px-1.5 py-1.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    isHovered
                      ? "border-border bg-accent/60"
                      : "border-transparent bg-muted/20 hover:border-border/60 hover:bg-accent/35",
                  )}
                  type="button"
                  onBlur={() => setHoveredCycleId(null)}
                  onClick={() => onNavigateSection("cycles")}
                  onFocus={() => setHoveredCycleId(cycle.cycleId)}
                  onMouseEnter={() => setHoveredCycleId(cycle.cycleId)}
                  onMouseLeave={() => setHoveredCycleId(null)}
                >
                  <span className="flex max-w-full items-center gap-1 text-3xs font-medium text-foreground">
                    <CockpitStatusDot tone={cycleStatusDotTone(cycle.status)} />
                    <span className="truncate">{cycle.name}</span>
                  </span>
                  <span className="font-mono text-3xs text-muted-foreground tabular-nums">
                    {gt("{delivered}/{committed}", { delivered, committed })}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-3 text-2xs text-muted-foreground">
        {hoveredCycle ? (
          <span className="tabular-nums text-foreground">
            <T>
              <Var>{hoveredCycle.name}</Var>:{" "}
              <Var>
                {formatShortMetric(
                  metricUnit === "points"
                    ? hoveredCycle.deliveredPoints
                    : hoveredCycle.deliveredItems,
                  metricUnit,
                  gt,
                )}
              </Var>{" "}
              delivered of{" "}
              <Var>
                {formatShortMetric(
                  metricUnit === "points"
                    ? hoveredCycle.committedPoints
                    : hoveredCycle.committedItems,
                  metricUnit,
                  gt,
                )}
              </Var>{" "}
              committed
            </T>
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-xs bg-muted-foreground/30" />
              <T>Committed</T>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-xs bg-primary" />
              <T>Delivered</T>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-xs bg-success" />
              <T>Completed</T>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-3 border-t-2 border-dashed border-info" />
              <T>Average</T>
            </span>
          </div>
        )}
        <Button size="xs" variant="ghost-muted" onClick={() => onNavigateSection("cycles")}>
          <T>Cycles</T>
          <ArrowRightIcon />
        </Button>
      </div>
    </div>
  );
}

function TeamWorkloadCard({
  summary,
  roster,
  metricUnit,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly roster: ReadonlyArray<CockpitTeamMember>;
  readonly metricUnit: InsightsMetricUnit;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const [showAllRows, setShowAllRows] = useState(false);

  const series = summary.workloadSeries;
  const readTotals = (datum: WorkloadDatum) => ({
    done: metricUnit === "points" ? datum.donePoints : datum.doneItems,
    active: metricUnit === "points" ? datum.activePoints : datum.activeItems,
    blocked: metricUnit === "points" ? datum.blockedPoints : datum.blockedItems,
    total: metricUnit === "points" ? datum.totalPoints : datum.totalItems,
  });

  let humanTotal = 0;
  let aiTotal = 0;
  let unassignedTotal = 0;
  let maxRowTotal = 1;

  for (const datum of series) {
    const { total } = readTotals(datum);
    if (total > maxRowTotal) maxRowTotal = total;
    if (datum.kind === "human") {
      humanTotal += total;
    } else if (datum.kind === "runner") {
      aiTotal += total;
    } else {
      unassignedTotal += total;
    }
  }

  const grandTotal = humanTotal + aiTotal + unassignedTotal;
  const humanSharePct = grandTotal > 0 ? Math.round((humanTotal / grandTotal) * 100) : 0;
  const aiSharePct = grandTotal > 0 ? Math.round((aiTotal / grandTotal) * 100) : 0;
  const visibleRows = showAllRows ? series : series.slice(0, MAX_VISIBLE_WORKLOAD_ROWS);
  const hiddenCount = Math.max(0, series.length - visibleRows.length);

  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5 xl:col-span-7">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone="violet">
            <UsersIcon />
          </CockpitIconBadge>
          <button
            className="group min-w-0 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            type="button"
            onClick={() => onNavigateSection("members")}
          >
            <h3 className="truncate text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
              <T>Team &amp; AI Workload</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground tabular-nums">
              {unassignedTotal > 0 ? (
                <T>
                  Humans <Var>{humanSharePct}</Var>% · AI Agents <Var>{aiSharePct}</Var>% ·{" "}
                  <Var>{formatShortMetric(unassignedTotal, metricUnit, gt)}</Var> unassigned
                </T>
              ) : (
                <T>
                  Humans <Var>{humanSharePct}</Var>% · AI Agents <Var>{aiSharePct}</Var>%
                </T>
              )}
            </p>
          </button>
        </div>
        <Button size="xs" variant="ghost-muted" onClick={() => onNavigateSection("members")}>
          <T>Team Roster</T>
          <ArrowRightIcon />
        </Button>
      </div>

      {series.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/15 px-5 py-8 text-center">
          <UsersIcon aria-hidden className="size-5 text-muted-foreground/60" />
          <div className="text-xs font-medium text-foreground">
            <T>No workload recorded in this scope</T>
          </div>
          <p className="max-w-xs text-2xs text-muted-foreground">
            <T>
              Assign work items to teammates or AI coding agents to visualize live load balance.
            </T>
          </p>
        </div>
      ) : (
        <CockpitSurface divided variant="subtle">
          {visibleRows.map((datum) => {
            const counts = readTotals(datum);
            const identity = resolveWorkloadIdentity(datum, roster, gt);
            const rowWidthPct =
              counts.total > 0 ? Math.max(8, (counts.total / maxRowTotal) * 100) : 0;
            const doneShare = counts.total > 0 ? (counts.done / counts.total) * 100 : 0;
            const activeShare = counts.total > 0 ? (counts.active / counts.total) * 100 : 0;
            const blockedShare = counts.total > 0 ? (counts.blocked / counts.total) * 100 : 0;

            return (
              <CockpitSurfaceRow key={datum.key} density="compact" interactive>
                <button
                  className="flex w-full cursor-pointer flex-col gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  type="button"
                  onClick={() => onNavigateSection("members")}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      {identity.avatarKind === "unassigned" ? (
                        <span
                          aria-hidden
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-muted-foreground"
                        >
                          <InboxIcon className="size-3.5" />
                        </span>
                      ) : (
                        <CockpitSwarmAvatar
                          displayName={identity.displayName}
                          handle={identity.handle}
                          kind={identity.avatarKind}
                          presence={identity.presence}
                          size="sm"
                        />
                      )}
                      <span className="truncate text-xs font-medium text-foreground">
                        {identity.displayName}
                      </span>
                      {datum.kind === "runner" ? (
                        <Badge size="sm" variant="info">
                          <BotIcon />
                          <T>AI</T>
                        </Badge>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums">
                      <span className="text-success-foreground">
                        {gt("{count} done", { count: counts.done })}
                      </span>
                      <span className="text-primary">
                        {gt("{count} active", { count: counts.active })}
                      </span>
                      {counts.blocked > 0 ? (
                        <span className="font-semibold text-destructive">
                          {gt("{count} blocked", { count: counts.blocked })}
                        </span>
                      ) : null}
                      <span className="font-semibold text-foreground">
                        {formatShortMetric(counts.total, metricUnit, gt)}
                      </span>
                    </div>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted/65">
                    <div
                      className="flex h-full overflow-hidden rounded-full transition-[width] duration-300"
                      style={{ width: `${rowWidthPct}%` }}
                    >
                      {doneShare > 0 ? (
                        <div className="h-full bg-success" style={{ width: `${doneShare}%` }} />
                      ) : null}
                      {activeShare > 0 ? (
                        <div className="h-full bg-primary" style={{ width: `${activeShare}%` }} />
                      ) : null}
                      {blockedShare > 0 ? (
                        <div
                          className="h-full bg-destructive"
                          style={{ width: `${blockedShare}%` }}
                        />
                      ) : null}
                    </div>
                  </div>
                </button>
              </CockpitSurfaceRow>
            );
          })}
        </CockpitSurface>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-3 text-2xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-success" />
            <T>Done</T>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-primary" />
            <T>In Flight</T>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-destructive" />
            <T>Blocked</T>
          </span>
        </div>

        {hiddenCount > 0 || showAllRows ? (
          <Button size="xs" variant="ghost-muted" onClick={() => setShowAllRows((prev) => !prev)}>
            {showAllRows ? (
              <T>Show Top</T>
            ) : (
              <T>
                Show <Var>{hiddenCount}</Var> more
              </T>
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function PrQualityGuardrailCard({
  summary,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const [hoveredSegment, setHoveredSegment] = useState<PrSegmentKey | null>(null);

  const pr = summary.prQuality;
  const passRatePct = clampPct(pr.passRatePct);
  const segments: ReadonlyArray<{
    readonly key: PrSegmentKey;
    readonly label: string;
    readonly value: number;
    readonly strokeClass: string;
    readonly dotClass: string;
    readonly tone: CockpitTone;
  }> = [
    {
      key: "cleanReady",
      label: gt("Clean & Ready"),
      value: pr.cleanReady,
      strokeClass: "stroke-success",
      dotClass: "bg-success",
      tone: "success",
    },
    {
      key: "awaitingHuman",
      label: gt("Awaiting Review"),
      value: pr.awaitingHuman,
      strokeClass: "stroke-info",
      dotClass: "bg-info",
      tone: "info",
    },
    {
      key: "oversized",
      label: gt("Oversized >400L"),
      value: pr.oversized,
      strokeClass: "stroke-warning",
      dotClass: "bg-warning",
      tone: "warning",
    },
    {
      key: "blocked",
      label: gt("Bot/CI Blocked"),
      value: pr.blocked,
      strokeClass: "stroke-destructive",
      dotClass: "bg-destructive",
      tone: "error",
    },
  ];

  const donutRadius = 50;
  const arcs = buildDonutArcs(segments, donutRadius);
  const segmentSum = segments.reduce((sum, segment) => sum + segment.value, 0);
  const iconTone: CockpitIconBadgeTone =
    pr.blocked > 0 ? "error" : pr.oversized > 0 ? "warning" : "success";

  return (
    <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5 xl:col-span-5">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone={iconTone}>
            <CockpitStageArtworkIcon stage="pr" />
          </CockpitIconBadge>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">
              <T>PR Quality &amp; Guardrails</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground tabular-nums">
              <T>
                <Var>{pr.total}</Var> audited · <Var>{pr.open}</Var> open · <Var>{pr.merged}</Var>{" "}
                merged
              </T>
            </p>
          </div>
        </div>
        <span className="inline-flex items-center rounded-md border border-border/55 bg-muted/25 px-2 py-0.5">
          <CockpitDiffStat additions={pr.totalAdditions} deletions={pr.totalDeletions} />
        </span>
      </div>

      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
        <div
          aria-label={gt("PR quality pass rate {pct}%", { pct: passRatePct })}
          className="relative flex size-35 shrink-0 items-center justify-center"
          role="img"
        >
          <svg aria-hidden="true" className="size-full" viewBox="0 0 140 140">
            <circle
              className="stroke-muted/75"
              cx={70}
              cy={70}
              fill="none"
              r={donutRadius}
              strokeWidth={14}
            />
            {pr.total === 0 ? (
              <circle
                className="stroke-success/30"
                cx={70}
                cy={70}
                fill="none"
                r={donutRadius}
                strokeWidth={14}
              />
            ) : null}
            {arcs.map((arc) => {
              const isHighlighted = hoveredSegment === arc.key;
              const isDimmed = hoveredSegment !== null && !isHighlighted;
              return (
                <circle
                  key={arc.key}
                  className={cn(
                    arc.strokeClass,
                    "transition-opacity duration-150",
                    isDimmed && "opacity-35",
                  )}
                  cx={70}
                  cy={70}
                  fill="none"
                  r={donutRadius}
                  strokeDasharray={arc.dashArray}
                  strokeDashoffset={arc.dashOffset.toFixed(2)}
                  strokeLinecap="butt"
                  strokeWidth={isHighlighted ? 16 : 14}
                  transform="rotate(-90 70 70)"
                />
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-2xl leading-none font-semibold tracking-tight text-foreground tabular-nums">
              {gt("{pct}%", { pct: passRatePct })}
            </span>
            <span className="mt-1 text-3xs font-medium text-muted-foreground">
              <T>Pass Rate</T>
            </span>
          </div>
        </div>

        <div className="w-full min-w-0 flex-1 space-y-1">
          {segments.map((segment) => {
            const sharePct = segmentSum > 0 ? Math.round((segment.value / segmentSum) * 100) : 0;
            const isHovered = hoveredSegment === segment.key;
            return (
              <button
                key={segment.key}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isHovered ? "bg-accent/65" : "hover:bg-accent/35",
                )}
                type="button"
                onBlur={() => setHoveredSegment(null)}
                onClick={() => onNavigateSection("pr_reviews")}
                onFocus={() => setHoveredSegment(segment.key)}
                onMouseEnter={() => setHoveredSegment(segment.key)}
                onMouseLeave={() => setHoveredSegment(null)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <CockpitStatusDot tone={segment.tone} />
                  <span className="truncate font-medium text-foreground">{segment.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums">
                  <span className="font-semibold text-foreground">{segment.value}</span>
                  <span className="w-8 text-right text-muted-foreground">
                    {gt("{pct}%", { pct: sharePct })}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-3">
        <span className="text-2xs text-muted-foreground">
          {pr.total === 0 ? (
            <T>No pull requests linked to this scope yet</T>
          ) : pr.blocked === 0 && pr.oversized === 0 ? (
            <T>All PRs satisfy size and automated review guardrails</T>
          ) : (
            <T>
              <Var>{pr.blocked + pr.oversized}</Var> PRs require guardrail attention
            </T>
          )}
        </span>
        <Button size="compact" variant="outline" onClick={() => onNavigateSection("pr_reviews")}>
          <T>Open PR Reviews</T>
          <ArrowRightIcon />
        </Button>
      </div>
    </div>
  );
}

function StrategicPortfolioCard({
  summary,
  metricUnit,
  onNavigateSection,
}: {
  readonly summary: CockpitInsightsSummary;
  readonly metricUnit: InsightsMetricUnit;
  readonly onNavigateSection: (section: CockpitSection) => void;
}) {
  const gt = useGT();
  const [hoveredWorkType, setHoveredWorkType] = useState<WorkItemType | null>(null);

  const mixTotal = summary.workMix.reduce(
    (sum, datum) => sum + (metricUnit === "points" ? datum.points : datum.items),
    0,
  );
  const mixDonutRadius = 50;
  const mixArcs = buildDonutArcs(
    summary.workMix.map((datum) => ({
      key: datum.itemType,
      value: metricUnit === "points" ? datum.points : datum.items,
      strokeClass: workTypeStrokeClass(datum.itemType),
    })),
    mixDonutRadius,
  );

  const horizonTotal = summary.horizonAllocation.reduce(
    (sum, datum) => sum + (metricUnit === "points" ? datum.points : datum.items),
    0,
  );

  const scheduleRisk = summary.scheduleRisk;
  const scheduleTotal =
    scheduleRisk.onTrack + scheduleRisk.atRisk + scheduleRisk.overdue + scheduleRisk.done;
  const scheduleTiles: ReadonlyArray<{
    readonly key: "onTrack" | "atRisk" | "overdue" | "done";
    readonly label: string;
    readonly count: number;
    readonly tone: CockpitTone;
    readonly barClass: string;
    readonly valueClass: string;
  }> = [
    {
      key: "onTrack",
      label: gt("On Track"),
      count: scheduleRisk.onTrack,
      tone: "success",
      barClass: "bg-success",
      valueClass: "text-success-foreground",
    },
    {
      key: "atRisk",
      label: gt("At Risk"),
      count: scheduleRisk.atRisk,
      tone: "warning",
      barClass: "bg-warning",
      valueClass: "text-warning-foreground",
    },
    {
      key: "overdue",
      label: gt("Overdue"),
      count: scheduleRisk.overdue,
      tone: "error",
      barClass: "bg-destructive",
      valueClass: "text-destructive",
    },
    {
      key: "done",
      label: gt("Done", { $context: "schedule status" }),
      count: scheduleRisk.done,
      tone: "info",
      barClass: "bg-info",
      valueClass: "text-info-foreground",
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border/60 bg-linear-to-b from-card/85 to-card/45 p-5 shadow-xs ring-1 ring-inset ring-foreground/5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <CockpitIconBadge size="sm" tone="info">
            <CompassIcon />
          </CockpitIconBadge>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">
              <T>Work Type Mix, Horizon Allocation &amp; Schedule Risk</T>
            </h3>
            <p className="truncate text-2xs text-muted-foreground">
              <T>Product vs. maintenance mix alongside strategic horizons and deadline risk</T>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="ghost-muted" onClick={() => onNavigateSection("roadmap")}>
            <T>Roadmap</T>
            <ArrowRightIcon />
          </Button>
          <Button size="xs" variant="ghost-muted" onClick={() => onNavigateSection("gantt")}>
            <T>Timeline</T>
            <ArrowRightIcon />
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-border/45 bg-background/50 p-4 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              <T>Work Type Mix</T>
            </span>
            <Badge size="sm" variant="secondary">
              <T>
                <Var>{clampPct(summary.featureRatioPct)}</Var>% Features
              </T>
            </Badge>
          </div>

          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
            <div
              aria-label={gt("Work type mix across {amount}", {
                amount: formatMetricAmount(mixTotal, metricUnit, gt),
              })}
              className="relative flex size-34 shrink-0 items-center justify-center"
              role="img"
            >
              <svg aria-hidden="true" className="size-full" viewBox="0 0 140 140">
                <circle
                  className="stroke-muted/75"
                  cx={70}
                  cy={70}
                  fill="none"
                  r={mixDonutRadius}
                  strokeWidth={14}
                />
                {mixArcs.map((arc) => {
                  const isHighlighted = hoveredWorkType === arc.key;
                  const isDimmed = hoveredWorkType !== null && !isHighlighted;
                  return (
                    <circle
                      key={arc.key}
                      className={cn(
                        arc.strokeClass,
                        "transition-opacity duration-150",
                        isDimmed && "opacity-35",
                      )}
                      cx={70}
                      cy={70}
                      fill="none"
                      r={mixDonutRadius}
                      strokeDasharray={arc.dashArray}
                      strokeDashoffset={arc.dashOffset.toFixed(2)}
                      strokeLinecap="butt"
                      strokeWidth={isHighlighted ? 16 : 14}
                      transform="rotate(-90 70 70)"
                    />
                  );
                })}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-2xl leading-none font-semibold tracking-tight text-foreground tabular-nums">
                  {mixTotal}
                </span>
                <span className="mt-1 text-3xs font-medium text-muted-foreground">
                  {metricUnit === "points" ? <T>Points</T> : <T>Items</T>}
                </span>
              </div>
            </div>

            <div className="w-full min-w-0 flex-1 space-y-1">
              {summary.workMix.map((datum) => {
                const value = metricUnit === "points" ? datum.points : datum.items;
                const sharePct =
                  metricUnit === "points"
                    ? mixTotal > 0
                      ? Math.round((value / mixTotal) * 100)
                      : 0
                    : clampPct(datum.sharePct);
                const isHovered = hoveredWorkType === datum.itemType;

                return (
                  <button
                    key={datum.itemType}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isHovered ? "bg-accent/65" : "hover:bg-accent/35",
                    )}
                    type="button"
                    onBlur={() => setHoveredWorkType(null)}
                    onClick={() => onNavigateSection("kanban")}
                    onFocus={() => setHoveredWorkType(datum.itemType)}
                    onMouseEnter={() => setHoveredWorkType(datum.itemType)}
                    onMouseLeave={() => setHoveredWorkType(null)}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          workTypeDotClass(datum.itemType),
                        )}
                      />
                      <CockpitArtifactIcon
                        className={cn("size-3.5 shrink-0", workTypeIconClass(datum.itemType))}
                        kind={datum.itemType}
                      />
                      <span className="truncate font-medium text-foreground">
                        {workTypeLabel(datum.itemType, gt)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums">
                      <span className="font-semibold text-foreground">
                        {formatShortMetric(value, metricUnit, gt)}
                      </span>
                      <span className="w-8 text-right text-muted-foreground">
                        {gt("{pct}%", { pct: sharePct })}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
          <div className="space-y-3 rounded-xl border border-border/45 bg-background/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                <T>Roadmap Investment (Now / Next / Later)</T>
              </span>
              <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                {formatMetricAmount(horizonTotal, metricUnit, gt)}
              </span>
            </div>

            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted/70">
              {summary.horizonAllocation.map((datum) => {
                const value = metricUnit === "points" ? datum.points : datum.items;
                const widthPct = horizonTotal > 0 ? (value / horizonTotal) * 100 : 0;
                if (widthPct <= 0) return null;
                return (
                  <div
                    key={datum.horizon}
                    className={cn(
                      "h-full transition-[width] duration-300",
                      horizonBarClass(datum.horizon),
                    )}
                    style={{ width: `${widthPct}%` }}
                  />
                );
              })}
            </div>

            <div className="space-y-1.5">
              {summary.horizonAllocation.map((datum) => {
                const value = metricUnit === "points" ? datum.points : datum.items;
                const sharePct =
                  metricUnit === "points"
                    ? horizonTotal > 0
                      ? Math.round((value / horizonTotal) * 100)
                      : 0
                    : clampPct(datum.sharePct);

                return (
                  <button
                    key={datum.horizon}
                    className="grid w-full cursor-pointer grid-cols-[6.5rem_1fr_auto] items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    type="button"
                    onClick={() => onNavigateSection("roadmap")}
                  >
                    <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
                      <span
                        aria-hidden
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          horizonBarClass(datum.horizon),
                        )}
                      />
                      <span className="truncate">{horizonLabel(datum.horizon, gt)}</span>
                    </span>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/65">
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width] duration-300",
                          horizonBarClass(datum.horizon),
                        )}
                        style={{ width: `${sharePct}%` }}
                      />
                    </div>
                    <span className="flex shrink-0 items-center gap-2 font-mono text-2xs tabular-nums">
                      <span className="font-semibold text-foreground">
                        {formatShortMetric(value, metricUnit, gt)}
                      </span>
                      <span className="w-8 text-right text-muted-foreground">
                        {gt("{pct}%", { pct: sharePct })}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-border/45 bg-background/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CalendarClockIcon aria-hidden className="size-3.5 text-muted-foreground" />
                <T>Schedule Health</T>
              </span>
              <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                <T>
                  <Var>{scheduleTotal}</Var> tracked items
                </T>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {scheduleTiles.map((tile) => {
                const sharePct =
                  scheduleTotal > 0 ? Math.round((tile.count / scheduleTotal) * 100) : 0;
                return (
                  <button
                    key={tile.key}
                    className="flex min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-xl border border-border/50 bg-card/70 p-3 text-left transition-colors hover:border-border hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    type="button"
                    onClick={() => onNavigateSection("gantt")}
                  >
                    <span className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                      <CockpitStatusDot tone={tile.tone} />
                      <span className="truncate">{tile.label}</span>
                    </span>
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className={cn(
                          "text-xl font-semibold tracking-tight tabular-nums",
                          tile.count > 0 ? tile.valueClass : "text-muted-foreground/65",
                        )}
                      >
                        {tile.count}
                      </span>
                      <span className="font-mono text-3xs text-muted-foreground tabular-nums">
                        {gt("{pct}%", { pct: sharePct })}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted/70">
                      <div
                        className={cn("h-full rounded-full", tile.barClass)}
                        style={{ width: `${sharePct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CockpitInsightsView({
  project,
  cards,
  reviewItems,
  releases,
  roster,
  onNavigateSection,
  onOpenIntake,
}: CockpitInsightsViewProps) {
  const gt = useGT();
  const [metricUnit, setMetricUnit] = useState<InsightsMetricUnit>("items");
  const [selectedCycleId, setSelectedCycleId] = useState<string>(ALL_SCOPE_VALUE);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(ALL_SCOPE_VALUE);

  if (!project) {
    return (
      <CockpitSurface variant="grouped">
        <Empty>
          <EmptyMedia>
            <CockpitIllustration kind="delivery_banner" />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              <T>Select a project first</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>
                Choose or create a project to inspect real-time delivery health, cycle velocity,
                team and AI agent workload, PR guardrails, and roadmap investment.
              </T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CockpitSurface>
    );
  }

  const cycles = [...(project.workflowConfig.cycles ?? [])].toSorted(
    (left, right) => left.number - right.number || left.startDate.localeCompare(right.startDate),
  );
  const milestones = [...(project.workflowConfig.milestones ?? [])].toSorted((left, right) =>
    left.name.localeCompare(right.name),
  );

  const effectiveCycleId = cycles.some((cycle) => cycle.id === selectedCycleId)
    ? selectedCycleId
    : ALL_SCOPE_VALUE;
  const effectiveMilestoneId = milestones.some((milestone) => milestone.id === selectedMilestoneId)
    ? selectedMilestoneId
    : ALL_SCOPE_VALUE;
  const isFiltered =
    effectiveCycleId !== ALL_SCOPE_VALUE || effectiveMilestoneId !== ALL_SCOPE_VALUE;

  const selectedCycle = cycles.find((cycle) => cycle.id === effectiveCycleId) ?? null;
  const selectedMilestone =
    milestones.find((milestone) => milestone.id === effectiveMilestoneId) ?? null;

  const summary = computeCockpitInsights({
    project,
    cards,
    reviewItems,
    releases,
    filterCycleId: effectiveCycleId === ALL_SCOPE_VALUE ? null : effectiveCycleId,
    filterMilestoneId: effectiveMilestoneId === ALL_SCOPE_VALUE ? null : effectiveMilestoneId,
  });

  const handleResetFilters = () => {
    setSelectedCycleId(ALL_SCOPE_VALUE);
    setSelectedMilestoneId(ALL_SCOPE_VALUE);
  };

  return (
    <div className="space-y-5 pb-6">
      <CockpitStudioBanner
        actions={
          <>
            <Button size="compact" variant="outline" onClick={onOpenIntake}>
              <PlusIcon />
              <T>New Work Item</T>
            </Button>
            <Button
              size="compact"
              variant="ghost-muted"
              onClick={() => onNavigateSection("overview")}
            >
              <T>Overview</T>
              <ArrowRightIcon />
            </Button>
          </>
        }
        art="gantt_shield"
        compact
        description={
          <T>
            Real-time visual telemetry across pipeline flow, sprint velocity, team and AI agent
            workload, PR guardrails, and roadmap investment.
          </T>
        }
        eyebrow={
          <>
            <CockpitIconBadge size="sm" tone="info">
              <ActivityIcon />
            </CockpitIconBadge>
            <span>
              <T>Executive Data Cockpit</T>
            </span>
          </>
        }
        meta={
          <>
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums">
              <CockpitStatusDot ring tone={healthGradeDotTone(summary.healthGrade)} />
              <T>
                Health <Var>{clampPct(summary.healthScore)}</Var>/100
              </T>
            </span>
            <span aria-hidden className="opacity-35">
              ·
            </span>
            <span className="tabular-nums">
              <T>
                <Var>{summary.totalItems}</Var> work items · <Var>{summary.totalPoints}</Var> pt
              </T>
            </span>
            <span aria-hidden className="opacity-35">
              ·
            </span>
            <span className="tabular-nums">
              <T>
                <Var>{summary.activeReleaseCount}</Var> active ·{" "}
                <Var>{summary.shippedReleaseCount}</Var> shipped releases
              </T>
            </span>
          </>
        }
        title={
          <T>
            <Var>{project.name}</Var> Delivery Insights
          </T>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/55 bg-card/55 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <ToggleGroup
            aria-label={gt("Metric unit")}
            size="segmented"
            value={[metricUnit]}
            variant="segmented"
            onValueChange={(next) => {
              const value = next[0];
              if (value === "items" || value === "points") {
                setMetricUnit(value);
              }
            }}
          >
            <Toggle value="items">
              <T>Work Items</T>
            </Toggle>
            <Toggle value="points">
              <T>Story Points</T>
            </Toggle>
          </ToggleGroup>

          {isFiltered ? (
            <Badge size="sm" variant="info">
              <T>Filtered Scope</T>
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select
              value={effectiveCycleId}
              onValueChange={(value) => {
                if (typeof value === "string") {
                  setSelectedCycleId(value);
                }
              }}
            >
              <SelectTrigger aria-label={gt("Filter by cycle")} size="compact">
                <SelectValue>{selectedCycle ? selectedCycle.name : gt("All Cycles")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_SCOPE_VALUE}>
                  <T>All Cycles</T>
                </SelectItem>
                {cycles.map((cycle) => (
                  <SelectItem key={cycle.id} value={cycle.id}>
                    <span className="inline-flex items-center gap-2">
                      <CockpitStatusDot tone={cycleStatusDotTone(cycle.status)} />
                      <span>{cycle.name}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          <div className="w-44">
            <Select
              value={effectiveMilestoneId}
              onValueChange={(value) => {
                if (typeof value === "string") {
                  setSelectedMilestoneId(value);
                }
              }}
            >
              <SelectTrigger aria-label={gt("Filter by milestone")} size="compact">
                <SelectValue>
                  {selectedMilestone ? selectedMilestone.name : gt("All Milestones")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_SCOPE_VALUE}>
                  <T>All Milestones</T>
                </SelectItem>
                {milestones.map((milestone) => (
                  <SelectItem key={milestone.id} value={milestone.id}>
                    <span>{milestone.name}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          {isFiltered ? (
            <Button size="compact" variant="ghost-muted" onClick={handleResetFilters}>
              <RotateCcwIcon />
              <T>Reset</T>
            </Button>
          ) : null}
        </div>
      </div>

      <section className="space-y-2.5">
        <CockpitSectionHeader icon={<ActivityIcon />} title={<T>Executive Health &amp; KPIs</T>} />
        <div className="grid gap-4 lg:grid-cols-12">
          <DeliveryHealthGaugeCard summary={summary} onNavigateSection={onNavigateSection} />
          <ExecutiveKpiGrid
            metricUnit={metricUnit}
            summary={summary}
            onNavigateSection={onNavigateSection}
          />
        </div>
      </section>

      <section className="space-y-2.5">
        <CockpitSectionHeader
          icon={<BarChart3Icon />}
          title={<T>Pipeline Flow &amp; Velocity</T>}
        />
        <div className="grid gap-4 xl:grid-cols-12">
          <PipelineStageDistributionCard
            metricUnit={metricUnit}
            summary={summary}
            onNavigateSection={onNavigateSection}
          />
          <CycleVelocityCard
            metricUnit={metricUnit}
            summary={summary}
            onNavigateSection={onNavigateSection}
          />
        </div>
      </section>

      <section className="space-y-2.5">
        <CockpitSectionHeader icon={<UsersIcon />} title={<T>Workload &amp; PR Guardrails</T>} />
        <div className="grid gap-4 xl:grid-cols-12">
          <TeamWorkloadCard
            metricUnit={metricUnit}
            roster={roster}
            summary={summary}
            onNavigateSection={onNavigateSection}
          />
          <PrQualityGuardrailCard summary={summary} onNavigateSection={onNavigateSection} />
        </div>
      </section>

      <section className="space-y-2.5">
        <CockpitSectionHeader
          icon={<CompassIcon />}
          title={<T>Portfolio Mix &amp; Schedule Risk</T>}
        />
        <StrategicPortfolioCard
          metricUnit={metricUnit}
          summary={summary}
          onNavigateSection={onNavigateSection}
        />
      </section>
    </div>
  );
}
