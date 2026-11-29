import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  AgileHorizon,
  ArtifactStatus,
  BranchTopology,
  COCKPIT_PROMPT_SLOTS,
  CockpitPromptSlot,
  CycleStatus,
  DEFAULT_REPO_POLICY,
  DeliveryTrack,
  DesignTier,
  HubWsEvent,
  MilestoneStatus,
  MilestoneTone,
  PipelinePhase,
  ProjectCycle,
  ProjectMilestone,
  ProjectStandardCategory,
  ProjectStandardDoc,
  ProjectUpdateEntry,
  ProjectUpdateHealth,
  PulseCreateInput,
  RepoPolicy,
  STORY_POINT_SCALE,
  TeamBoardCreateInput,
  TeamBoardListResponse,
  TeamBoardMessage,
  WORKFLOW_PRESETS,
  WorkItemLifecycleMeta,
  WorkflowConfig,
  buildCycleBurnupSeries,
  buildLifecycleAttributesPatch,
  computeCockpitInsights,
  computeCycleProgress,
  computeMilestoneProgress,
  computeTeamVelocity,
  createStarterProjectStandards,
  createWorkflowConfigFromPreset,
  defaultDeliveryTrackForItemType,
  deriveWorkItemPipelinePhase,
  extractBoardMentions,
  isGateCurrentlyApproved,
  isPrototypeSkipped,
  isWorkItemCancelledStage,
  isWorkItemClosedStage,
  isWorkItemDoneStage,
  readWorkItemLifecycle,
  recommendPrMergeStrategy,
  resolveLatestGateApprovals,
  resolveNextWorkflowStage,
  resolveReopenStageId,
  resolveWorkItemSchedule,
  selectInjectedStandards,
  standardGitHubLabels,
  suggestNextCycleDraft,
  suggestWorkItemBranchName,
  synthesizeProjectLandingRecap,
  type ChangeRequestAudit,
  type CockpitWorkItemCard,
  type Project,
  type ProjectMemory,
  type ReleaseCard,
} from "./index.ts";

const decodeDesignTier = Schema.decodeSync(DesignTier);
const decodeBranchTopology = Schema.decodeSync(BranchTopology);
const decodeArtifactStatus = Schema.decodeSync(ArtifactStatus);
const decodePipelinePhase = Schema.decodeSync(PipelinePhase);
const decodeWorkItemLifecycleMeta = Schema.decodeSync(WorkItemLifecycleMeta);
const decodePromptSlot = Schema.decodeSync(CockpitPromptSlot);
const decodeStandardCategory = Schema.decodeSync(ProjectStandardCategory);
const decodeUpdateHealth = Schema.decodeSync(ProjectUpdateHealth);

describe("hub-contracts schemas and presets", () => {
  it("decodes built-in workflow presets cleanly", () => {
    const decodeWorkflow = Schema.decodeUnknownSync(WorkflowConfig);
    const lean = decodeWorkflow(WORKFLOW_PRESETS.lean);
    const full = decodeWorkflow(WORKFLOW_PRESETS["full-delivery"]);

    expect(lean.stages.map((s) => s.id)).toEqual([
      "backlog",
      "in_progress",
      "review",
      "done",
      "cancelled",
    ]);
    expect(lean.gates).toHaveLength(0);
    expect(full.stages.length).toBe(9);
    expect(full.stages.map((s) => s.id)).toContain("cancelled");
    expect(full.gates.map((g) => g.key)).toContain("prod_go");
  });

  it("clones presets safely without mutating defaults", () => {
    const custom = createWorkflowConfigFromPreset("full-delivery", {
      progressLedgers: [{ repoFullName: "org/nexus-go", path: "docs/nexus-migration.yaml" }],
    });
    expect(custom.progressLedgers).toHaveLength(1);
    expect(WORKFLOW_PRESETS["full-delivery"].progressLedgers).toHaveLength(0);
  });

  it("decodes generic repo policy supporting multiple bots and branch tiers", () => {
    const decodePolicy = Schema.decodeUnknownSync(RepoPolicy);
    const decoded = decodePolicy({
      ...DEFAULT_REPO_POLICY,
      branches: [
        { name: "dev", role: "integration", mergePolicy: "auto_on_low_risk" },
        { name: "main", role: "release", mergePolicy: "manual" },
      ],
      automatedReviewers: [
        {
          name: "Dotsbot",
          botLogins: ["dotsbot[bot]"],
          blockingStates: ["CHANGES_REQUESTED"],
        },
        {
          name: "CodeRabbit",
          botLogins: ["coderabbitai[bot]"],
          blockingStates: ["CHANGES_REQUESTED"],
        },
      ],
      qualitySignals: [
        {
          key: "diff_coverage",
          checkName: "ci/diff-coverage",
          pattern: "Diff Coverage:\\s*([0-9.]+)%",
          minValue: 75,
          unit: "%",
        },
      ],
    });

    expect(decoded.branches).toHaveLength(2);
    expect(decoded.automatedReviewers).toHaveLength(2);
    expect(decoded.qualitySignals[0]?.minValue).toBe(75);
  });

  it("validates pulse inputs and ws events", () => {
    const decodePulse = Schema.decodeUnknownSync(PulseCreateInput);
    const pulse = decodePulse({
      doneSummary: "Refactored auth middleware",
      decisions: ["Use stateless JWT"],
      blockers: [{ text: "Confirm legacy token TTL", needsAttentionRoles: ["owner"] }],
    });
    expect(pulse.blockers).toHaveLength(1);

    const decodeEvent = Schema.decodeUnknownSync(HubWsEvent);
    const event = decodeEvent({
      type: "change_request.updated",
      workspaceId: "ws_1",
      projectId: "prj_1",
      repoFullName: "org/nexus-go",
      number: 42,
      triageBucket: "bot_blocked",
      blockingCount: 1,
    });
    expect(event.type).toBe("change_request.updated");
  });

  it("resolves latest gate approval status chronologically (rejection revokes earlier approval)", () => {
    const history = [
      {
        id: "gat_1",
        targetType: "work_item" as const,
        targetId: "wi_1",
        gateKey: "qa_ac_pass",
        status: "approved" as const,
        approvedBy: "usr_qa",
        note: "Initial pass",
        evidenceUrls: [],
        createdAt: "2026-11-27T01:00:00.000Z",
      },
      {
        id: "gat_2",
        targetType: "work_item" as const,
        targetId: "wi_1",
        gateKey: "qa_ac_pass",
        status: "rejected" as const,
        approvedBy: "usr_qa",
        note: "Regression on retry path",
        evidenceUrls: [],
        createdAt: "2026-11-27T02:00:00.000Z",
      },
    ];
    expect(isGateCurrentlyApproved(history, "qa_ac_pass")).toBe(false);
    expect(resolveLatestGateApprovals(history).get("qa_ac_pass")?.note).toBe(
      "Regression on retry path",
    );

    const reapproved = [
      ...history,
      {
        id: "gat_3",
        targetType: "work_item" as const,
        targetId: "wi_1",
        gateKey: "qa_ac_pass",
        status: "approved" as const,
        approvedBy: "usr_qa",
        note: "Fix verified",
        evidenceUrls: [],
        createdAt: "2026-11-27T03:00:00.000Z",
      },
    ];
    expect(isGateCurrentlyApproved(reapproved, "qa_ac_pass")).toBe(true);
  });

  it("extracts deduplicated lowercase board mentions and validates board schemas & ws events", () => {
    expect(
      extractBoardMentions(
        "@Alice please check (@bob_dev) with @dotsbot[bot], foo@bar.com, and @alice. Also @core-lead!",
      ),
    ).toEqual(["alice", "bob_dev", "dotsbot[bot]", "core-lead"]);

    const decodeInput = Schema.decodeUnknownSync(TeamBoardCreateInput);
    const input = decodeInput({
      workspaceId: "ws_1",
      projectId: "prj_1",
      body: "@alice ready for review on CORE-1",
      workItemId: "wi_1",
      workItemCode: "CORE-1",
    });
    expect(input.workspaceId).toBe("ws_1");

    const decodeMessage = Schema.decodeUnknownSync(TeamBoardMessage);
    const msg = decodeMessage({
      id: "bmsg_1",
      workspaceId: "ws_1",
      projectId: "prj_1",
      seq: 1,
      kind: "handoff",
      authorType: "human",
      authorUserId: "usr_1",
      authorHandle: "boss",
      authorDisplayName: "Tech Founder",
      mentions: ["alice"],
      body: "@alice ready for review on CORE-1",
      workItemId: "wi_1",
      workItemCode: "CORE-1",
      changeRequestId: null,
      changeRequestRef: null,
      createdAt: "2026-11-27T10:00:00.000Z",
    });

    const decodeList = Schema.decodeUnknownSync(TeamBoardListResponse);
    const list = decodeList({ messages: [msg], head: 1 });
    expect(list.head).toBe(1);
    expect(list.messages[0]?.kind).toBe("handoff");

    const decodeEvent = Schema.decodeUnknownSync(HubWsEvent);
    const boardEvent = decodeEvent({
      type: "board.message_created",
      workspaceId: "ws_1",
      projectId: "prj_1",
      messageId: "bmsg_1",
      seq: 1,
      authorHandle: "boss",
      mentions: ["alice"],
    });
    expect(boardEvent.type).toBe("board.message_created");
  });

  it("reads work item lifecycle metadata with sensible defaults and builds clean attribute patches", () => {
    expect(decodeDesignTier("cross_repo")).toBe("cross_repo");
    expect(decodeBranchTopology("dual_trunk")).toBe("dual_trunk");
    expect(decodeArtifactStatus("approved")).toBe("approved");
    expect(decodePipelinePhase("prototype")).toBe("prototype");

    const baseDefaults = readWorkItemLifecycle({
      itemType: "feature",
      priority: "p1",
      code: "CORE-1",
      title: "Lark interactive gate",
      specMarkdown: "",
      previewUrls: [],
      attributes: {},
    });
    expect(decodeWorkItemLifecycleMeta(baseDefaults)).toEqual({
      plannedStartAt: null,
      dueAt: null,
      deliveryTrack: "product_ui",
      prdStatus: "none",
      prototypeStatus: "none",
      prototypeUrl: null,
      designTier: "medium",
      designDocPath: null,
      githubIssueNumber: null,
      githubIssueUrl: null,
      githubLabels: ["type:feature", "priority:p1"],
      branchTopology: "dual_trunk",
      branchName: null,
      targetBranch: null,
      cycleId: null,
      milestoneId: null,
      roadmapHorizon: null,
      storyPoints: null,
      closedReason: null,
      closedAt: null,
      reopenStage: null,
    });

    const inferredFromArtifacts = readWorkItemLifecycle({
      itemType: "bug",
      priority: "p0",
      code: "CORE-2",
      title: "Fix retry loop",
      specMarkdown:
        "Detailed problem statement explaining root cause, reproduction steps, and acceptance criteria.",
      previewUrls: ["https://preview.example.com/core-2"],
      attributes: {
        githubIssueUrl: "https://github.com/acme/u3code/issues/101",
      },
    });
    expect(inferredFromArtifacts.prdStatus).toBe("draft");
    expect(inferredFromArtifacts.prototypeStatus).toBe("draft");
    expect(inferredFromArtifacts.prototypeUrl).toBe("https://preview.example.com/core-2");
    expect(inferredFromArtifacts.designTier).toBe("small");
    expect(inferredFromArtifacts.githubIssueNumber).toBe(101);
    expect(inferredFromArtifacts.githubLabels).toEqual(["type:bug", "priority:p0"]);

    expect(standardGitHubLabels("security", "p0")).toEqual(["type:hotfix", "priority:p0"]);
    expect(standardGitHubLabels("refactor", "p2")).toEqual(["type:feature", "priority:p2"]);
    expect(standardGitHubLabels("bug", "p3")).toEqual(["type:bug", "priority:p3"]);

    const patch = buildLifecycleAttributesPatch({
      plannedStartAt: "2026-11-27",
      dueAt: "2026-12-04",
      prdStatus: "approved",
      prototypeUrl: "  ",
      githubIssueNumber: 101,
      githubLabels: ["type:feature", "priority:p1", "type:feature", ""],
      branchTopology: "single_trunk",
    });
    expect(patch).toEqual({
      plannedStartAt: "2026-11-27",
      dueAt: "2026-12-04",
      prdStatus: "approved",
      prototypeUrl: null,
      githubIssueNumber: 101,
      githubLabels: ["type:feature", "priority:p1"],
      branchTopology: "single_trunk",
    });
    expect("branchName" in patch).toBe(false);
  });

  it("suggests github-team-workflow branch names and recommends PR merge strategies", () => {
    expect(
      suggestWorkItemBranchName({
        itemType: "feature",
        priority: "p1",
        code: "CORE-1",
        title: "Lark Interactive Gate",
        githubIssueNumber: 101,
      }),
    ).toBe("feat/101-lark-interactive-gate");

    expect(
      suggestWorkItemBranchName({
        itemType: "feature",
        priority: "p1",
        code: "CORE-1",
        title: "Lark Interactive Gate",
      }),
    ).toBe("feat/core-1-lark-interactive-gate");

    expect(
      suggestWorkItemBranchName({
        itemType: "security",
        priority: "p0",
        code: "SEC-9",
        title: "Fix JWT Replay Vulnerability Immediately Before Release Window",
      }),
    ).toBe("hotfix/sec-9-fix-jwt-replay-vulnerability-immedia");

    expect(
      suggestWorkItemBranchName({
        itemType: "bug",
        priority: "p0",
        code: "BUG-3",
        title: "Crash on boot",
        githubIssueNumber: 42,
      }),
    ).toBe("hotfix/42-crash-on-boot");

    expect(
      suggestWorkItemBranchName({
        itemType: "bug",
        priority: "p2",
        code: "BUG-4",
        title: "Fix retry jitter",
      }),
    ).toBe("fix/bug-4-fix-retry-jitter");

    expect(
      suggestWorkItemBranchName({
        itemType: "refactor",
        priority: "p2",
        code: "REF-7",
        title: "Split auth middleware",
      }),
    ).toBe("refactor/ref-7-split-auth-middleware");

    expect(
      suggestWorkItemBranchName({
        itemType: "chore",
        priority: "p3",
        code: "OPS-2",
        title: "实现甘特图视图",
      }),
    ).toBe("chore/ops-2");

    expect(recommendPrMergeStrategy({ headBranch: "main", baseBranch: "dev" })).toEqual({
      method: "merge_commit",
      ruleLabel: "Merge commit (preserve ancestry)",
      isBackMerge: true,
      isFreezeBranch: false,
    });

    expect(recommendPrMergeStrategy({ headBranch: "release/v1.4.0", baseBranch: "dev" })).toEqual({
      method: "merge_commit",
      ruleLabel: "Merge commit (preserve ancestry)",
      isBackMerge: true,
      isFreezeBranch: true,
    });

    expect(recommendPrMergeStrategy({ headBranch: "sync/main-to-dev", baseBranch: "dev" })).toEqual(
      {
        method: "merge_commit",
        ruleLabel: "Merge commit (preserve ancestry)",
        isBackMerge: true,
        isFreezeBranch: false,
      },
    );

    expect(recommendPrMergeStrategy({ headBranch: "release/v1.4.0", baseBranch: "main" })).toEqual({
      method: "merge_commit",
      ruleLabel: "Merge commit (release/hotfix -> main)",
      isBackMerge: false,
      isFreezeBranch: true,
    });

    expect(recommendPrMergeStrategy({ headBranch: "hotfix/42-crash", baseBranch: "main" })).toEqual(
      {
        method: "merge_commit",
        ruleLabel: "Merge commit (release/hotfix -> main)",
        isBackMerge: false,
        isFreezeBranch: false,
      },
    );

    expect(
      recommendPrMergeStrategy({ headBranch: "feat/101-lark-gate", baseBranch: "dev" }),
    ).toEqual({
      method: "squash",
      ruleLabel: "Squash merge (task branch)",
      isBackMerge: false,
      isFreezeBranch: false,
    });

    expect(
      recommendPrMergeStrategy({ headBranch: "fix/102-bug", baseBranch: "release/v1.4.0" }),
    ).toEqual({
      method: "squash",
      ruleLabel: "Squash merge (task branch)",
      isBackMerge: false,
      isFreezeBranch: true,
    });
  });

  it("derives 7-phase delivery funnel and resolves Gantt schedules with overdue detection", () => {
    const makeWorkItem = (overrides: Record<string, unknown> = {}) => ({
      id: "wi_1",
      projectId: "prj_1",
      seqNo: 1,
      code: "CORE-1",
      title: "End-to-end delivery",
      itemType: "feature" as const,
      priority: "p1" as const,
      stage: "scoping",
      health: "on_track" as const,
      assigneeType: "unassigned" as const,
      assigneeUserId: null,
      assigneeRunnerId: null,
      specMarkdown: "",
      specUrl: null,
      previewUrls: [] as string[],
      checklistItems: [],
      attributes: {} as Record<string, unknown>,
      createdBy: "usr_1",
      createdAt: "2026-11-20T10:00:00.000Z",
      updatedAt: "2026-11-20T10:00:00.000Z",
      ...overrides,
    });

    expect(deriveWorkItemPipelinePhase({ workItem: makeWorkItem(), changeRequests: [] })).toBe(
      "intake",
    );
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({
          specMarkdown: "Full PRD specification exceeding forty characters for phase inference.",
        }),
        changeRequests: [],
      }),
    ).toBe("prd");
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({
          previewUrls: ["https://proto.example.com"],
        }),
        changeRequests: [],
      }),
    ).toBe("prototype");
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({ stage: "dev" }),
        changeRequests: [],
      }),
    ).toBe("dev");
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({ stage: "dev" }),
        changeRequests: [
          {
            id: "cr_1",
            forgeKind: "github",
            repoFullName: "acme/u3code",
            number: 12,
            workItemId: "wi_1",
            title: "feat: delivery",
            url: "https://github.com/acme/u3code/pull/12",
            headBranch: "feat/core-1-delivery",
            baseBranch: "dev",
            baseBranchRole: "integration",
            headSha: "abc123",
            authorVcsLogin: "alice",
            state: "open",
            additions: 120,
            deletions: 30,
            isOversized: false,
            automatedReview: { status: "pass", blockingCount: 0, reviewers: [] },
            qualitySignals: { ciStatus: "success", signals: {} },
            humanReviewState: "pending",
            triageBucket: "ready_for_human_review",
            mergedAt: null,
            updatedAt: "2026-11-21T00:00:00.000Z",
          },
        ],
      }),
    ).toBe("review");
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({ stage: "staging" }),
        changeRequests: [],
      }),
    ).toBe("release");
    expect(
      deriveWorkItemPipelinePhase({
        workItem: makeWorkItem({ stage: "done" }),
        changeRequests: [],
      }),
    ).toBe("done");

    expect(
      resolveWorkItemSchedule(makeWorkItem({ priority: "p0" }), "2026-11-23T00:00:00Z"),
    ).toEqual({
      startDate: "2026-11-20",
      dueDate: "2026-11-22",
      isEstimated: true,
      isOverdue: true,
    });

    expect(
      resolveWorkItemSchedule(
        makeWorkItem({
          stage: "done",
          priority: "p0",
        }),
        "2026-11-27T00:00:00Z",
      ),
    ).toEqual({
      startDate: "2026-11-20",
      dueDate: "2026-11-22",
      isEstimated: true,
      isOverdue: false,
    });

    expect(
      resolveWorkItemSchedule(
        makeWorkItem({
          attributes: {
            plannedStartAt: "2026-11-25T09:00:00Z",
            dueAt: "2026-12-02",
          },
        }),
        "2026-11-27",
      ),
    ).toEqual({
      startDate: "2026-11-25",
      dueDate: "2026-12-02",
      isEstimated: false,
      isOverdue: false,
    });
  });

  it("validates agile cycle/milestone schemas, clones them in presets, and patches lifecycle agile attributes including null clears", () => {
    const decodeHorizon = Schema.decodeSync(AgileHorizon);
    const decodeMilestoneStatus = Schema.decodeSync(MilestoneStatus);
    const decodeMilestoneTone = Schema.decodeSync(MilestoneTone);
    const decodeCycleStatus = Schema.decodeSync(CycleStatus);
    const decodeMilestone = Schema.decodeUnknownSync(ProjectMilestone);
    const decodeCycle = Schema.decodeUnknownSync(ProjectCycle);
    const decodeWorkflow = Schema.decodeUnknownSync(WorkflowConfig);

    expect(STORY_POINT_SCALE).toEqual([1, 2, 3, 5, 8, 13]);
    expect(decodeHorizon("now")).toBe("now");
    expect(decodeMilestoneStatus("active")).toBe("active");
    expect(decodeMilestoneTone("violet")).toBe("violet");
    expect(decodeCycleStatus("active")).toBe("active");

    const cycle = decodeCycle({
      id: "cyc_1",
      number: 1,
      name: "Cycle 1",
      goal: "Ship Agile planning",
      startDate: "2026-11-01",
      endDate: "2026-11-14",
      status: "active",
      capacityPoints: 24,
      completedPoints: null,
      completedAt: null,
    });
    const milestone = decodeMilestone({
      id: "mls_1",
      name: "Q4 Cockpit GA",
      description: "Core delivery cockpit launch",
      horizon: "now",
      status: "active",
      targetDate: "2026-12-15",
      colorTone: "primary",
      createdAt: "2026-11-01T00:00:00.000Z",
    });

    const cloned = createWorkflowConfigFromPreset("full-delivery", {
      cycles: [cycle],
      milestones: [milestone],
    });
    expect(decodeWorkflow(cloned).cycles).toEqual([cycle]);
    expect(decodeWorkflow(cloned).milestones).toEqual([milestone]);
    expect(WORKFLOW_PRESETS["full-delivery"].cycles).toBeUndefined();
    expect(WORKFLOW_PRESETS["full-delivery"].milestones).toBeUndefined();

    const parsedLifecycle = readWorkItemLifecycle({
      itemType: "feature",
      priority: "p1",
      code: "AGL-1",
      title: "Cycle burnup chart",
      specMarkdown: "",
      previewUrls: [],
      attributes: {
        cycleId: " cyc_1 ",
        milestoneId: " mls_1 ",
        roadmapHorizon: "next",
        storyPoints: "8",
      },
    });
    expect(parsedLifecycle.cycleId).toBe("cyc_1");
    expect(parsedLifecycle.milestoneId).toBe("mls_1");
    expect(parsedLifecycle.roadmapHorizon).toBe("next");
    expect(parsedLifecycle.storyPoints).toBe(8);

    const invalidLifecycle = readWorkItemLifecycle({
      itemType: "bug",
      priority: "p2",
      code: "AGL-2",
      title: "Edge validation",
      specMarkdown: "",
      previewUrls: [],
      attributes: {
        cycleId: "   ",
        milestoneId: 123,
        roadmapHorizon: "someday",
        storyPoints: 101,
      },
    });
    expect(invalidLifecycle.cycleId).toBeNull();
    expect(invalidLifecycle.milestoneId).toBeNull();
    expect(invalidLifecycle.roadmapHorizon).toBeNull();
    expect(invalidLifecycle.storyPoints).toBeNull();

    const zeroPoints = readWorkItemLifecycle({
      itemType: "chore",
      priority: "p3",
      code: "AGL-3",
      title: "Zero points invalid",
      specMarkdown: "",
      previewUrls: [],
      attributes: { storyPoints: 0 },
    });
    expect(zeroPoints.storyPoints).toBeNull();

    const patchSet = buildLifecycleAttributesPatch({
      cycleId: " cyc_1 ",
      milestoneId: " mls_1 ",
      roadmapHorizon: "now",
      storyPoints: 5,
    });
    expect(patchSet).toEqual({
      cycleId: "cyc_1",
      milestoneId: "mls_1",
      roadmapHorizon: "now",
      storyPoints: 5,
    });

    const patchClear = buildLifecycleAttributesPatch({
      cycleId: null,
      milestoneId: null,
      roadmapHorizon: null,
      storyPoints: null,
    });
    expect(patchClear).toEqual({
      cycleId: null,
      milestoneId: null,
      roadmapHorizon: null,
      storyPoints: null,
    });
    expect("dueAt" in patchClear).toBe(false);
  });

  it("computes cycle progress, burnup series, team velocity, milestone progress, and next cycle drafts deterministically", () => {
    const makeCard = (
      id: string,
      overrides: Partial<CockpitWorkItemCard["workItem"]> = {},
      changeRequests: CockpitWorkItemCard["changeRequests"] = [],
    ): CockpitWorkItemCard => ({
      workItem: {
        id,
        projectId: "prj_1",
        seqNo: 1,
        code: `AGL-${id}`,
        title: `Item ${id}`,
        itemType: "feature",
        priority: "p1",
        stage: "dev",
        health: "on_track",
        assigneeType: "unassigned",
        assigneeUserId: null,
        assigneeRunnerId: null,
        specMarkdown: "",
        specUrl: null,
        previewUrls: [],
        checklistItems: [],
        attributes: {},
        createdBy: "usr_1",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:00.000Z",
        ...overrides,
      },
      latestPulse: null,
      changeRequests,
      gateApprovals: [],
      checklistVerifiedCount: 0,
      checklistTotalCount: 0,
    });

    const activeCycle: ProjectCycle = {
      id: "cyc_2",
      number: 2,
      name: "Cycle 2",
      startDate: "2026-11-01",
      endDate: "2026-11-14",
      status: "active",
      capacityPoints: 20,
    };

    const cards: CockpitWorkItemCard[] = [
      makeCard("1", {
        stage: "done",
        updatedAt: "2026-11-03T15:00:00.000Z",
        attributes: { cycleId: "cyc_2", milestoneId: "mls_1", storyPoints: 5 },
      }),
      makeCard("2", {
        stage: "done",
        updatedAt: "2026-11-06T12:00:00.000Z",
        attributes: { cycleId: "cyc_2", milestoneId: "mls_1", storyPoints: 3 },
      }),
      makeCard("3", {
        stage: "dev",
        health: "on_track",
        attributes: { cycleId: "cyc_2", milestoneId: "mls_1", storyPoints: 8, dueAt: "2026-11-05" },
      }),
      makeCard("4", {
        stage: "prd",
        health: "blocked",
        attributes: {
          cycleId: "cyc_other",
          milestoneId: "mls_1",
          storyPoints: 5,
          dueAt: "2026-11-20",
        },
      }),
      makeCard("5", {
        stage: "review",
        attributes: { milestoneId: "mls_1", storyPoints: 3, dueAt: "2026-11-20" },
      }),
    ];

    const healthyProgress = computeCycleProgress(activeCycle, cards, "2026-11-07");
    expect(healthyProgress).toEqual({
      totalItems: 3,
      doneItems: 2,
      activeItems: 1,
      blockedItems: 0,
      totalPoints: 16,
      donePoints: 8,
      itemCompletionPct: 67,
      pointsCompletionPct: 50,
      daysTotal: 14,
      daysElapsed: 7,
      daysRemaining: 7,
      idealPacePct: 50,
      capacityPoints: 20,
      capacityUtilizationPct: 80,
      scopeHealth: "healthy",
    });

    // Near end of sprint with <75% items done triggers at_risk
    const nearEndProgress = computeCycleProgress(activeCycle, cards, "2026-11-12");
    expect(nearEndProgress.daysRemaining).toBe(2);
    expect(nearEndProgress.scopeHealth).toBe("at_risk");

    // Overcommitted when points exceed capacityPoints
    const overcommittedProgress = computeCycleProgress(
      { ...activeCycle, capacityPoints: 12 },
      cards,
      "2026-11-07",
    );
    expect(overcommittedProgress.capacityUtilizationPct).toBe(133);
    expect(overcommittedProgress.scopeHealth).toBe("overcommitted");

    // Unestimated cycle falls back pointsCompletionPct to itemCompletionPct
    const unestimatedCards = [
      makeCard("u1", { stage: "done", updatedAt: "2026-11-02", attributes: { cycleId: "cyc_u" } }),
      makeCard("u2", { stage: "dev", attributes: { cycleId: "cyc_u" } }),
    ];
    const unestimatedCycle: ProjectCycle = {
      id: "cyc_u",
      number: 1,
      name: "Unestimated",
      startDate: "2026-11-01",
      endDate: "2026-11-10",
      status: "active",
    };
    const unestimatedProgress = computeCycleProgress(
      unestimatedCycle,
      unestimatedCards,
      "2026-11-03",
    );
    expect(unestimatedProgress.totalPoints).toBe(0);
    expect(unestimatedProgress.itemCompletionPct).toBe(50);
    expect(unestimatedProgress.pointsCompletionPct).toBe(50);

    // Burnup series for 14-day cycle has 14 day-by-day points, null after today
    const burnup = buildCycleBurnupSeries(activeCycle, cards, "2026-11-07");
    expect(burnup).toHaveLength(14);
    expect(burnup[0]).toEqual({
      dayIndex: 0,
      date: "2026-11-01",
      idealPoints: 0,
      scopePoints: 16,
      completedPoints: 0,
    });
    expect(burnup[2]?.date).toBe("2026-11-03");
    expect(burnup[2]?.completedPoints).toBe(5);
    expect(burnup[5]?.date).toBe("2026-11-06");
    expect(burnup[5]?.completedPoints).toBe(8);
    expect(burnup[6]?.date).toBe("2026-11-07");
    expect(burnup[6]?.completedPoints).toBe(8);
    expect(burnup[7]?.date).toBe("2026-11-08");
    expect(burnup[7]?.completedPoints).toBeNull();
    expect(burnup[13]?.idealPoints).toBe(16);

    // Unestimated burnup uses item count as scale
    const unestimatedBurnup = buildCycleBurnupSeries(
      unestimatedCycle,
      unestimatedCards,
      "2026-11-03",
    );
    expect(unestimatedBurnup[0]?.scopePoints).toBe(2);
    expect(unestimatedBurnup[1]?.completedPoints).toBe(1);

    // Long cycle (>15 days) samples down to 15 evenly spaced points from startDate to endDate
    const longBurnup = buildCycleBurnupSeries(
      { ...activeCycle, startDate: "2026-11-01", endDate: "2026-12-30" },
      cards,
      "2026-11-15",
    );
    expect(longBurnup).toHaveLength(15);
    expect(longBurnup[0]?.date).toBe("2026-11-01");
    expect(longBurnup[14]?.date).toBe("2026-12-30");

    // Velocity calculation across completed cycles (respects completedPoints ?? donePointsFromCards)
    expect(computeTeamVelocity([], cards)).toEqual({
      completedCycles: 0,
      averagePoints: 0,
      latestPoints: 0,
      trend: "none",
    });
    const velocity = computeTeamVelocity(
      [
        {
          id: "cyc_3",
          number: 3,
          name: "Cycle 3",
          startDate: "2026-10-15",
          endDate: "2026-10-28",
          status: "completed",
          completedPoints: 24,
        },
        {
          id: "cyc_1",
          number: 1,
          name: "Cycle 1",
          startDate: "2026-10-01",
          endDate: "2026-10-14",
          status: "completed",
          completedPoints: 16,
        },
        activeCycle,
      ],
      cards,
    );
    expect(velocity).toEqual({
      completedCycles: 2,
      averagePoints: 20,
      latestPoints: 24,
      trend: "up",
    });

    const cardFallbackVelocity = computeTeamVelocity(
      [
        {
          id: "cyc_prev",
          number: 1,
          name: "Cycle 1",
          startDate: "2026-10-01",
          endDate: "2026-10-14",
          status: "completed",
          completedPoints: 20,
        },
        {
          id: "cyc_2",
          number: 2,
          name: "Cycle 2",
          startDate: "2026-11-01",
          endDate: "2026-11-14",
          status: "completed",
        },
      ],
      cards,
    );
    expect(cardFallbackVelocity).toEqual({
      completedCycles: 2,
      averagePoints: 14,
      latestPoints: 8,
      trend: "down",
    });

    // Milestone progress summary
    const milestone: ProjectMilestone = {
      id: "mls_1",
      name: "Core Launch",
      horizon: "now",
      status: "active",
      targetDate: "2026-12-01",
    };
    const milestoneProgress = computeMilestoneProgress(milestone, cards, "2026-11-07");
    expect(milestoneProgress).toEqual({
      totalItems: 5,
      doneItems: 2,
      activeItems: 3,
      overdueItems: 1,
      blockedItems: 1,
      totalPoints: 24,
      donePoints: 8,
      completionPct: 33,
      prdCount: 1,
      devCount: 1,
      reviewCount: 1,
    });

    // Next cycle draft suggestions
    expect(suggestNextCycleDraft([], "2026-11-28")).toEqual({
      number: 1,
      name: "Cycle 1",
      startDate: "2026-11-28",
      endDate: "2026-12-11",
      capacityPoints: 20,
    });

    expect(
      suggestNextCycleDraft(
        [
          {
            id: "cyc_1",
            number: 1,
            name: "Cycle 1",
            startDate: "2026-11-01",
            endDate: "2026-11-14",
            status: "completed",
            completedPoints: 18,
          },
          {
            id: "cyc_2",
            number: 2,
            name: "Cycle 2",
            startDate: "2026-11-15",
            endDate: "2026-11-28",
            status: "completed",
            completedPoints: 25,
          },
        ],
        "2026-11-20",
      ),
    ).toEqual({
      number: 3,
      name: "Cycle 3",
      startDate: "2026-11-29",
      endDate: "2026-12-12",
      capacityPoints: 22,
    });

    // When all existing cycles ended in the past, starts today
    expect(
      suggestNextCycleDraft(
        [
          {
            id: "cyc_1",
            number: 4,
            name: "Cycle 4",
            startDate: "2026-10-01",
            endDate: "2026-10-14",
            status: "completed",
            completedPoints: 15,
          },
        ],
        "2026-11-28",
      ),
    ).toEqual({
      number: 5,
      name: "Cycle 5",
      startDate: "2026-11-28",
      endDate: "2026-12-11",
      capacityPoints: 15,
    });
  });

  it("validates standards & project updates schemas, filters AI-injected standards per slot, and builds localized starter packs", () => {
    expect(COCKPIT_PROMPT_SLOTS).toHaveLength(8);
    expect(COCKPIT_PROMPT_SLOTS).toContain("landing_recap");
    expect(decodePromptSlot("landing_recap")).toBe("landing_recap");
    expect(decodeStandardCategory("ui_prototype")).toBe("ui_prototype");
    expect(decodeUpdateHealth("at_risk")).toBe("at_risk");
    expect(isWorkItemDoneStage("done")).toBe(true);
    expect(isWorkItemDoneStage("dev")).toBe(false);

    const decodeDoc = Schema.decodeUnknownSync(ProjectStandardDoc);
    const decodeUpdate = Schema.decodeUnknownSync(ProjectUpdateEntry);
    const decodeWorkflow = Schema.decodeUnknownSync(WorkflowConfig);

    const prdDoc = decodeDoc({
      id: "std_prd",
      category: "prd",
      title: "PRD Standard",
      summary: "Require Non-Goals and ACs",
      contentMarkdown: "- Include Non-Goals and AC checklist.",
      referenceUrls: ["https://docs.example.com/prd"],
      injectIntoAi: true,
      updatedAt: "2026-11-28T00:00:00.000Z",
      updatedBy: "usr_pm",
    });
    const uiDoc = decodeDoc({
      id: "std_ui",
      category: "ui_prototype",
      title: "UI Token Standard",
      contentMarkdown: "- Use semantic light/dark tokens only.",
      injectIntoAi: true,
    });
    const engDoc = decodeDoc({
      id: "std_eng",
      category: "engineering",
      title: "PR Standard",
      contentMarkdown: "- Keep PRs <= 400 lines.",
      injectIntoAi: true,
    });
    const generalDoc = decodeDoc({
      id: "std_gen",
      category: "general",
      title: "Terminology",
      contentMarkdown: "- Always name the product U3 Code.",
      injectIntoAi: true,
    });
    const disabledDoc = decodeDoc({
      id: "std_off",
      category: "prd",
      title: "Reference Archive",
      contentMarkdown: "- Historical notes only.",
      injectIntoAi: false,
    });
    const blankDoc = decodeDoc({
      id: "std_blank",
      category: "general",
      title: "Blank Draft",
      contentMarkdown: "   ",
      injectIntoAi: true,
    });

    const updateEntry = decodeUpdate({
      id: "upd_1",
      title: "Cycle 1 Recap",
      health: "on_track",
      summaryMarkdown: "## What Landed\n- Shipped CORE-1",
      cycleId: "cyc_1",
      periodLabel: "Cycle 1",
      shippedCodes: ["CORE-1"],
      deliveredPoints: 8,
      createdBy: "usr_lead",
      createdAt: "2026-11-28T10:00:00.000Z",
    });

    const cloned = createWorkflowConfigFromPreset("full-delivery", {
      standards: [prdDoc],
      projectUpdates: [updateEntry],
    });
    const decodedWorkflow = decodeWorkflow(cloned);
    expect(decodedWorkflow.standards).toEqual([prdDoc]);
    expect(decodedWorkflow.projectUpdates).toEqual([updateEntry]);
    expect(WORKFLOW_PRESETS["full-delivery"].standards).toBeUndefined();
    expect(WORKFLOW_PRESETS["full-delivery"].projectUpdates).toBeUndefined();

    const allDocs = [prdDoc, uiDoc, engDoc, generalDoc, disabledDoc, blankDoc];
    expect(selectInjectedStandards(allDocs, "prd").map((d) => d.id)).toEqual([
      "std_prd",
      "std_gen",
    ]);
    expect(selectInjectedStandards(allDocs, "prototype").map((d) => d.id)).toEqual([
      "std_prd",
      "std_ui",
      "std_gen",
    ]);
    expect(selectInjectedStandards(allDocs, "issue_dispatch").map((d) => d.id)).toEqual([
      "std_prd",
      "std_eng",
      "std_gen",
    ]);
    for (const slot of ["dev_branch", "pr_audit", "pr_fix", "repo_governance"] as const) {
      expect(selectInjectedStandards(allDocs, slot).map((d) => d.id)).toEqual([
        "std_ui",
        "std_eng",
        "std_gen",
      ]);
    }
    expect(selectInjectedStandards(allDocs, "landing_recap").map((d) => d.id)).toEqual([
      "std_prd",
      "std_ui",
      "std_eng",
      "std_gen",
    ]);
    expect(selectInjectedStandards(undefined, "prd")).toEqual([]);

    const enStarters = createStarterProjectStandards("en");
    expect(enStarters).toHaveLength(3);
    expect(enStarters.map((s) => s.category)).toEqual(["prd", "ui_prototype", "engineering"]);
    expect(enStarters.every((s) => s.injectIntoAi)).toBe(true);
    expect(enStarters[1]?.contentMarkdown).toContain("Light/Dark");
    expect(enStarters[2]?.contentMarkdown).toContain("<= 400");

    const zhStarters = createStarterProjectStandards("zh-CN");
    expect(zhStarters).toHaveLength(3);
    expect(zhStarters.map((s) => s.category)).toEqual(["prd", "ui_prototype", "engineering"]);
    expect(zhStarters.every((s) => s.injectIntoAi)).toBe(true);
    expect(zhStarters[0]?.title).toContain("PRD");
    expect(zhStarters[1]?.contentMarkdown).toContain("明暗主题");
    expect(zhStarters[2]?.contentMarkdown).toContain("400");
  });

  it("synthesizes landing recaps with milestone grouping, health signals, and grounded rule distillation", () => {
    const project: Project = {
      id: "prj_recap",
      workspaceId: "ws_1",
      key: "RCP",
      name: "Linear Hub",
      description: "Delivery control plane",
      status: "active",
      workflowConfig: {
        preset: "full-delivery",
        stages: [...WORKFLOW_PRESETS["full-delivery"].stages],
        gates: [],
        cycles: [
          {
            id: "cyc_1",
            number: 1,
            name: "Cycle 1",
            startDate: "2026-11-01",
            endDate: "2026-11-14",
            status: "completed",
            completedPoints: 16,
          },
          {
            id: "cyc_2",
            number: 2,
            name: "Cycle 2",
            goal: "Ship Rules & Recaps",
            startDate: "2026-11-15",
            endDate: "2026-11-28",
            status: "active",
            capacityPoints: 20,
          },
          {
            id: "cyc_3",
            number: 3,
            name: "Cycle 3",
            goal: "Mobile Parity",
            startDate: "2026-11-29",
            endDate: "2026-12-12",
            status: "upcoming",
          },
        ],
        milestones: [
          {
            id: "mls_now",
            name: "Rules Hub GA",
            horizon: "now",
            status: "active",
            targetDate: "2026-12-01",
          },
          {
            id: "mls_next",
            name: "Mobile Cockpit",
            description: "Bring Triage & Recaps to React Native",
            horizon: "next",
            status: "planned",
            targetDate: "2026-12-20",
          },
        ],
        standards: [
          {
            id: "std_existing",
            category: "engineering",
            title: "Outbox Pattern",
            contentMarkdown: "Already mirrored: Always use transactional outbox.",
            injectIntoAi: true,
          },
        ],
      },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    };

    const cards: CockpitWorkItemCard[] = [
      {
        workItem: {
          id: "wi_done",
          projectId: "prj_recap",
          seqNo: 1,
          code: "RCP-1",
          title: "Design Rules Hub",
          itemType: "feature",
          priority: "p1",
          stage: "done",
          health: "on_track",
          assigneeType: "human",
          assigneeUserId: "usr_1",
          assigneeRunnerId: null,
          specMarkdown:
            "Detailed PRD specification exceeding forty characters for standard management.",
          specUrl: null,
          previewUrls: ["https://preview.example.com/rcp-1"],
          checklistItems: [
            { id: "AC-1", text: "Inject PRD standards", verified: true },
            { id: "AC-2", text: "Inject UI standards", verified: true },
          ],
          attributes: {
            cycleId: "cyc_2",
            milestoneId: "mls_now",
            storyPoints: 5,
            prdStatus: "approved",
            prototypeStatus: "approved",
            prototypeUrl: "https://preview.example.com/rcp-1",
          },
          createdBy: "usr_1",
          createdAt: "2026-11-15T00:00:00.000Z",
          updatedAt: "2026-11-25T00:00:00.000Z",
        },
        latestPulse: null,
        changeRequests: [
          {
            id: "cr_merged",
            forgeKind: "github",
            repoFullName: "acme/u3code",
            number: 81,
            workItemId: "wi_done",
            title: "feat(cockpit): design rules hub",
            url: "https://github.com/acme/u3code/pull/81",
            headBranch: "feat/rcp-1-rules",
            baseBranch: "dev",
            baseBranchRole: "integration",
            headSha: "sha1",
            authorVcsLogin: "alice",
            state: "merged",
            additions: 180,
            deletions: 25,
            isOversized: false,
            automatedReview: { status: "pass", blockingCount: 0, reviewers: [] },
            qualitySignals: { ciStatus: "success", signals: {} },
            humanReviewState: "approved",
            triageBucket: "merged",
            mergedAt: "2026-11-25T10:00:00.000Z",
            updatedAt: "2026-11-25T10:00:00.000Z",
          },
        ],
        gateApprovals: [],
        checklistVerifiedCount: 2,
        checklistTotalCount: 2,
      },
      {
        workItem: {
          id: "wi_blocked",
          projectId: "prj_recap",
          seqNo: 2,
          code: "RCP-2",
          title: "Unscoped giant feature",
          itemType: "feature",
          priority: "p0",
          stage: "dev",
          health: "blocked",
          assigneeType: "human",
          assigneeUserId: "usr_2",
          assigneeRunnerId: null,
          specMarkdown: "",
          specUrl: null,
          previewUrls: [],
          checklistItems: [],
          attributes: {
            cycleId: "cyc_2",
            dueAt: "2026-11-20",
            storyPoints: 8,
          },
          createdBy: "usr_1",
          createdAt: "2026-11-16T00:00:00.000Z",
          updatedAt: "2026-11-26T00:00:00.000Z",
        },
        latestPulse: null,
        changeRequests: [
          {
            id: "cr_blocked",
            forgeKind: "github",
            repoFullName: "acme/u3code",
            number: 82,
            workItemId: "wi_blocked",
            title: "feat: huge refactor",
            url: "https://github.com/acme/u3code/pull/82",
            headBranch: "feat/rcp-2-huge",
            baseBranch: "dev",
            baseBranchRole: "integration",
            headSha: "sha2",
            authorVcsLogin: "bob",
            state: "open",
            additions: 480,
            deletions: 70,
            isOversized: true,
            automatedReview: {
              status: "blocking",
              blockingCount: 1,
              reviewers: [
                {
                  reviewerName: "dotsbot[bot]",
                  state: "changes_requested",
                  riskLevel: "high",
                  bodyExcerpt: "Split PR and add unit tests.",
                  updatedAt: "2026-11-26T00:00:00.000Z",
                },
              ],
            },
            qualitySignals: { ciStatus: "failure", signals: {} },
            humanReviewState: "pending",
            triageBucket: "bot_blocked",
            mergedAt: null,
            updatedAt: "2026-11-26T00:00:00.000Z",
          },
        ],
        gateApprovals: [],
        checklistVerifiedCount: 0,
        checklistTotalCount: 0,
      },
    ];

    const releases: ReleaseCard[] = [
      {
        release: {
          id: "rel_1",
          projectId: "prj_recap",
          versionLabel: "v2.5.0",
          status: "released",
          repoSnapshots: {},
          rollbackPlan: "Revert tag",
          releaseNotesMd: "Shipped Rules Hub",
          createdBy: "usr_1",
          releasedAt: "2026-11-26T12:00:00.000Z",
          createdAt: "2026-11-25T00:00:00.000Z",
          updatedAt: "2026-11-26T12:00:00.000Z",
        },
        workItemIds: ["wi_done"],
        gateApprovals: [],
      },
    ];

    const memory: ProjectMemory = {
      id: "mem_1",
      projectId: "prj_recap",
      version: 1,
      architectureDecisions: [
        {
          id: "adr_mirrored",
          date: "2026-11-10",
          repoFullName: "acme/u3code",
          summary: "Always use transactional outbox",
          rationale: "Already covered in existing standards",
          sourceRef: null,
        },
        {
          id: "adr_new",
          date: "2026-11-24",
          repoFullName: "acme/u3code",
          summary: "Keep wire contracts inside packages/hub-contracts",
          rationale: "Single source of truth for Hub and clients",
          sourceRef: null,
        },
      ],
      moduleMap: [],
      recurringRisks: [
        {
          id: "risk_1",
          title: "Hardcoded dark colors break light theme",
          severity: "high",
          occurrences: 3,
          mitigation: "Enforce semantic CSS variables in every UI review.",
          active: true,
        },
      ],
      directives: [],
      updatedBy: "usr_1",
      updatedAt: "2026-11-27T00:00:00.000Z",
    };

    const enDraft = synthesizeProjectLandingRecap({
      project,
      cards,
      releases,
      memory,
      locale: "en",
      todayIso: "2026-11-28",
    });

    expect(enDraft.title).toContain("Cycle 2");
    expect(enDraft.periodLabel).toContain("2026-11-15 ~ 2026-11-28");
    expect(enDraft.health).toBe("at_risk");
    expect(enDraft.shippedCodes).toEqual(["RCP-1"]);
    expect(enDraft.deliveredPoints).toBe(5);
    expect(enDraft.metrics).toEqual({
      shippedCount: 1,
      inFlightCount: 1,
      blockedCount: 1,
      mergedPrCount: 1,
      verifiedAcCount: 2,
      totalAcCount: 2,
      avgVelocity: 16,
    });
    expect(enDraft.summaryMarkdown).toContain("## What Landed");
    expect(enDraft.summaryMarkdown).toContain("### Milestone: Rules Hub GA");
    expect(enDraft.summaryMarkdown).toContain("**RCP-1** Design Rules Hub");
    expect(enDraft.summaryMarkdown).toContain("[#81](https://github.com/acme/u3code/pull/81)");
    expect(enDraft.summaryMarkdown).toContain("[Prototype](https://preview.example.com/rcp-1)");
    expect(enDraft.summaryMarkdown).toContain("`v2.5.0`");
    expect(enDraft.summaryMarkdown).toContain("## Delivery Metrics");
    expect(enDraft.summaryMarkdown).toContain("## Active & Blockers");
    expect(enDraft.summaryMarkdown).toContain("acme/u3code#82");
    expect(enDraft.summaryMarkdown).toContain("## Next Focus");
    expect(enDraft.summaryMarkdown).toContain("Mobile Cockpit");
    expect(enDraft.summaryMarkdown).toContain("Cycle 3");

    expect(enDraft.distilledLessons).toHaveLength(4);
    expect(enDraft.distilledLessons.map((l) => l.category)).toEqual([
      "engineering",
      "prd",
      "ui_prototype",
      "engineering",
    ]);
    expect(enDraft.distilledLessons[3]?.title).toContain("Hardcoded dark colors");

    // Off-track when >= 2 blocked items or >= 2 bot-blocked PRs
    const offTrackDraft = synthesizeProjectLandingRecap({
      project,
      cards: [
        ...cards,
        {
          ...cards[1]!,
          workItem: {
            ...cards[1]!.workItem,
            id: "wi_blocked_2",
            code: "RCP-3",
          },
          changeRequests: [],
        },
      ],
      locale: "zh",
      todayIso: "2026-11-28",
    });
    expect(offTrackDraft.health).toBe("off_track");
    expect(offTrackDraft.summaryMarkdown).toContain("## 已落地交付（What Landed）");
    expect(offTrackDraft.summaryMarkdown).toContain("## 下一步重点（Next Focus）");

    // Clean project with full starter standards still produces on_track health and >= 1 suggestion
    const cleanProject: Project = {
      ...project,
      workflowConfig: {
        ...project.workflowConfig,
        standards: [...createStarterProjectStandards("en")],
      },
    };
    const cleanDraft = synthesizeProjectLandingRecap({
      project: cleanProject,
      cards: [cards[0]!],
      locale: "en",
      todayIso: "2026-11-28",
    });
    expect(cleanDraft.health).toBe("on_track");
    expect(cleanDraft.distilledLessons.length).toBeGreaterThanOrEqual(1);
  });

  it("computes deterministic cockpit insights defaults for empty or null projects", () => {
    const empty = computeCockpitInsights({
      project: null,
      cards: [],
      todayIso: "2026-11-29",
    });

    expect(empty.totalItems).toBe(0);
    expect(empty.activeItems).toBe(0);
    expect(empty.doneItems).toBe(0);
    expect(empty.blockedItems).toBe(0);
    expect(empty.totalPoints).toBe(0);
    expect(empty.deliveredPoints).toBe(0);
    expect(empty.completionRatePct).toBe(0);
    expect(empty.verifiedAcCount).toBe(0);
    expect(empty.totalAcCount).toBe(0);
    expect(empty.acPassRatePct).toBe(100);
    expect(empty.averageVelocityPoints).toBe(0);
    expect(empty.averageVelocityItems).toBe(0);
    expect(empty.featureRatioPct).toBe(0);
    expect(empty.healthScore).toBe(100);
    expect(empty.healthGrade).toBe("excellent");
    expect(empty.pillars).toEqual([
      { key: "schedule", score: 100, weight: 0.25 },
      { key: "acceptance", score: 100, weight: 0.25 },
      { key: "pr_quality", score: 100, weight: 0.25 },
      { key: "flow", score: 100, weight: 0.25 },
    ]);
    expect(empty.stageDistribution).toHaveLength(7);
    expect(empty.stageDistribution.map((stage) => stage.phase)).toEqual([
      "intake",
      "prd",
      "prototype",
      "dev",
      "review",
      "release",
      "done",
    ]);
    expect(empty.stageDistribution.every((stage) => stage.items === 0 && !stage.isBottleneck)).toBe(
      true,
    );
    expect(empty.velocitySeries).toEqual([]);
    expect(empty.workloadSeries).toEqual([]);
    expect(empty.prQuality).toEqual({
      total: 0,
      open: 0,
      merged: 0,
      cleanReady: 0,
      awaitingHuman: 0,
      oversized: 0,
      blocked: 0,
      passRatePct: 100,
      totalAdditions: 0,
      totalDeletions: 0,
    });
    expect(empty.workMix.map((entry) => entry.itemType)).toEqual([
      "feature",
      "bug",
      "refactor",
      "security",
      "chore",
    ]);
    expect(empty.horizonAllocation.map((entry) => entry.horizon)).toEqual([
      "now",
      "next",
      "later",
      "unassigned",
    ]);
    expect(empty.scheduleRisk).toEqual({ onTrack: 0, atRisk: 0, overdue: 0, done: 0 });
    expect(empty.activeReleaseCount).toBe(0);
    expect(empty.shippedReleaseCount).toBe(0);
  });

  it("computes populated cockpit insights across stages, cycles, workload, PR quality, filters, and health grades", () => {
    const makePr = (
      id: string,
      overrides: Partial<ChangeRequestAudit> = {},
    ): ChangeRequestAudit => ({
      id,
      forgeKind: "github",
      repoFullName: "acme/u3code",
      number: 100,
      workItemId: null,
      title: `PR ${id}`,
      url: `https://github.com/acme/u3code/pull/${id}`,
      headBranch: `feat/${id}`,
      baseBranch: "dev",
      baseBranchRole: "integration",
      headSha: `sha_${id}`,
      authorVcsLogin: "alice",
      state: "open",
      additions: 120,
      deletions: 30,
      isOversized: false,
      automatedReview: { status: "pass", blockingCount: 0, reviewers: [] },
      qualitySignals: { ciStatus: "success", signals: {} },
      humanReviewState: "pending",
      triageBucket: "ready_for_human_review",
      mergedAt: null,
      updatedAt: "2026-11-28T00:00:00.000Z",
      ...overrides,
    });

    const makeCard = (
      id: string,
      overrides: Partial<CockpitWorkItemCard["workItem"]> = {},
      cardOverrides: Partial<Omit<CockpitWorkItemCard, "workItem">> = {},
    ): CockpitWorkItemCard => ({
      workItem: {
        id,
        projectId: "prj_ins",
        seqNo: 1,
        code: `INS-${id}`,
        title: `Work item ${id}`,
        itemType: "feature",
        priority: "p1",
        stage: "dev",
        health: "on_track",
        assigneeType: "unassigned",
        assigneeUserId: null,
        assigneeRunnerId: null,
        specMarkdown: "",
        specUrl: null,
        previewUrls: [],
        checklistItems: [],
        attributes: {},
        createdBy: "usr_1",
        createdAt: "2026-11-15T00:00:00.000Z",
        updatedAt: "2026-11-27T00:00:00.000Z",
        ...overrides,
      },
      latestPulse: null,
      changeRequests: [],
      gateApprovals: [],
      checklistVerifiedCount: 0,
      checklistTotalCount: 0,
      ...cardOverrides,
    });

    const project: Project = {
      id: "prj_ins",
      workspaceId: "ws_1",
      key: "INS",
      name: "Insights Engine",
      description: "Analytics cockpit",
      status: "active",
      workflowConfig: {
        preset: "full-delivery",
        stages: [...WORKFLOW_PRESETS["full-delivery"].stages],
        gates: [],
        cycles: [
          {
            id: "cyc_7",
            number: 7,
            name: "Cycle 7",
            startDate: "2026-12-01",
            endDate: "2026-12-14",
            status: "upcoming",
            capacityPoints: 25,
          },
          {
            id: "cyc_1",
            number: 1,
            name: "Cycle 1",
            startDate: "2026-09-01",
            endDate: "2026-09-14",
            status: "completed",
            completedPoints: 10,
          },
          {
            id: "cyc_2",
            number: 2,
            name: "Cycle 2",
            startDate: "2026-09-15",
            endDate: "2026-09-28",
            status: "completed",
            completedPoints: 12,
          },
          {
            id: "cyc_3",
            number: 3,
            name: "Cycle 3",
            startDate: "2026-10-01",
            endDate: "2026-10-14",
            status: "completed",
            completedPoints: 16,
          },
          {
            id: "cyc_4",
            number: 4,
            name: "Cycle 4",
            startDate: "2026-10-15",
            endDate: "2026-10-28",
            status: "completed",
            completedPoints: 20,
          },
          {
            id: "cyc_5",
            number: 5,
            name: "Cycle 5",
            startDate: "2026-11-01",
            endDate: "2026-11-14",
            status: "completed",
            completedPoints: 18,
          },
          {
            id: "cyc_6",
            number: 6,
            name: "Cycle 6",
            startDate: "2026-11-15",
            endDate: "2026-11-29",
            status: "active",
            capacityPoints: 24,
          },
        ],
        milestones: [
          {
            id: "mls_now",
            name: "GA Launch",
            horizon: "now",
            status: "active",
            targetDate: "2026-12-01",
          },
          {
            id: "mls_next",
            name: "Scale",
            horizon: "next",
            status: "planned",
            targetDate: "2027-01-15",
          },
        ],
      },
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    };

    const prMerged = makePr("cr_merged", {
      workItemId: "wi_1",
      state: "merged",
      triageBucket: "merged",
      mergedAt: "2026-11-22T12:00:00.000Z",
      additions: 150,
      deletions: 50,
    });
    const prAwaiting = makePr("cr_awaiting", {
      workItemId: "wi_2",
      state: "open",
      triageBucket: "ready_for_human_review",
      additions: 100,
      deletions: 40,
    });
    const prOversized = makePr("cr_oversized", {
      workItemId: "wi_3",
      state: "open",
      triageBucket: "ready_for_human_review",
      isOversized: false,
      additions: 360,
      deletions: 80,
    });
    const prBlocked = makePr("cr_blocked", {
      workItemId: "wi_4",
      state: "open",
      triageBucket: "bot_blocked",
      automatedReview: { status: "blocking", blockingCount: 2, reviewers: [] },
      additions: 90,
      deletions: 10,
    });
    const prOrphanClean = makePr("cr_orphan", {
      workItemId: null,
      state: "merged",
      triageBucket: "auto_merged_integration",
      mergedAt: "2026-11-26T00:00:00.000Z",
      additions: 40,
      deletions: 20,
    });

    const cards: CockpitWorkItemCard[] = [
      // Done feature in cyc_5 (tests Cycle 5 completedPoints override: 18 vs 8 card points -> 18)
      makeCard(
        "wi_1",
        {
          itemType: "feature",
          stage: "done",
          assigneeType: "human",
          assigneeUserId: "usr_alice",
          attributes: {
            cycleId: "cyc_5",
            milestoneId: "mls_now",
            storyPoints: 8,
            dueAt: "2026-11-20",
          },
        },
        {
          changeRequests: [prMerged],
          checklistVerifiedCount: 3,
          checklistTotalCount: 3,
        },
      ),
      // Active feature in cyc_6 -> phase review (open PR), on_track, human usr_alice
      makeCard(
        "wi_2",
        {
          itemType: "feature",
          stage: "dev",
          health: "on_track",
          assigneeType: "human",
          assigneeUserId: "usr_alice",
          attributes: {
            cycleId: "cyc_6",
            milestoneId: "mls_now",
            roadmapHorizon: "now",
            storyPoints: 5,
            dueAt: "2026-12-05",
          },
        },
        {
          changeRequests: [prAwaiting],
          checklistVerifiedCount: 2,
          checklistTotalCount: 4,
        },
      ),
      // Active bug in cyc_6 -> phase review (open PR), overdue, runner:codex
      makeCard(
        "wi_3",
        {
          itemType: "bug",
          stage: "review",
          health: "at_risk",
          assigneeType: "runner",
          assigneeRunnerId: "codex-1",
          attributes: {
            cycleId: "cyc_6",
            milestoneId: "mls_now",
            storyPoints: 3,
            dueAt: "2026-11-20",
          },
        },
        {
          changeRequests: [prOversized],
          checklistVerifiedCount: 1,
          checklistTotalCount: 2,
        },
      ),
      // Active security in cyc_6 -> phase dev, blocked (not overdue), runner:codex
      makeCard(
        "wi_4",
        {
          itemType: "security",
          stage: "dev",
          health: "blocked",
          assigneeType: "runner",
          assigneeRunnerId: "codex-1",
          attributes: {
            cycleId: "cyc_6",
            milestoneId: "mls_next",
            roadmapHorizon: "later",
            storyPoints: 5,
            dueAt: "2026-12-10",
          },
        },
        {
          // Intentionally keep prBlocked in reviewItems only to verify workItemId scoping too
          changeRequests: [],
          checklistVerifiedCount: 0,
          checklistTotalCount: 1,
        },
      ),
      // Done refactor in cyc_6, unassigned, no horizon/milestone
      makeCard(
        "wi_5",
        {
          itemType: "refactor",
          stage: "released",
          assigneeType: "unassigned",
          attributes: {
            cycleId: "cyc_6",
            storyPoints: 2,
          },
        },
        {
          checklistVerifiedCount: 2,
          checklistTotalCount: 2,
        },
      ),
      // Active chore in intake, unassigned, mls_next (inherits "next" horizon)
      makeCard("wi_6", {
        itemType: "chore",
        stage: "scoping",
        health: "on_track",
        assigneeType: "unassigned",
        attributes: {
          milestoneId: "mls_next",
          storyPoints: 1,
          dueAt: "2026-12-15",
        },
      }),
    ];

    const releases: ReleaseCard[] = [
      {
        release: {
          id: "rel_1",
          projectId: "prj_ins",
          versionLabel: "v1.0.0",
          status: "released",
          repoSnapshots: {},
          rollbackPlan: "",
          releaseNotesMd: "",
          createdBy: "usr_alice",
          releasedAt: "2026-11-15T00:00:00.000Z",
          createdAt: "2026-11-10T00:00:00.000Z",
          updatedAt: "2026-11-15T00:00:00.000Z",
        },
        workItemIds: ["wi_1"],
        gateApprovals: [],
      },
      {
        release: {
          id: "rel_2",
          projectId: "prj_ins",
          versionLabel: "v1.1.0",
          status: "staging",
          repoSnapshots: {},
          rollbackPlan: "",
          releaseNotesMd: "",
          createdBy: "usr_alice",
          releasedAt: null,
          createdAt: "2026-11-25T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
        workItemIds: ["wi_2"],
        gateApprovals: [],
      },
      {
        release: {
          id: "rel_3",
          projectId: "prj_ins",
          versionLabel: "v1.0.1",
          status: "rolled_back",
          repoSnapshots: {},
          rollbackPlan: "",
          releaseNotesMd: "",
          createdBy: "usr_alice",
          releasedAt: null,
          createdAt: "2026-11-18T00:00:00.000Z",
          updatedAt: "2026-11-19T00:00:00.000Z",
        },
        workItemIds: [],
        gateApprovals: [],
      },
    ];

    // Pass duplicate prMerged + prBlocked + prOrphanClean in reviewItems
    const full = computeCockpitInsights({
      project,
      cards,
      reviewItems: [prMerged, prBlocked, prOrphanClean],
      releases,
      todayIso: "2026-11-29",
    });

    expect(full.totalItems).toBe(6);
    expect(full.doneItems).toBe(2);
    expect(full.activeItems).toBe(4);
    expect(full.blockedItems).toBe(1);
    expect(full.totalPoints).toBe(24);
    expect(full.deliveredPoints).toBe(10);
    expect(full.completionRatePct).toBe(33);
    expect(full.verifiedAcCount).toBe(8);
    expect(full.totalAcCount).toBe(12);
    expect(full.acPassRatePct).toBe(67);
    expect(full.featureRatioPct).toBe(33);
    expect(full.activeReleaseCount).toBe(1);
    expect(full.shippedReleaseCount).toBe(1);

    // Bottleneck: review has 2 items (wi_2, wi_3 = 8 pts), dev has 1 (wi_4), intake has 1 (wi_6), done has 2 (never bottleneck)
    expect(full.stageDistribution.find((s) => s.phase === "review")).toEqual({
      phase: "review",
      items: 2,
      points: 8,
      sharePct: 33,
      isBottleneck: true,
    });
    expect(full.stageDistribution.find((s) => s.phase === "done")?.isBottleneck).toBe(false);
    expect(full.stageDistribution.filter((s) => s.isBottleneck)).toHaveLength(1);

    // Velocity series: capped to 6 most recent cycles (Cycle 2..7 sorted ascending)
    expect(full.velocitySeries.map((c) => c.number)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(full.velocitySeries.find((c) => c.cycleId === "cyc_5")).toEqual({
      cycleId: "cyc_5",
      number: 5,
      name: "Cycle 5",
      status: "completed",
      committedItems: 1,
      deliveredItems: 1,
      committedPoints: 8,
      deliveredPoints: 18,
      capacityPoints: null,
    });
    expect(full.velocitySeries.find((c) => c.cycleId === "cyc_6")).toEqual({
      cycleId: "cyc_6",
      number: 6,
      name: "Cycle 6",
      status: "active",
      committedItems: 4,
      deliveredItems: 1,
      committedPoints: 15,
      deliveredPoints: 2,
      capacityPoints: 24,
    });
    // Completed cycles in window: 2 (12), 3 (16), 4 (20), 5 (18) -> avg = 16.5 pts, items = 1/4 = 0.3
    expect(full.averageVelocityPoints).toBe(16.5);
    expect(full.averageVelocityItems).toBe(0.3);

    // Workload series: sorted by totalItems desc, totalPoints desc
    expect(full.workloadSeries).toEqual([
      {
        key: "usr_alice",
        kind: "human",
        doneItems: 1,
        activeItems: 1,
        blockedItems: 0,
        totalItems: 2,
        donePoints: 8,
        activePoints: 5,
        blockedPoints: 0,
        totalPoints: 13,
      },
      {
        key: "runner:codex-1",
        kind: "runner",
        doneItems: 0,
        activeItems: 1,
        blockedItems: 1,
        totalItems: 2,
        donePoints: 0,
        activePoints: 3,
        blockedPoints: 5,
        totalPoints: 8,
      },
      {
        key: "unassigned",
        kind: "unassigned",
        doneItems: 1,
        activeItems: 1,
        blockedItems: 0,
        totalItems: 2,
        donePoints: 2,
        activePoints: 1,
        blockedPoints: 0,
        totalPoints: 3,
      },
    ]);

    // PR Quality: 5 unique PRs (prMerged deduplicated, prOrphanClean included when unfiltered)
    expect(full.prQuality).toEqual({
      total: 5,
      open: 3,
      merged: 2,
      cleanReady: 2,
      awaitingHuman: 1,
      oversized: 1,
      blocked: 1,
      passRatePct: 60,
      totalAdditions: 740,
      totalDeletions: 200,
    });

    // Work mix & horizon allocation
    expect(full.workMix.find((m) => m.itemType === "feature")).toEqual({
      itemType: "feature",
      items: 2,
      points: 13,
      sharePct: 33,
    });
    expect(full.horizonAllocation).toEqual([
      { horizon: "now", items: 3, points: 16, sharePct: 50 },
      { horizon: "next", items: 1, points: 1, sharePct: 17 },
      { horizon: "later", items: 1, points: 5, sharePct: 17 },
      { horizon: "unassigned", items: 1, points: 2, sharePct: 17 },
    ]);

    // Schedule risk: 2 done (wi_1, wi_5), 1 overdue (wi_3), 1 atRisk/blocked (wi_4), 2 onTrack (wi_2, wi_6)
    expect(full.scheduleRisk).toEqual({
      onTrack: 2,
      atRisk: 1,
      overdue: 1,
      done: 2,
    });

    // Pillars & health score: schedule=75, acceptance=67, pr_quality=60, flow=75 => avg 69.25 => 69 ("watch")
    expect(full.pillars).toEqual([
      { key: "schedule", score: 75, weight: 0.25 },
      { key: "acceptance", score: 67, weight: 0.25 },
      { key: "pr_quality", score: 60, weight: 0.25 },
      { key: "flow", score: 75, weight: 0.25 },
    ]);
    expect(full.healthScore).toBe(69);
    expect(full.healthGrade).toBe("watch");

    // Cycle filter: cyc_6 (wi_2, wi_3, wi_4, wi_5) excludes prMerged & prOrphanClean, keeps prBlocked via workItemId
    const cycleFiltered = computeCockpitInsights({
      project,
      cards,
      reviewItems: [prMerged, prBlocked, prOrphanClean],
      filterCycleId: "cyc_6",
      todayIso: "2026-11-29",
    });
    expect(cycleFiltered.totalItems).toBe(4);
    expect(cycleFiltered.doneItems).toBe(1);
    expect(cycleFiltered.prQuality.total).toBe(3);
    expect(cycleFiltered.prQuality.awaitingHuman).toBe(1);
    expect(cycleFiltered.prQuality.oversized).toBe(1);
    expect(cycleFiltered.prQuality.blocked).toBe(1);
    expect(cycleFiltered.prQuality.cleanReady).toBe(0);
    expect(cycleFiltered.prQuality.passRatePct).toBe(33);

    // Combined cycle + milestone filter: cyc_6 & mls_now (wi_2, wi_3)
    const combinedFiltered = computeCockpitInsights({
      project,
      cards,
      reviewItems: [prMerged, prBlocked, prOrphanClean],
      filterCycleId: "cyc_6",
      filterMilestoneId: "mls_now",
      todayIso: "2026-11-29",
    });
    expect(combinedFiltered.totalItems).toBe(2);
    expect(combinedFiltered.prQuality.total).toBe(2);
    expect(
      combinedFiltered.velocitySeries.find((c) => c.cycleId === "cyc_5")?.deliveredPoints,
    ).toBe(8);

    // Critical grade check: 1 overdue blocked active card, 0/2 ACs, 1 blocked PR -> 0 score
    const critical = computeCockpitInsights({
      project,
      cards: [
        makeCard(
          "wi_crit",
          {
            stage: "dev",
            health: "blocked",
            attributes: { dueAt: "2026-11-01" },
          },
          {
            changeRequests: [prBlocked],
            checklistVerifiedCount: 0,
            checklistTotalCount: 2,
          },
        ),
      ],
      todayIso: "2026-11-29",
    });
    expect(critical.healthScore).toBe(0);
    expect(critical.healthGrade).toBe("critical");

    const healthy = computeCockpitInsights({
      project,
      cards: [
        makeCard(
          "wi_ok",
          {
            stage: "dev",
            health: "on_track",
            attributes: { dueAt: "2026-12-10" },
          },
          {
            changeRequests: [prAwaiting],
            checklistVerifiedCount: 1,
            checklistTotalCount: 4,
          },
        ),
      ],
      todayIso: "2026-11-29",
    });
    expect(healthy.healthScore).toBe(81);
    expect(healthy.healthGrade).toBe("healthy");
  });

  it("supports backend/quick delivery tracks, skipping prototype stage, and close/reopen lifecycle helpers", () => {
    const decodeTrack = Schema.decodeUnknownSync(DeliveryTrack);
    expect(decodeTrack("backend_service")).toBe("backend_service");
    expect(defaultDeliveryTrackForItemType("feature")).toBe("product_ui");
    expect(defaultDeliveryTrackForItemType("refactor")).toBe("backend_service");
    expect(defaultDeliveryTrackForItemType("bug")).toBe("quick_task");

    const backendDefaults = readWorkItemLifecycle({
      itemType: "refactor",
      priority: "p2",
      code: "API-1",
      title: "Migrate SQL connection pool",
      specMarkdown: "",
      previewUrls: [],
      attributes: {},
    });
    expect(backendDefaults.deliveryTrack).toBe("backend_service");
    expect(backendDefaults.prototypeStatus).toBe("not_applicable");
    expect(isPrototypeSkipped(backendDefaults)).toBe(true);

    // Explicit backend override on a feature work item
    const backendFeature = readWorkItemLifecycle({
      itemType: "feature",
      priority: "p1",
      code: "API-2",
      title: "Add gRPC streaming endpoint",
      specMarkdown: "## Technical Design\nDetailed streaming contract and retry behavior.",
      previewUrls: [],
      attributes: buildLifecycleAttributesPatch({
        deliveryTrack: "backend_service",
        prototypeStatus: "not_applicable",
        closedReason: "Superseded by v2",
        closedAt: "2026-11-29T08:00:00.000Z",
        reopenStage: "dev",
      }),
    });
    expect(backendFeature.deliveryTrack).toBe("backend_service");
    expect(backendFeature.prototypeStatus).toBe("not_applicable");
    expect(backendFeature.closedReason).toBe("Superseded by v2");
    expect(backendFeature.reopenStage).toBe("dev");

    // deriveWorkItemPipelinePhase does not classify not_applicable prototype as prototype phase
    const phase = deriveWorkItemPipelinePhase({
      workItem: {
        id: "wi_api2",
        projectId: "p_1",
        seqNo: 2,
        code: "API-2",
        title: "Add gRPC streaming endpoint",
        itemType: "feature",
        priority: "p1",
        stage: "prd",
        health: "on_track",
        assigneeType: "unassigned",
        assigneeUserId: null,
        assigneeRunnerId: null,
        specMarkdown: "## Technical Design\nDetailed streaming contract and retry behavior.",
        specUrl: null,
        previewUrls: [],
        checklistItems: [],
        attributes: { deliveryTrack: "backend_service", prototypeStatus: "not_applicable" },
        createdBy: "u_1",
        createdAt: "2026-11-29T00:00:00.000Z",
        updatedAt: "2026-11-29T00:00:00.000Z",
      },
      changeRequests: [],
    });
    expect(phase).toBe("prd");

    // resolveNextWorkflowStage skips prototype for backend items and never advances into cancelled
    const fullStages = WORKFLOW_PRESETS["full-delivery"].stages;
    expect(
      resolveNextWorkflowStage({
        currentStageId: "prd",
        stages: fullStages,
        skipPrototype: true,
      })?.id,
    ).toBe("dev");
    expect(
      resolveNextWorkflowStage({
        currentStageId: "prd",
        stages: fullStages,
        skipPrototype: false,
      })?.id,
    ).toBe("proto");
    expect(
      resolveNextWorkflowStage({
        currentStageId: "done",
        stages: fullStages,
        skipPrototype: true,
      }),
    ).toBeNull();

    // Close/cancel/reopen helpers
    expect(isWorkItemCancelledStage("cancelled", fullStages)).toBe(true);
    expect(isWorkItemCancelledStage("done", fullStages)).toBe(false);
    expect(isWorkItemClosedStage("done", fullStages)).toBe(true);
    expect(isWorkItemClosedStage("cancelled", fullStages)).toBe(true);
    expect(isWorkItemClosedStage("dev", fullStages)).toBe(false);
    expect(resolveReopenStageId({ reopenStage: "dev", stages: fullStages })).toBe("dev");
    expect(resolveReopenStageId({ reopenStage: "cancelled", stages: fullStages })).toBe("scoping");
    expect(resolveReopenStageId({ reopenStage: null, stages: fullStages })).toBe("scoping");
  });
});
