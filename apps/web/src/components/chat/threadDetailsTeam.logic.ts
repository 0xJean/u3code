import {
  resolveLatestGateApprovals,
  type ChangeRequestAudit,
  type GateApproval,
  type GateRule,
  type ProjectStandardDoc,
  type TeamBoardMessage,
} from "@u3code/hub-contracts";

export type ThreadTeamDueKind = "overdue" | "due_today" | "due_soon" | "on_schedule" | "none";

export interface ThreadTeamDueStatus {
  readonly kind: ThreadTeamDueKind;
  readonly daysDelta: number;
  readonly targetDate: string | null;
}

export interface ThreadTeamGateEntry {
  readonly gate: GateRule;
  readonly status: "approved" | "rejected" | "pending";
  readonly latestApproval: GateApproval | null;
  readonly isRequired: boolean;
}

export interface ThreadTeamGateSummary {
  readonly entries: ReadonlyArray<ThreadTeamGateEntry>;
  readonly approvedCount: number;
  readonly rejectedCount: number;
  readonly pendingCount: number;
  readonly totalCount: number;
}

export interface ThreadTeamPrGuardrailSummary {
  readonly openCount: number;
  readonly totalCount: number;
  readonly oversizedCount: number;
  readonly botBlockedCount: number;
  readonly ciFailedCount: number;
  readonly readyForHumanReviewCount: number;
  readonly primaryPr: ChangeRequestAudit | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoDayUtc(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  const utc = Date.UTC(year, month - 1, day);
  return Number.isNaN(utc) ? null : utc;
}

function todayUtcDay(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function computeThreadTeamDueStatus(input: {
  readonly dueDate: string | null | undefined;
  readonly cycleEndDate?: string | null | undefined;
  readonly now?: Date | undefined;
}): ThreadTeamDueStatus {
  const targetDate = input.dueDate?.trim() || input.cycleEndDate?.trim() || null;
  const targetMs = parseIsoDayUtc(targetDate);
  if (targetMs === null || targetDate === null) {
    return { kind: "none", daysDelta: 0, targetDate: null };
  }
  const todayMs = todayUtcDay(input.now ?? new Date());
  const daysDelta = Math.round((targetMs - todayMs) / MS_PER_DAY);
  if (daysDelta < 0) {
    return { kind: "overdue", daysDelta, targetDate };
  }
  if (daysDelta === 0) {
    return { kind: "due_today", daysDelta: 0, targetDate };
  }
  if (daysDelta <= 3) {
    return { kind: "due_soon", daysDelta, targetDate };
  }
  return { kind: "on_schedule", daysDelta, targetDate };
}

export function evaluateWorkItemGates(
  gates: ReadonlyArray<GateRule>,
  approvals: ReadonlyArray<GateApproval>,
): ThreadTeamGateSummary {
  const latestMap = resolveLatestGateApprovals(approvals);
  let approvedCount = 0;
  let rejectedCount = 0;
  let pendingCount = 0;

  const entries: ThreadTeamGateEntry[] = gates.map((gate) => {
    const latest = latestMap.get(gate.key) ?? null;
    const status: ThreadTeamGateEntry["status"] =
      latest?.status === "approved"
        ? "approved"
        : latest?.status === "rejected"
          ? "rejected"
          : "pending";
    if (status === "approved") approvedCount += 1;
    else if (status === "rejected") rejectedCount += 1;
    else pendingCount += 1;
    return {
      gate,
      status,
      latestApproval: latest,
      isRequired: gate.optional !== true,
    };
  });

  return {
    entries,
    approvedCount,
    rejectedCount,
    pendingCount,
    totalCount: entries.length,
  };
}

export function summarizePrGuardrails(
  changeRequests: ReadonlyArray<ChangeRequestAudit>,
): ThreadTeamPrGuardrailSummary {
  const openPrs = changeRequests.filter((pr) => pr.state === "open" || pr.state === "draft");
  let oversizedCount = 0;
  let botBlockedCount = 0;
  let ciFailedCount = 0;
  let readyForHumanReviewCount = 0;

  for (const pr of openPrs) {
    if (pr.isOversized) oversizedCount += 1;
    if (pr.automatedReview.status === "blocking" || pr.triageBucket === "bot_blocked") {
      botBlockedCount += 1;
    }
    if (pr.qualitySignals.ciStatus === "failure" || pr.triageBucket === "ci_blocked") {
      ciFailedCount += 1;
    }
    if (pr.triageBucket === "ready_for_human_review") {
      readyForHumanReviewCount += 1;
    }
  }

  const primaryPr = openPrs[0] ?? changeRequests[0] ?? null;
  return {
    openCount: openPrs.length,
    totalCount: changeRequests.length,
    oversizedCount,
    botBlockedCount,
    ciFailedCount,
    readyForHumanReviewCount,
    primaryPr,
  };
}

export function buildRuleInjectionSnippet(doc: ProjectStandardDoc): string {
  const content = doc.contentMarkdown.trim();
  const excerpt = content.length > 600 ? `${content.slice(0, 597).trimEnd()}...` : content;
  const refs =
    doc.referenceUrls && doc.referenceUrls.length > 0
      ? `\n${doc.referenceUrls.map((url) => `- ${url}`).join("\n")}`
      : "";
  return `### [${doc.category}] ${doc.title}\n${excerpt}${refs}`;
}

export function appendPromptSnippet(existingPrompt: string, snippet: string): string {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return existingPrompt;
  const cleanExisting = existingPrompt.trimEnd();
  if (!cleanExisting) return cleanSnippet;
  if (cleanExisting.includes(cleanSnippet)) return existingPrompt;
  return `${cleanExisting}\n\n${cleanSnippet}`;
}

export function filterWorkItemBoardMessages(
  messages: ReadonlyArray<TeamBoardMessage>,
  workItemId: string,
  workItemCode: string,
  limit = 3,
): ReadonlyArray<TeamBoardMessage> {
  const normalizedCode = `[${workItemCode.toUpperCase()}]`;
  const matched = messages.filter(
    (message) =>
      message.workItemId === workItemId ||
      message.workItemCode?.toUpperCase() === workItemCode.toUpperCase() ||
      message.body.toUpperCase().includes(normalizedCode),
  );
  return matched.toSorted((a, b) => b.seq - a.seq).slice(0, Math.max(0, limit));
}
