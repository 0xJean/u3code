import type {
  ChangeRequestAudit,
  GateApproval,
  GateRule,
  ProjectStandardDoc,
  TeamBoardMessage,
} from "@u3code/hub-contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appendPromptSnippet,
  buildRuleInjectionSnippet,
  computeThreadTeamDueStatus,
  evaluateWorkItemGates,
  filterWorkItemBoardMessages,
  summarizePrGuardrails,
} from "./threadDetailsTeam.logic";

describe("threadDetailsTeam.logic", () => {
  it("computes due status across overdue, due today, due soon, on schedule, and fallback cycle end", () => {
    const now = new Date(2026, 10, 29, 10, 0, 0);
    expect(computeThreadTeamDueStatus({ dueDate: "2026-11-27", now })).toEqual({
      kind: "overdue",
      daysDelta: -2,
      targetDate: "2026-11-27",
    });
    expect(computeThreadTeamDueStatus({ dueDate: "2026-11-29", now })).toEqual({
      kind: "due_today",
      daysDelta: 0,
      targetDate: "2026-11-29",
    });
    expect(computeThreadTeamDueStatus({ dueDate: "2026-12-01", now })).toEqual({
      kind: "due_soon",
      daysDelta: 2,
      targetDate: "2026-12-01",
    });
    expect(computeThreadTeamDueStatus({ dueDate: null, cycleEndDate: "2026-12-10", now })).toEqual({
      kind: "on_schedule",
      daysDelta: 11,
      targetDate: "2026-12-10",
    });
    expect(computeThreadTeamDueStatus({ dueDate: null, cycleEndDate: null, now })).toEqual({
      kind: "none",
      daysDelta: 0,
      targetDate: null,
    });
  });

  it("evaluates work item gates using the latest chronological decision", () => {
    const gates: GateRule[] = [
      { key: "prd_signoff", label: "PRD Signoff", requiredRoles: ["pm"], beforeStage: "in_dev" },
      {
        key: "code_review",
        label: "Code Review",
        requiredRoles: ["lead"],
        beforeStage: "done",
        optional: true,
      },
      { key: "qa_verify", label: "QA Verify", requiredRoles: ["qa"], beforeStage: "done" },
    ];
    const approvals: GateApproval[] = [
      {
        id: "ga_1",
        targetType: "work_item",
        targetId: "wi_1",
        gateKey: "prd_signoff",
        status: "approved",
        approvedBy: "u_1",
        note: "ok",
        evidenceUrls: [],
        createdAt: "2026-11-28T10:00:00.000Z",
      },
      {
        id: "ga_2",
        targetType: "work_item",
        targetId: "wi_1",
        gateKey: "prd_signoff",
        status: "rejected",
        approvedBy: "u_2",
        note: "needs AC",
        evidenceUrls: [],
        createdAt: "2026-11-29T10:00:00.000Z",
      },
      {
        id: "ga_3",
        targetType: "work_item",
        targetId: "wi_1",
        gateKey: "code_review",
        status: "approved",
        approvedBy: "u_3",
        note: "LGTM",
        evidenceUrls: [],
        createdAt: "2026-11-29T11:00:00.000Z",
      },
    ];

    const summary = evaluateWorkItemGates(gates, approvals);
    expect(summary.totalCount).toBe(3);
    expect(summary.approvedCount).toBe(1);
    expect(summary.rejectedCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(summary.entries[0]?.status).toBe("rejected");
    expect(summary.entries[1]?.status).toBe("approved");
    expect(summary.entries[1]?.isRequired).toBe(false);
    expect(summary.entries[2]?.status).toBe("pending");
  });

  it("summarizes open PR guardrails cleanly", () => {
    const basePr: ChangeRequestAudit = {
      id: "cr_1",
      forgeKind: "github",
      repoFullName: "0xJean/u3code",
      number: 42,
      workItemId: "wi_1",
      title: "feat: panel",
      url: "https://github.com/0xJean/u3code/pull/42",
      headBranch: "feat/panel",
      baseBranch: "main",
      baseBranchRole: "integration",
      headSha: "abc123",
      authorVcsLogin: "jean",
      state: "open",
      additions: 480,
      deletions: 60,
      isOversized: true,
      automatedReview: { status: "blocking", blockingCount: 1, reviewers: [] },
      qualitySignals: { ciStatus: "failure", signals: {} },
      humanReviewState: "pending",
      triageBucket: "bot_blocked",
      mergedAt: null,
      updatedAt: "2026-11-29T12:00:00.000Z",
    };
    const mergedPr: ChangeRequestAudit = {
      ...basePr,
      id: "cr_2",
      number: 41,
      state: "merged",
      isOversized: false,
      automatedReview: { status: "pass", blockingCount: 0, reviewers: [] },
      qualitySignals: { ciStatus: "success", signals: {} },
      triageBucket: "merged",
    };

    const summary = summarizePrGuardrails([mergedPr, basePr]);
    expect(summary.openCount).toBe(1);
    expect(summary.totalCount).toBe(2);
    expect(summary.oversizedCount).toBe(1);
    expect(summary.botBlockedCount).toBe(1);
    expect(summary.ciFailedCount).toBe(1);
    expect(summary.primaryPr?.number).toBe(42);
  });

  it("builds rule injection snippets and appends without duplicating", () => {
    const doc: ProjectStandardDoc = {
      id: "std_1",
      category: "ui_prototype",
      title: "Semantic Tokens Only",
      contentMarkdown: "Never use raw hex colors; stick to CSS theme variables.",
      referenceUrls: ["https://example.com/design"],
      injectIntoAi: true,
    };

    const snippet = buildRuleInjectionSnippet(doc);
    expect(snippet).toContain("### [ui_prototype] Semantic Tokens Only");
    expect(snippet).toContain("- https://example.com/design");

    const first = appendPromptSnippet("Implement right panel", snippet);
    expect(first).toBe(`Implement right panel\n\n${snippet}`);
    expect(appendPromptSnippet(first, snippet)).toBe(first);
    expect(appendPromptSnippet("", snippet)).toBe(snippet);
  });

  it("filters and orders recent board messages tied to a work item", () => {
    const mk = (overrides: Partial<TeamBoardMessage>): TeamBoardMessage => ({
      id: "m_1",
      workspaceId: "ws_1",
      projectId: "p_1",
      seq: 1,
      kind: "message",
      authorType: "human",
      authorUserId: "u_1",
      authorHandle: "jean",
      authorDisplayName: "Jean",
      mentions: [],
      body: "hello",
      workItemId: null,
      workItemCode: null,
      changeRequestId: null,
      changeRequestRef: null,
      createdAt: "2026-11-29T10:00:00.000Z",
      ...overrides,
    });

    const filtered = filterWorkItemBoardMessages(
      [
        mk({ id: "m1", seq: 1, workItemId: "wi_1", body: "started" }),
        mk({ id: "m2", seq: 2, body: "unrelated" }),
        mk({ id: "m3", seq: 5, body: "[JEAN1-1] review ready" }),
        mk({ id: "m4", seq: 3, workItemCode: "JEAN1-1", body: "ac updated" }),
        mk({ id: "m5", seq: 4, workItemId: "wi_1", body: "pushed fix" }),
      ],
      "wi_1",
      "JEAN1-1",
      3,
    );

    expect(filtered.map((m) => m.id)).toEqual(["m3", "m5", "m4"]);
  });
});
