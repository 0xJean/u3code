import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { computeTeamVelocity } from "./agile.ts";
import type { ChangeRequestAudit, CockpitWorkItemCard, Project, ReleaseCard } from "./cockpit.ts";
import { readWorkItemLifecycle, resolveWorkItemSchedule } from "./lifecycle.ts";
import type { ProjectMemory } from "./memory.ts";
import type {
  CockpitPromptSlot,
  ProjectStandardCategory,
  ProjectStandardDoc,
  ProjectUpdateHealth,
} from "./workflow.ts";

export interface DistilledRuleSuggestion {
  readonly id: string;
  readonly category: ProjectStandardCategory;
  readonly title: string;
  readonly rationale: string;
  readonly ruleMarkdown: string;
  readonly directiveText: string;
}

export interface ProjectLandingRecapDraft {
  readonly title: string;
  readonly periodLabel: string;
  readonly health: ProjectUpdateHealth;
  readonly summaryMarkdown: string;
  readonly shippedCodes: ReadonlyArray<string>;
  readonly deliveredPoints: number;
  readonly metrics: {
    readonly shippedCount: number;
    readonly inFlightCount: number;
    readonly blockedCount: number;
    readonly mergedPrCount: number;
    readonly verifiedAcCount: number;
    readonly totalAcCount: number;
    readonly avgVelocity: number;
  };
  readonly distilledLessons: ReadonlyArray<DistilledRuleSuggestion>;
}

const CANCELLED_STAGE_IDS = new Set(["cancelled", "canceled", "archived"]);
const SHIPPED_STAGE_IDS = new Set(["done", "released", "closed", "shipped"]);
const ALL_DONE_STAGE_IDS = new Set([...SHIPPED_STAGE_IDS, ...CANCELLED_STAGE_IDS]);
const ISO_DATE_PREFIX_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const PR_LINE_BUDGET = 400;

const SLOT_STANDARD_CATEGORIES: Readonly<
  Record<CockpitPromptSlot, ReadonlySet<ProjectStandardCategory>>
> = {
  prd: new Set<ProjectStandardCategory>(["prd", "general"]),
  prototype: new Set<ProjectStandardCategory>(["ui_prototype", "prd", "general"]),
  issue_dispatch: new Set<ProjectStandardCategory>(["prd", "engineering", "general"]),
  dev_branch: new Set<ProjectStandardCategory>(["engineering", "ui_prototype", "general"]),
  pr_audit: new Set<ProjectStandardCategory>(["engineering", "ui_prototype", "general"]),
  pr_fix: new Set<ProjectStandardCategory>(["engineering", "ui_prototype", "general"]),
  repo_governance: new Set<ProjectStandardCategory>(["engineering", "ui_prototype", "general"]),
  landing_recap: new Set<ProjectStandardCategory>([
    "prd",
    "ui_prototype",
    "engineering",
    "general",
  ]),
};

const RISK_SEVERITY_WEIGHT: Record<"high" | "medium" | "low", number> = {
  high: 3,
  medium: 2,
  low: 1,
};

function isChineseLocale(locale?: string | null): boolean {
  return (locale ?? "").trim().toLowerCase().startsWith("zh");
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

export function isWorkItemDoneStage(stage: string): boolean {
  return ALL_DONE_STAGE_IDS.has(stage.trim().toLowerCase());
}

function classifyStage(
  stage: string,
  stageCategoryMap: ReadonlyMap<string, string>,
): "shipped" | "cancelled" | "in_flight" {
  const normalized = stage.trim().toLowerCase();
  const mappedCategory = stageCategoryMap.get(normalized);
  if (mappedCategory === "cancelled" || CANCELLED_STAGE_IDS.has(normalized)) {
    return "cancelled";
  }
  if (mappedCategory === "done" || SHIPPED_STAGE_IDS.has(normalized)) {
    return "shipped";
  }
  return "in_flight";
}

function cardChecklistCounts(card: CockpitWorkItemCard): {
  readonly verified: number;
  readonly total: number;
} {
  if (card.checklistTotalCount > 0) {
    return {
      verified: card.checklistVerifiedCount,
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

function sanitizeIdFragment(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || "rule"
  );
}

function isMirroredInStandards(
  standards: ReadonlyArray<ProjectStandardDoc>,
  phrase: string,
): boolean {
  const needle = phrase.trim().toLowerCase();
  if (needle.length < 4) return false;
  return standards.some((doc) => {
    const haystack = `${doc.title}\n${doc.summary ?? ""}\n${doc.contentMarkdown}`.toLowerCase();
    return haystack.includes(needle);
  });
}

export function selectInjectedStandards(
  standards: ReadonlyArray<ProjectStandardDoc> | null | undefined,
  slot: CockpitPromptSlot,
): ReadonlyArray<ProjectStandardDoc> {
  if (!standards || standards.length === 0) return [];
  const allowedCategories = SLOT_STANDARD_CATEGORIES[slot];
  return standards.filter(
    (doc) =>
      doc.injectIntoAi === true &&
      doc.contentMarkdown.trim().length > 0 &&
      allowedCategories.has(doc.category),
  );
}

export function createStarterProjectStandards(
  locale?: string | null,
): ReadonlyArray<ProjectStandardDoc> {
  const zh = isChineseLocale(locale);
  if (zh) {
    return [
      {
        id: "std_prd_core",
        category: "prd",
        title: "PRD 需求规格与验收标准规范",
        summary: "明确问题背景、范围边界、非目标（Non-Goals）、数据与接口影响及可验证 AC 清单。",
        contentMarkdown: [
          "1. **问题背景与目标**：用一句话说清用户痛点、业务目标与衡量指标，避免直接罗列实现细节。",
          "2. **范围与非目标（Non-Goals）**：显式列出本期包含与本期不做的内容，防止开发与评审阶段范围蔓延。",
          "3. **交互边界与数据影响**：覆盖空态、异常态、权限边界、历史数据兼容及接口契约变动，并标明技术设计分级（`small` / `medium` / `large` / `cross_repo`）。",
          "4. **可测试验收标准（AC）**：拆分为独立可验证的 `AC-1`、`AC-2` ... 条目，每条具备明确前置条件、操作动作与预期结果，作为研发自测与 QA 签收依据。",
        ].join("\n"),
        referenceUrls: [],
        injectIntoAi: true,
      },
      {
        id: "std_ui_prototype_core",
        category: "ui_prototype",
        title: "UI 与可交互原型设计规范",
        summary:
          "强制动态明暗主题语义 Token、界面呼吸感与信息层级、无障碍访问，以及空/加载/错误全状态覆盖。",
        contentMarkdown: [
          "1. **动态明暗主题 Token**：严禁硬编码十六进制色值或写死深浅色阶，所有背景、边框、文字与状态语义统一使用主题 Token，确保浅色与深色模式对比度清晰自然。",
          "2. **布局呼吸感与信息层级**：保持充足留白、清晰的标题/正文/辅助元信息层级与对齐网格，一屏聚焦一个核心动作，避免高密度卡片堆砌与视觉噪音。",
          "3. **完整交互状态覆盖**：原型与页面必须同时定义默认数据态、空状态（含引导动作）、加载/保存反馈、错误提示与恢复路径，以及窄屏响应式布局。",
          "4. **无障碍与性能克制**：保证键盘聚焦可见、语义化标签与合理触控热区，禁用持续重绘动画（避免高刷屏 GPU 飙升）。",
        ].join("\n"),
        referenceUrls: [],
        injectIntoAi: true,
      },
      {
        id: "std_engineering_core",
        category: "engineering",
        title: "工程架构与 PR 交付规范",
        summary: "保持单个 PR <= 400 行、规范分支与合并策略、自动化测试覆盖及清晰上线 DoD。",
        contentMarkdown: [
          "1. **小步聚焦 PR（<= 400 行）**：单个 PR 变更尽量控制在 400 行以内且只解决一个清晰问题；大型特性按契约/后端/前端拆分为渐进式小 PR。",
          "2. **分支与合并策略**：统一从远端最新基线切出 `feat/`、`fix/`、`hotfix/` 任务分支，遵循 Conventional Commits；任务分支使用 Squash 合并，`main -> dev` 回合并与 `release/* -> main` 必须使用 Merge commit 保留祖先关系。",
          "3. **测试与静态检查**：提交评审前必须通过格式化、Lint（0 错误 0 警告）、类型检查及核心单元/集成测试，Bug 修复需附带先失败后通过的回归用例。",
          "4. **交付完成定义（DoD）**：关联对应 Issue（`Closes #` / `Refs #`）、核对所有 AC 清单、补充发布/回滚说明并同步团队协作板。",
        ].join("\n"),
        referenceUrls: [],
        injectIntoAi: true,
      },
    ];
  }

  return [
    {
      id: "std_prd_core",
      category: "prd",
      title: "PRD Specification & Acceptance Criteria Standard",
      summary:
        "Require crisp problem framing, explicit scope and non-goals, API/data impact, and verifiable AC checklists.",
      contentMarkdown: [
        "1. **Problem & Goal**: State the user problem, target outcome, and success criteria concisely before proposing implementation details.",
        "2. **Scope & Non-Goals**: Explicitly separate in-scope user stories from out-of-scope Non-Goals to prevent mid-cycle scope creep.",
        "3. **Edge Cases & Technical Tier**: Document permissions, empty/error states, backward compatibility, API/schema impact, and Technical Design Tier (`small` / `medium` / `large` / `cross_repo`).",
        "4. **Testable Acceptance Criteria (AC)**: Author discrete, verifiable `AC-1`, `AC-2`, ... items with clear preconditions and observable outcomes before moving into development.",
      ].join("\n"),
      referenceUrls: [],
      injectIntoAi: true,
    },
    {
      id: "std_ui_prototype_core",
      category: "ui_prototype",
      title: "UI & Interactive Prototype Design Guidelines",
      summary:
        "Enforce dynamic light/dark theme tokens, layout breathing room, accessibility, and empty/loading/error state coverage.",
      contentMarkdown: [
        "1. **Dynamic Light/Dark Theme Tokens**: Never hardcode raw hex values or static color scales; use semantic theme tokens exclusively so every surface adapts cleanly across light and dark modes.",
        "2. **Layout Breathing Room & Hierarchy**: Maintain generous spacing rhythm, clear typographic hierarchy, and scannable density with one primary action per section.",
        "3. **Full Interactive State Coverage**: Every interactive prototype and UI view must cover populated data, helpful empty states, loading/saving feedback, recoverable error states, and responsive breakpoints.",
        "4. **Accessibility & Motion Restraint**: Preserve visible keyboard focus rings, accessible labels, WCAG-safe contrast, and zero continuously repainting animations.",
      ].join("\n"),
      referenceUrls: [],
      injectIntoAi: true,
    },
    {
      id: "std_engineering_core",
      category: "engineering",
      title: "Engineering Architecture & PR Delivery Standard",
      summary:
        "Keep PRs <= 400 changed lines with disciplined branch conventions, automated tests, and Definition of Done.",
      contentMarkdown: [
        "1. **Small Focused PRs (<= 400 Lines)**: Keep each pull request scoped to <= 400 changed lines addressing a single cohesive concern; split larger features into incremental PRs.",
        "2. **Branching & Merge Discipline**: Cut `feat/`, `fix/`, or `hotfix/` branches from fresh origin refs using Conventional Commits; Squash merge task branches, and always use Merge commits for `main -> dev` back-merges and `release/* -> main`.",
        "3. **Automated Verification**: Run formatting, lint (0 errors, 0 warnings), typecheck, and targeted unit/integration tests before requesting review; include a regression test for every bug fix.",
        "4. **Definition of Done (DoD)**: Link the Issue (`Closes #` / `Refs #`), verify all Acceptance Criteria, record rollout/rollback notes, and post handoffs on the Team Board.",
      ].join("\n"),
      referenceUrls: [],
      injectIntoAi: true,
    },
  ];
}

export function synthesizeProjectLandingRecap(input: {
  readonly project: Project | null;
  readonly cards: ReadonlyArray<CockpitWorkItemCard>;
  readonly reviewItems?: ReadonlyArray<ChangeRequestAudit> | undefined;
  readonly releases?: ReadonlyArray<ReleaseCard> | undefined;
  readonly memory?: ProjectMemory | null | undefined;
  readonly locale?: string | null | undefined;
  readonly todayIso?: string | undefined;
}): ProjectLandingRecapDraft {
  const { project, cards, reviewItems = [], releases = [], memory, locale, todayIso } = input;
  const zh = isChineseLocale(locale);
  const today = resolveToday(todayIso);

  const stages = project?.workflowConfig.stages ?? [];
  const stageCategoryMap = new Map<string, string>(
    stages.map((stage) => [stage.id.trim().toLowerCase(), stage.category]),
  );
  const cycles = project?.workflowConfig.cycles ?? [];
  const milestones = project?.workflowConfig.milestones ?? [];
  const standards = project?.workflowConfig.standards ?? [];

  const milestoneById = new Map(milestones.map((m) => [m.id, m]));
  const cycleById = new Map(cycles.map((c) => [c.id, c]));

  const shippedCards: CockpitWorkItemCard[] = [];
  const inFlightCards: CockpitWorkItemCard[] = [];

  for (const card of cards) {
    const bucket = classifyStage(card.workItem.stage, stageCategoryMap);
    if (bucket === "shipped") {
      shippedCards.push(card);
    } else if (bucket === "in_flight") {
      inFlightCards.push(card);
    }
  }

  const nonCancelledCards = [...shippedCards, ...inFlightCards];

  const uniquePrMap = new Map<string, ChangeRequestAudit>();
  for (const card of nonCancelledCards) {
    for (const cr of card.changeRequests) {
      uniquePrMap.set(cr.id, cr);
    }
  }
  for (const cr of reviewItems) {
    uniquePrMap.set(cr.id, cr);
  }
  const allPrs = [...uniquePrMap.values()];

  const mergedPrs = allPrs.filter((cr) => cr.state === "merged" || cr.mergedAt !== null);
  const botBlockedPrs = allPrs.filter(
    (cr) =>
      (cr.state === "open" || cr.state === "draft") &&
      (cr.triageBucket === "bot_blocked" ||
        cr.triageBucket === "ci_blocked" ||
        cr.automatedReview.status === "blocking" ||
        cr.qualitySignals.ciStatus === "failure"),
  );
  const oversizedPrs = allPrs.filter(
    (cr) => cr.isOversized || cr.additions + cr.deletions > PR_LINE_BUDGET,
  );

  const blockedCards = inFlightCards.filter((card) => card.workItem.health === "blocked");
  const overdueCards = inFlightCards.filter(
    (card) => resolveWorkItemSchedule(card.workItem, today).isOverdue,
  );

  let verifiedAcCount = 0;
  let totalAcCount = 0;
  for (const card of nonCancelledCards) {
    const counts = cardChecklistCounts(card);
    verifiedAcCount += counts.verified;
    totalAcCount += counts.total;
  }

  let deliveredPoints = 0;
  for (const card of shippedCards) {
    deliveredPoints += readWorkItemLifecycle(card.workItem).storyPoints ?? 0;
  }

  const velocity = computeTeamVelocity(cycles, cards);
  const shippedCodes = shippedCards.map((card) => card.workItem.code);

  const health: ProjectUpdateHealth =
    blockedCards.length >= 2 || botBlockedPrs.length >= 2
      ? "off_track"
      : blockedCards.length > 0 || overdueCards.length > 0 || botBlockedPrs.length > 0
        ? "at_risk"
        : "on_track";

  const activeCycle = cycles.find((c) => c.status === "active") ?? null;
  const latestCompletedCycle =
    cycles
      .filter((c) => c.status === "completed")
      .toSorted((a, b) => b.number - a.number || b.endDate.localeCompare(a.endDate))[0] ?? null;
  const referenceCycle = activeCycle ?? latestCompletedCycle;

  const periodLabel = referenceCycle
    ? `${referenceCycle.name} (${referenceCycle.startDate} ~ ${referenceCycle.endDate})`
    : zh
      ? `截至 ${today}`
      : `As of ${today}`;

  const projectName = project?.name ?? (zh ? "当前项目" : "Project");
  const title = referenceCycle
    ? zh
      ? `${projectName} · ${referenceCycle.name} 落地总结`
      : `${projectName} · ${referenceCycle.name} Landing Recap`
    : zh
      ? `${projectName} 阶段落地总结 (${today})`
      : `${projectName} Landing Recap (${today})`;

  // Group shipped items by Milestone -> Cycle -> Unassigned
  const groupedShipped = new Map<string, CockpitWorkItemCard[]>();
  for (const card of shippedCards) {
    const lifecycle = readWorkItemLifecycle(card.workItem);
    const milestone = lifecycle.milestoneId ? milestoneById.get(lifecycle.milestoneId) : undefined;
    const cycle = lifecycle.cycleId ? cycleById.get(lifecycle.cycleId) : undefined;
    const groupLabel = milestone
      ? `${zh ? "里程碑" : "Milestone"}: ${milestone.name}`
      : cycle
        ? `${zh ? "迭代周期" : "Cycle"}: ${cycle.name}`
        : zh
          ? "常规交付项"
          : "General Shipped Items";
    const bucket = groupedShipped.get(groupLabel) ?? [];
    bucket.push(card);
    groupedShipped.set(groupLabel, bucket);
  }

  const landedLines: string[] = [];
  if (shippedCards.length === 0) {
    landedLines.push(
      zh
        ? "- 本周期暂未有标记为已完成的交付项，请重点推进当前评审与发布阶段工作。"
        : "- No work items marked completed yet; focus on closing items currently in review or release.",
    );
  } else {
    for (const [groupLabel, groupCards] of groupedShipped) {
      landedLines.push(`### ${groupLabel}`);
      for (const card of groupCards) {
        const lifecycle = readWorkItemLifecycle(card.workItem);
        const counts = cardChecklistCounts(card);
        const metaParts: string[] = [];
        if (lifecycle.storyPoints !== null) {
          metaParts.push(zh ? `${lifecycle.storyPoints} 点` : `${lifecycle.storyPoints} pts`);
        }
        if (counts.total > 0) {
          metaParts.push(`AC ${counts.verified}/${counts.total}`);
        }
        const mergedCardPrs = card.changeRequests.filter(
          (cr) => cr.state === "merged" || cr.mergedAt !== null,
        );
        if (mergedCardPrs.length > 0) {
          const prLinks = mergedCardPrs
            .slice(0, 3)
            .map((cr) => `[#${cr.number}](${cr.url})`)
            .join(", ");
          metaParts.push(`PR: ${prLinks}`);
        }
        const protoUrl = lifecycle.prototypeUrl ?? card.workItem.previewUrls[0] ?? null;
        if (protoUrl) {
          metaParts.push(zh ? `[原型](${protoUrl})` : `[Prototype](${protoUrl})`);
        }
        const suffix = metaParts.length > 0 ? ` (${metaParts.join(" · ")})` : "";
        landedLines.push(`- **${card.workItem.code}** ${card.workItem.title}${suffix}`);
      }
    }
  }

  const releasedVersions = releases.filter((entry) => entry.release.status === "released");
  if (releasedVersions.length > 0) {
    const versionSummary = releasedVersions
      .slice(0, 4)
      .map((entry) => {
        const dateTag = entry.release.releasedAt ? entry.release.releasedAt.slice(0, 10) : "";
        return dateTag
          ? `\`${entry.release.versionLabel}\` (${dateTag})`
          : `\`${entry.release.versionLabel}\``;
      })
      .join(", ");
    landedLines.push(
      zh ? `- 已发布版本：${versionSummary}` : `- Released versions: ${versionSummary}`,
    );
  }

  const acRatioText =
    totalAcCount > 0
      ? `${verifiedAcCount}/${totalAcCount} (${Math.round((verifiedAcCount / totalAcCount) * 100)}%)`
      : zh
        ? "暂无 AC 记录"
        : "No AC items recorded";

  const velocityText =
    velocity.completedCycles > 0
      ? zh
        ? `${velocity.averagePoints} 点/周期（已完成 ${velocity.completedCycles} 个周期）`
        : `${velocity.averagePoints} pts/cycle (${velocity.completedCycles} completed cycles)`
      : zh
        ? "尚无已完成周期基准"
        : "No completed cycle baseline yet";

  const metricsLines = zh
    ? [
        `- **已落地工作项**：${shippedCards.length} 项（交付故事点 ${deliveredPoints} 点）`,
        `- **进行中 / 阻塞**：${inFlightCards.length} 项进行中 · ${blockedCards.length} 项阻塞 · ${overdueCards.length} 项已逾期`,
        `- **已合并 PR**：${mergedPrs.length} 个（当前自动评审/CI 阻塞 PR：${botBlockedPrs.length} 个）`,
        `- **验收标准（AC）验证**：${acRatioText}`,
        `- **团队平均速率**：${velocityText}`,
      ]
    : [
        `- **Shipped Work Items**: ${shippedCards.length} items (${deliveredPoints} story points delivered)`,
        `- **In Flight / Blockers**: ${inFlightCards.length} active · ${blockedCards.length} blocked · ${overdueCards.length} overdue`,
        `- **Merged Pull Requests**: ${mergedPrs.length} merged (${botBlockedPrs.length} currently bot/CI blocked)`,
        `- **Acceptance Criteria Verified**: ${acRatioText}`,
        `- **Average Team Velocity**: ${velocityText}`,
      ];

  const activeBlockerLines: string[] = [];
  if (inFlightCards.length > 0) {
    const inFlightPreview = inFlightCards
      .slice(0, 5)
      .map((card) => `\`${card.workItem.code}\` ${card.workItem.title} (${card.workItem.stage})`)
      .join(zh ? "；" : "; ");
    activeBlockerLines.push(
      zh
        ? `- **当前推进中（${inFlightCards.length}）**：${inFlightPreview}`
        : `- **Active In-Flight (${inFlightCards.length})**: ${inFlightPreview}`,
    );
  }
  for (const card of blockedCards.slice(0, 4)) {
    const blockerNote = card.latestPulse?.blockers[0]?.text;
    activeBlockerLines.push(
      zh
        ? `- **阻塞项**：**${card.workItem.code}** ${card.workItem.title}${blockerNote ? `：${blockerNote}` : ""}`
        : `- **Blocked**: **${card.workItem.code}** ${card.workItem.title}${blockerNote ? `: ${blockerNote}` : ""}`,
    );
  }
  for (const card of overdueCards.slice(0, 4)) {
    const schedule = resolveWorkItemSchedule(card.workItem, today);
    activeBlockerLines.push(
      zh
        ? `- **逾期预警**：**${card.workItem.code}** ${card.workItem.title}（原定截止 ${schedule.dueDate}）`
        : `- **Overdue**: **${card.workItem.code}** ${card.workItem.title} (due ${schedule.dueDate})`,
    );
  }
  for (const cr of botBlockedPrs.slice(0, 4)) {
    const firstFinding = cr.automatedReview.reviewers[0]?.bodyExcerpt;
    activeBlockerLines.push(
      zh
        ? `- **PR 门禁阻塞**：${cr.repoFullName}#${cr.number} (${cr.title})${firstFinding ? `：${firstFinding}` : ""}`
        : `- **PR Blocked**: ${cr.repoFullName}#${cr.number} (${cr.title})${firstFinding ? `: ${firstFinding}` : ""}`,
    );
  }
  if (activeBlockerLines.length === 0) {
    activeBlockerLines.push(
      zh
        ? "- 当前交付流水线顺畅，暂无阻塞或逾期预警。"
        : "- Delivery flow is clear with no active blockers or overdue items.",
    );
  }

  const nextFocusLines: string[] = [];
  const nextMilestones = milestones.filter(
    (m) => m.horizon === "next" && m.status !== "completed" && m.status !== "paused",
  );
  const upcomingCycle = cycles
    .filter((c) => c.status === "upcoming")
    .toSorted((a, b) => a.number - b.number || a.startDate.localeCompare(b.startDate))[0];

  if (upcomingCycle) {
    nextFocusLines.push(
      zh
        ? `- **下一迭代**：${upcomingCycle.name}（${upcomingCycle.startDate} ~ ${upcomingCycle.endDate}）${upcomingCycle.goal ? `：${upcomingCycle.goal}` : ""}`
        : `- **Upcoming Cycle**: ${upcomingCycle.name} (${upcomingCycle.startDate} ~ ${upcomingCycle.endDate})${upcomingCycle.goal ? `: ${upcomingCycle.goal}` : ""}`,
    );
  }
  for (const milestone of nextMilestones.slice(0, 4)) {
    nextFocusLines.push(
      zh
        ? `- **下阶段里程碑**：${milestone.name}${milestone.targetDate ? `（目标 ${milestone.targetDate}）` : ""}${milestone.description ? `：${milestone.description}` : ""}`
        : `- **Next Milestone**: ${milestone.name}${milestone.targetDate ? ` (target ${milestone.targetDate})` : ""}${milestone.description ? `: ${milestone.description}` : ""}`,
    );
  }
  const highPriorityInFlight = inFlightCards.filter(
    (card) => card.workItem.priority === "p0" || card.workItem.priority === "p1",
  );
  if (highPriorityInFlight.length > 0) {
    const topPriorityList = highPriorityInFlight
      .slice(0, 4)
      .map((card) => `\`${card.workItem.code}\` ${card.workItem.title}`)
      .join(zh ? "、" : ", ");
    nextFocusLines.push(
      zh
        ? `- **高优收口项（P0/P1）**：${topPriorityList}`
        : `- **High-Priority In-Flight (P0/P1)**: ${topPriorityList}`,
    );
  }
  if (nextFocusLines.length === 0) {
    nextFocusLines.push(
      zh
        ? "- 建议在路线图与迭代规划中设定下一阶段里程碑（Next）与核心验收目标。"
        : "- Scope the next roadmap milestone (`next` horizon) and upcoming cycle goals.",
    );
  }

  const summaryMarkdown = [
    zh ? "## 已落地交付（What Landed）" : "## What Landed",
    ...landedLines,
    "",
    zh ? "## 交付指标（Delivery Metrics）" : "## Delivery Metrics",
    ...metricsLines,
    "",
    zh ? "## 进行中与风险阻塞（Active & Blockers）" : "## Active & Blockers",
    ...activeBlockerLines,
    "",
    zh ? "## 下一步重点（Next Focus）" : "## Next Focus",
    ...nextFocusLines,
  ].join("\n");

  // Distill up to 4 actionable rule suggestions grounded in project evidence
  const distilledLessons: DistilledRuleSuggestion[] = [];

  // 1. Engineering: Oversized or bot/CI blocked PRs
  if (oversizedPrs.length > 0 || botBlockedPrs.length > 0) {
    const samplePrRefs = [...new Set([...oversizedPrs, ...botBlockedPrs])]
      .slice(0, 3)
      .map((cr) => `${cr.repoFullName}#${cr.number}`)
      .join(", ");
    distilledLessons.push(
      zh
        ? {
            id: "lesson_pr_discipline",
            category: "engineering",
            title: "拆分大体积 PR 并前置推送门禁检查",
            rationale: `检测到 ${oversizedPrs.length} 个超大 PR（> ${PR_LINE_BUDGET} 行）与 ${botBlockedPrs.length} 个被自动评审/CI 阻塞的 PR（如 ${samplePrRefs}）。`,
            ruleMarkdown: [
              `- 单个 PR 变更严格控制在 <= ${PR_LINE_BUDGET} 行；跨层改动按契约、后端、前端分步提交。`,
              "- 推送前先在本地运行格式化、Lint、类型检查与受影响测试，消除低级 CI 与 Bot 阻塞。",
            ].join("\n"),
            directiveText: `Keep pull requests <= ${PR_LINE_BUDGET} changed lines and pass lint/typecheck/tests before opening review.`,
          }
        : {
            id: "lesson_pr_discipline",
            category: "engineering",
            title: "Split Oversized PRs & Run Pre-Push Gate Checks",
            rationale: `Detected ${oversizedPrs.length} oversized PR(s) (> ${PR_LINE_BUDGET} lines) and ${botBlockedPrs.length} bot/CI-blocked PR(s) (e.g. ${samplePrRefs}).`,
            ruleMarkdown: [
              `- Keep every pull request focused and <= ${PR_LINE_BUDGET} changed lines; split multi-layer changes into incremental PRs.`,
              "- Run formatting, lint, typecheck, and targeted tests locally before pushing to eliminate avoidable bot/CI review blocks.",
            ].join("\n"),
            directiveText: `Keep pull requests <= ${PR_LINE_BUDGET} changed lines and verify lint/typecheck/tests locally before review.`,
          },
    );
  }

  // 2. PRD: Active/done items missing PRDs or acceptance criteria
  const missingPrdOrAcCards = nonCancelledCards.filter((card) => {
    const lifecycle = readWorkItemLifecycle(card.workItem);
    const counts = cardChecklistCounts(card);
    return lifecycle.prdStatus === "none" || counts.total === 0;
  });
  if (missingPrdOrAcCards.length > 0) {
    const sampleCodes = missingPrdOrAcCards
      .slice(0, 3)
      .map((card) => card.workItem.code)
      .join(", ");
    distilledLessons.push(
      zh
        ? {
            id: "lesson_prd_ac_gate",
            category: "prd",
            title: "进入开发前强制补齐 PRD 与结构化 AC 清单",
            rationale: `当前有 ${missingPrdOrAcCards.length} 个工作项缺少完整 PRD 或可验证验收标准（如 ${sampleCodes}）。`,
            ruleMarkdown: [
              "- 所有需求进入开发（`dev`）阶段前必须沉淀清晰 PRD（背景、范围、Non-Goals、接口影响）。",
              "- 至少附带 2 条可测试的 `AC-*` 验收清单条目，并在合入前逐条勾验。",
            ].join("\n"),
            directiveText:
              "Every work item must include a concise PRD and verifiable AC checklist before entering development.",
          }
        : {
            id: "lesson_prd_ac_gate",
            category: "prd",
            title: "Require Structured PRD & AC Checklist Before Dev",
            rationale: `${missingPrdOrAcCards.length} work item(s) lack a drafted PRD or structured acceptance criteria (e.g. ${sampleCodes}).`,
            ruleMarkdown: [
              "- Author a structured PRD (problem, scope, Non-Goals, API/data impact) before moving any item into `dev`.",
              "- Attach concrete, testable `AC-*` checklist items and verify them prior to closing.",
            ].join("\n"),
            directiveText:
              "Require a drafted PRD and testable AC checklist before moving any work item into development.",
          },
    );
  }

  // 3. UI Prototype: Items lacking interactive prototypes or preview URLs (skip backend/non-UI items)
  const featureCards = nonCancelledCards.filter((card) => card.workItem.itemType === "feature");
  const prototypeCandidates = (featureCards.length > 0 ? featureCards : nonCancelledCards).filter(
    (card) => {
      const lifecycle = readWorkItemLifecycle(card.workItem);
      return (
        lifecycle.deliveryTrack === "product_ui" && lifecycle.prototypeStatus !== "not_applicable"
      );
    },
  );
  const missingPrototypeCards = prototypeCandidates.filter((card) => {
    const lifecycle = readWorkItemLifecycle(card.workItem);
    return (
      lifecycle.prototypeStatus === "none" &&
      lifecycle.prototypeUrl === null &&
      card.workItem.previewUrls.length === 0
    );
  });
  if (missingPrototypeCards.length > 0) {
    const sampleCodes = missingPrototypeCards
      .slice(0, 3)
      .map((card) => card.workItem.code)
      .join(", ");
    distilledLessons.push(
      zh
        ? {
            id: "lesson_ui_prototype_gate",
            category: "ui_prototype",
            title: "编码前先输出明暗主题自适应的可点击原型",
            rationale: `有 ${missingPrototypeCards.length} 个功能项尚未沉淀可交互原型或预览链接（如 ${sampleCodes}），易导致交互返工。`,
            ruleMarkdown: [
              "- 涉及用户界面的功能项在编码前先生成可点击交互原型并回填 `previewUrls`。",
              "- 原型必须使用语义化明暗主题 Token，并覆盖默认数据态、空态、加载态与错误提示。",
            ].join("\n"),
            directiveText:
              "Produce a clickable theme-aware UI prototype covering empty/loading/error states before implementing UI features.",
          }
        : {
            id: "lesson_ui_prototype_gate",
            category: "ui_prototype",
            title: "Ship Clickable Theme-Aware Prototypes Before Coding",
            rationale: `${missingPrototypeCards.length} feature item(s) have no interactive prototype or preview URL recorded (e.g. ${sampleCodes}).`,
            ruleMarkdown: [
              "- Generate a clickable interactive UI mockup and attach its preview URL before coding user-facing features.",
              "- Enforce semantic light/dark theme tokens and explicitly cover populated, empty, loading, and error states.",
            ].join("\n"),
            directiveText:
              "Build a clickable light/dark theme-aware UI prototype before coding user-facing features.",
          },
    );
  }

  // 4. Memory distillation: recurring risks & architecture decisions not yet mirrored in standards
  const unmirroredRisks = (memory?.recurringRisks ?? [])
    .filter((risk) => risk.active && !isMirroredInStandards(standards, risk.title))
    .toSorted(
      (a, b) =>
        RISK_SEVERITY_WEIGHT[b.severity] - RISK_SEVERITY_WEIGHT[a.severity] ||
        b.occurrences - a.occurrences,
    );

  const topRisk = unmirroredRisks[0];
  if (topRisk && distilledLessons.length < 4) {
    const mitigationText = topRisk.mitigation.trim();
    distilledLessons.push(
      zh
        ? {
            id: `lesson_risk_${sanitizeIdFragment(topRisk.id)}`,
            category: "engineering",
            title: `固化高频风险防线：${topRisk.title}`,
            rationale: `项目活记忆中「${topRisk.title}」（${topRisk.severity} 严重度）已累计触发 ${topRisk.occurrences} 次，尚未沉淀为自动注入的团队规范。`,
            ruleMarkdown: [
              `- **防范目标**：避免再次触发「${topRisk.title}」。`,
              `- **强制措施**：${mitigationText || "在设计评审与 PR 审核阶段显式检查此风险并补充回归测试。"}`,
            ].join("\n"),
            directiveText: mitigationText
              ? `${topRisk.title}: ${mitigationText}`
              : `Prevent recurring risk: ${topRisk.title}.`,
          }
        : {
            id: `lesson_risk_${sanitizeIdFragment(topRisk.id)}`,
            category: "engineering",
            title: `Codify Guardrail for Recurring Risk: ${topRisk.title}`,
            rationale: `Recorded ${topRisk.occurrences} time(s) in Project Memory (${topRisk.severity} severity) and not yet enforced in active Project Standards.`,
            ruleMarkdown: [
              `- **Risk Prevented**: ${topRisk.title}`,
              `- **Mandatory Guardrail**: ${mitigationText || "Verify explicitly during design review and PR audit with regression coverage."}`,
            ].join("\n"),
            directiveText: mitigationText
              ? `${topRisk.title}: ${mitigationText}`
              : `Prevent recurring risk: ${topRisk.title}.`,
          },
    );
  }

  const unmirroredAdrs = (memory?.architectureDecisions ?? [])
    .toReversed()
    .filter((adr) => !isMirroredInStandards(standards, adr.summary));

  const topAdr = unmirroredAdrs[0];
  if (topAdr && distilledLessons.length < 4) {
    const rationaleText = topAdr.rationale.trim();
    distilledLessons.push(
      zh
        ? {
            id: `lesson_adr_${sanitizeIdFragment(topAdr.id)}`,
            category: "engineering",
            title: `将架构决策固化为团队规范：${topAdr.summary}`,
            rationale: `项目已沉淀架构决策（${topAdr.date}），但尚未进入 AI 自动注入规范，后续生成 PRD/代码可能偏离既定方案。`,
            ruleMarkdown: [
              `- **既定架构约束**：${topAdr.summary}`,
              ...(rationaleText ? [`- **决策依据**：${rationaleText}`] : []),
            ].join("\n"),
            directiveText: rationaleText
              ? `Follow ADR (${topAdr.summary}): ${rationaleText}`
              : `Follow recorded ADR: ${topAdr.summary}.`,
          }
        : {
            id: `lesson_adr_${sanitizeIdFragment(topAdr.id)}`,
            category: "engineering",
            title: `Promote ADR to Active Standard: ${topAdr.summary}`,
            rationale: `Architecture decision recorded on ${topAdr.date} is not yet mirrored in active AI-injected Project Standards.`,
            ruleMarkdown: [
              `- **Architectural Standard**: ${topAdr.summary}`,
              ...(rationaleText ? [`- **Rationale**: ${rationaleText}`] : []),
            ].join("\n"),
            directiveText: rationaleText
              ? `Follow ADR (${topAdr.summary}): ${rationaleText}`
              : `Follow recorded ADR: ${topAdr.summary}.`,
          },
    );
  }

  // 5. Ensure at least 1 helpful suggestion when project has items or standards gaps
  if (distilledLessons.length === 0) {
    const presentCategories = new Set(
      standards.filter((doc) => doc.injectIntoAi).map((doc) => doc.category),
    );
    const starterPack = createStarterProjectStandards(locale);
    const missingStarter = starterPack.find((doc) => !presentCategories.has(doc.category));

    if (missingStarter) {
      distilledLessons.push(
        zh
          ? {
              id: `lesson_gap_${missingStarter.category}`,
              category: missingStarter.category,
              title: `补齐项目默认规范：${missingStarter.title}`,
              rationale: `当前项目尚未启用 ${missingStarter.category} 类 AI 自动注入规范，补齐后可让 AI 生成结果保持团队一致水准。`,
              ruleMarkdown: missingStarter.contentMarkdown,
              directiveText: missingStarter.summary ?? missingStarter.title,
            }
          : {
              id: `lesson_gap_${missingStarter.category}`,
              category: missingStarter.category,
              title: `Adopt Core Standard: ${missingStarter.title}`,
              rationale: `No active AI-injected '${missingStarter.category}' standard is configured yet; adopting one keeps AI outputs consistent across the team.`,
              ruleMarkdown: missingStarter.contentMarkdown,
              directiveText: missingStarter.summary ?? missingStarter.title,
            },
      );
    } else {
      distilledLessons.push(
        zh
          ? {
              id: "lesson_landing_cadence",
              category: "general",
              title: "建立每周期交付落地复盘与验收留痕规范",
              rationale:
                "当前核心 PRD、UI 与工程规范均已就绪，建议将周期末落地总结与经验提炼固定为团队常态节奏。",
              ruleMarkdown: [
                "- 每个迭代周期结束时自动汇总已落地项、合并 PR、验证 AC 与下阶段优先级，发布团队 Project Update。",
                "- 每次复盘至少审视 1 条可复用的设计或工程规范，持续沉淀进团队 Docs & Rules。",
              ].join("\n"),
              directiveText:
                "Publish a structured Landing Recap at the close of each cycle and promote recurring learnings into Project Standards.",
            }
          : {
              id: "lesson_landing_cadence",
              category: "general",
              title: "Standardize End-of-Cycle Landing Recaps & Verification",
              rationale:
                "Core PRD, UI, and engineering standards are active; codify a lightweight end-of-cycle landing recap ritual to compound team learnings.",
              ruleMarkdown: [
                "- Publish a structured Project Update at the end of every cycle summarizing shipped work, merged PRs, verified ACs, and next-horizon priorities.",
                "- Promote at least one recurring lesson from each retrospective into active Project Standards.",
              ].join("\n"),
              directiveText:
                "Publish a structured Landing Recap at the close of each cycle and promote recurring learnings into Project Standards.",
            },
      );
    }
  }

  return {
    title,
    periodLabel,
    health,
    summaryMarkdown,
    shippedCodes,
    deliveredPoints,
    metrics: {
      shippedCount: shippedCards.length,
      inFlightCount: inFlightCards.length,
      blockedCount: blockedCards.length,
      mergedPrCount: mergedPrs.length,
      verifiedAcCount,
      totalAcCount,
      avgVelocity: velocity.averagePoints,
    },
    distilledLessons: distilledLessons.slice(0, 4),
  };
}
