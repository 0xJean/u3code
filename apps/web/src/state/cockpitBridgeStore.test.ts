import type { CockpitOverview, TeamHubStatusResult } from "@t3tools/contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import type { ChangeRequestAudit, CockpitWorkItemCard, WorkItem } from "@u3code/hub-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  COCKPIT_SECTIONS,
  COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY,
  buildCockpitSearch,
  extractWorkItemCodeFromText,
  parseCockpitSection,
  resolveLinkedWorkItemId,
  useCockpitBridgeStore,
  validateCockpitRouteSearch,
} from "./cockpitBridgeStore";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi_1",
    projectId: "prj_1",
    seqNo: 1,
    code: "JEAN1-1",
    title: "Fuse team cockpit with coding workspace",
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
    createdAt: "2026-11-29T00:00:00.000Z",
    updatedAt: "2026-11-29T00:00:00.000Z",
    ...overrides,
  };
}

function makeCard(overrides: Partial<WorkItem> = {}): CockpitWorkItemCard {
  return {
    workItem: makeWorkItem(overrides),
    latestPulse: null,
    changeRequests: [],
    gateApprovals: [],
    checklistVerifiedCount: 0,
    checklistTotalCount: 0,
  };
}

function makeOverview(cards: ReadonlyArray<CockpitWorkItemCard>): CockpitOverview {
  return {
    workspaceId: "ws_1",
    project: null,
    projects: [],
    repos: [],
    metrics: {
      activeWorkItems: cards.length,
      blockedWorkItems: 0,
      atRiskWorkItems: 0,
      botBlockedChangeRequests: 0,
      readyForHumanReviewCount: 0,
      orphanChangeRequests: 0,
      oversizedChangeRequests: 0,
    },
    cards,
    orphanChangeRequests: [],
    generatedAt: "2026-11-29T00:00:00.000Z",
  };
}

function makeStatus(connected = true): TeamHubStatusResult {
  return {
    connected,
    hubUrl: connected ? "http://127.0.0.1:4100" : null,
    me: connected
      ? {
          user: {
            id: "usr_1",
            displayName: "Jean",
            email: "jean@example.com",
            avatarUrl: null,
            primaryVcsLogin: "jean",
            notificationHandles: {},
            isActive: true,
            createdAt: "2026-11-29T00:00:00.000Z",
            updatedAt: "2026-11-29T00:00:00.000Z",
          },
          workspaces: [
            {
              id: "ws_1",
              slug: "core",
              name: "Core",
              roles: ["owner"],
            },
          ],
        }
      : null,
  };
}

function makeReviewItem(id = "cr_1"): ChangeRequestAudit {
  return {
    id,
    forgeKind: "github",
    repoFullName: "acme/u3code",
    number: 42,
    workItemId: "wi_1",
    title: "feat: bridge cockpit store",
    url: "https://github.com/acme/u3code/pull/42",
    headBranch: "feat/cockpit-bridge",
    baseBranch: "main",
    baseBranchRole: "integration",
    headSha: "abc1234",
    authorVcsLogin: "jean",
    state: "open",
    additions: 120,
    deletions: 12,
    isOversized: false,
    automatedReview: {
      status: "pass",
      blockingCount: 0,
      reviewers: [],
    },
    qualitySignals: {
      ciStatus: "success",
      signals: {},
    },
    humanReviewState: "pending",
    triageBucket: "ready_for_human_review",
    mergedAt: null,
    updatedAt: "2026-11-29T00:00:00.000Z",
  };
}

function resetStoreState() {
  useCockpitBridgeStore.getState().resetConnection();
  useCockpitBridgeStore.setState({ threadWorkItemLinks: {} });
}

describe("parseCockpitSection", () => {
  it("accepts every valid cockpit section and trims whitespace", () => {
    expect(COCKPIT_SECTIONS.indexOf("insights")).toBe(COCKPIT_SECTIONS.indexOf("overview") + 1);
    expect(parseCockpitSection("insights")).toBe("insights");
    expect(parseCockpitSection("  insights  ")).toBe("insights");
    for (const section of COCKPIT_SECTIONS) {
      expect(parseCockpitSection(section)).toBe(section);
      expect(parseCockpitSection(`  ${section}  `)).toBe(section);
    }
  });

  it("rejects unknown or non-string values", () => {
    expect(parseCockpitSection("unknown")).toBeUndefined();
    expect(parseCockpitSection("KANBAN")).toBeUndefined();
    expect(parseCockpitSection("")).toBeUndefined();
    expect(parseCockpitSection("   ")).toBeUndefined();
    expect(parseCockpitSection(null)).toBeUndefined();
    expect(parseCockpitSection(undefined)).toBeUndefined();
    expect(parseCockpitSection(42)).toBeUndefined();
    expect(parseCockpitSection({ section: "kanban" })).toBeUndefined();
  });
});

describe("validateCockpitRouteSearch and buildCockpitSearch", () => {
  it("validates valid search params and normalizes whitespace", () => {
    expect(
      validateCockpitRouteSearch({
        section: " kanban ",
        workItemId: " wi_42 ",
        projectId: " prj_7 ",
      }),
    ).toEqual({
      section: "kanban",
      workItemId: "wi_42",
      projectId: "prj_7",
    });
  });

  it("scrubs malformed section/workItemId and omits blank projectId", () => {
    const raw = {
      section: "not-a-section",
      workItemId: 123,
      projectId: "   ",
    };
    const validated = validateCockpitRouteSearch(raw);
    expect(validated).toEqual({
      section: undefined,
      workItemId: undefined,
    });
    expect("projectId" in validated).toBe(false);
    expect({ ...raw, ...validated }).toMatchObject({
      section: undefined,
      workItemId: undefined,
    });
  });

  it("omits empty and invalid fields in buildCockpitSearch while preserving valid ones", () => {
    expect(
      buildCockpitSearch({
        section: "triage_inbox",
        workItemId: "  ",
        projectId: undefined,
      }),
    ).toEqual({ section: "triage_inbox" });

    expect(
      buildCockpitSearch({
        section: "overview",
        workItemId: "wi_1",
        projectId: "prj_1",
      }),
    ).toEqual({
      section: "overview",
      workItemId: "wi_1",
      projectId: "prj_1",
    });

    expect(
      validateCockpitRouteSearch({
        section: " insights ",
        projectId: "prj_1",
      }),
    ).toEqual({
      section: "insights",
      workItemId: undefined,
      projectId: "prj_1",
    });

    expect(
      buildCockpitSearch({
        section: "insights",
        workItemId: "  ",
      }),
    ).toEqual({ section: "insights" });

    expect(buildCockpitSearch({})).toEqual({});
  });

  it("scrubs malformed params and preserves valid deep-links through TanStack Router", async () => {
    const root = createRootRoute();
    const cockpit = createRoute({
      getParentRoute: () => root,
      path: "/cockpit",
      validateSearch: (search) => validateCockpitRouteSearch(search),
    });
    const router = createRouter({
      routeTree: root.addChildren([cockpit]),
      history: createMemoryHistory({
        initialEntries: ["/cockpit?section=bogus&workItemId=123&projectId=prj_9"],
      }),
    });
    await router.load();
    expect(router.matchRoutes(router.state.location).at(-1)?.search).toEqual({
      section: undefined,
      workItemId: undefined,
      projectId: "prj_9",
    });

    await router.navigate({
      to: "/cockpit",
      search: buildCockpitSearch({ section: "docs_rules", workItemId: "wi_5" }),
    });
    expect(router.state.location.search).toEqual({
      section: "docs_rules",
      workItemId: "wi_5",
    });
    expect(router.state.matches.at(-1)?.search).toEqual({
      section: "docs_rules",
      workItemId: "wi_5",
    });
  });
});

describe("extractWorkItemCodeFromText", () => {
  it("extracts and uppercases standard work item keys", () => {
    expect(extractWorkItemCodeFromText("JEAN1-1")).toBe("JEAN1-1");
    expect(extractWorkItemCodeFromText("feat(core-42): wire cockpit bridge")).toBe("CORE-42");
    expect(extractWorkItemCodeFromText("[ab-99] fix sidebar layout")).toBe("AB-99");
    expect(extractWorkItemCodeFromText("Handle JEAN1-1 before CORE-2")).toBe("JEAN1-1");
  });

  it("returns null when no valid work item key is present", () => {
    expect(extractWorkItemCodeFromText("")).toBeNull();
    expect(extractWorkItemCodeFromText("Plain thread title without key")).toBeNull();
    expect(extractWorkItemCodeFromText("A-1 single letter prefix")).toBeNull();
    expect(extractWorkItemCodeFromText("123-456 numeric prefix")).toBeNull();
    expect(extractWorkItemCodeFromText("ABCDEFGHIJK-12 prefix too long")).toBeNull();
  });
});

describe("resolveLinkedWorkItemId", () => {
  const overview = makeOverview([
    makeCard({ id: "wi_1", code: "JEAN1-1" }),
    makeCard({ id: "wi_2", code: "CORE-42" }),
  ]);

  it("returns explicit link when overview has not loaded yet", () => {
    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-1",
        threadTitle: "Untitled thread",
        threadWorkItemLinks: { "thread-1": "wi_1" },
        overview: null,
      }),
    ).toBe("wi_1");
  });

  it("prefers a verified explicit link over a code mentioned in the thread title", () => {
    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-1",
        threadTitle: "Working on CORE-42",
        threadWorkItemLinks: { "thread-1": "wi_1" },
        overview,
      }),
    ).toBe("wi_1");
  });

  it("falls back to threadTitle code matching when explicit link is absent or stale", () => {
    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-2",
        threadTitle: "fix(core-42): handle retry edge case",
        threadWorkItemLinks: {},
        overview,
      }),
    ).toBe("wi_2");

    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-3",
        threadTitle: "Discuss jean1-1 rollout",
        threadWorkItemLinks: { "thread-3": "wi_deleted" },
        overview,
      }),
    ).toBe("wi_1");

    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-4",
        threadTitle: "General refactoring",
        threadWorkItemLinks: { "thread-4": "wi_deleted" },
        overview,
      }),
    ).toBeNull();
  });

  it("returns null when unlinked and overview is null or code is unknown", () => {
    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-5",
        threadTitle: "JEAN1-1",
        threadWorkItemLinks: {},
        overview: null,
      }),
    ).toBeNull();

    expect(
      resolveLinkedWorkItemId({
        threadId: "thread-5",
        threadTitle: "OTHER-999",
        threadWorkItemLinks: {},
        overview,
      }),
    ).toBeNull();
  });
});

describe("useCockpitBridgeStore", () => {
  let localStorageStub: Storage;

  beforeEach(() => {
    localStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", { localStorage: localStorageStub });
    vi.stubGlobal("localStorage", localStorageStub);
    resetStoreState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("links and unlinks threads while persisting to localStorage", () => {
    const store = useCockpitBridgeStore.getState();
    store.linkThreadToWorkItem("thread-1", "wi_1");
    store.linkThreadToWorkItem("thread-2", "wi_2");
    store.linkThreadToWorkItem("  ", "wi_3");
    store.linkThreadToWorkItem("thread-3", "  ");

    expect(useCockpitBridgeStore.getState().threadWorkItemLinks).toEqual({
      "thread-1": "wi_1",
      "thread-2": "wi_2",
    });
    expect(
      JSON.parse(localStorageStub.getItem(COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY) ?? "{}"),
    ).toEqual({
      "thread-1": "wi_1",
      "thread-2": "wi_2",
    });

    store.unlinkThread("thread-1");
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks).toEqual({
      "thread-2": "wi_2",
    });
    expect(
      JSON.parse(localStorageStub.getItem(COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY) ?? "{}"),
    ).toEqual({
      "thread-2": "wi_2",
    });
  });

  it("caps persisted thread links to the 200 most recent entries", () => {
    const store = useCockpitBridgeStore.getState();
    for (let index = 1; index <= 205; index += 1) {
      store.linkThreadToWorkItem(`thread-${index}`, `wi_${index}`);
    }

    const links = useCockpitBridgeStore.getState().threadWorkItemLinks;
    const keys = Object.keys(links);
    expect(keys).toHaveLength(200);
    expect(links["thread-1"]).toBeUndefined();
    expect(links["thread-5"]).toBeUndefined();
    expect(links["thread-6"]).toBe("wi_6");
    expect(links["thread-205"]).toBe("wi_205");
  });

  it("survives throwing localStorage without failing store updates", () => {
    const throwingStorage: Storage = {
      clear: () => {
        throw new Error("blocked");
      },
      getItem: () => {
        throw new Error("blocked");
      },
      key: () => null,
      length: 0,
      removeItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    vi.stubGlobal("window", { localStorage: throwingStorage });
    vi.stubGlobal("localStorage", throwingStorage);

    useCockpitBridgeStore.getState().linkThreadToWorkItem("thread-safe", "wi_safe");
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-safe"]).toBe("wi_safe");
    useCockpitBridgeStore.getState().unlinkThread("thread-safe");
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-safe"]).toBeUndefined();
  });

  it("consumes a fresh pending work item and clears it", () => {
    const baseMs = Date.parse("2026-11-29T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(baseMs);

    const store = useCockpitBridgeStore.getState();
    store.setPendingThreadWorkItem("wi_10", "JEAN1-10");
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem).toEqual({
      workItemId: "wi_10",
      workItemCode: "JEAN1-10",
      createdAtMs: baseMs,
    });

    vi.advanceTimersByTime(60_000);
    const bound = store.consumePendingThreadWorkItemFor("thread-new");

    expect(bound).toBe("wi_10");
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-new"]).toBe("wi_10");
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem).toBeNull();
    expect(store.consumePendingThreadWorkItemFor("thread-other")).toBeNull();
  });

  it("clears an expired pending work item without binding", () => {
    const baseMs = Date.parse("2026-11-29T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(baseMs);

    const store = useCockpitBridgeStore.getState();
    store.setPendingThreadWorkItem("wi_11", "JEAN1-11");

    vi.advanceTimersByTime(60_001);
    const bound = store.consumePendingThreadWorkItemFor("thread-late");

    expect(bound).toBeNull();
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-late"]).toBeUndefined();
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem).toBeNull();
  });

  it("does not overwrite an already-linked thread when consuming a pending work item", () => {
    const baseMs = Date.parse("2026-11-29T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(baseMs);

    const store = useCockpitBridgeStore.getState();
    store.linkThreadToWorkItem("thread-existing", "wi_existing");
    store.setPendingThreadWorkItem("wi_new", "JEAN1-99");

    expect(store.consumePendingThreadWorkItemFor("thread-existing")).toBeNull();
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-existing"]).toBe(
      "wi_existing",
    );
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem?.workItemId).toBe("wi_new");

    expect(store.consumePendingThreadWorkItemFor("thread-fresh")).toBe("wi_new");
    expect(useCockpitBridgeStore.getState().threadWorkItemLinks["thread-fresh"]).toBe("wi_new");
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem).toBeNull();

    store.setPendingThreadWorkItem("wi_new", "JEAN1-99");
    store.setPendingThreadWorkItem(null);
    expect(useCockpitBridgeStore.getState().pendingThreadWorkItem).toBeNull();
  });

  it("patches snapshot fields incrementally and clears connection state on resetConnection", () => {
    const baseMs = Date.parse("2026-11-29T12:30:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(baseMs);

    const status = makeStatus(true);
    const overview = makeOverview([makeCard({ id: "wi_1", code: "JEAN1-1" })]);
    const reviewItems = [makeReviewItem("cr_1")];

    const store = useCockpitBridgeStore.getState();
    store.linkThreadToWorkItem("thread-keep", "wi_1");
    store.setPendingThreadWorkItem("wi_pending", "JEAN1-2");
    store.setSnapshot({
      status,
      selectedWorkspaceId: "ws_1",
      selectedProjectId: "prj_1",
      overview,
      reviewItems,
      boardMessageCount: 7,
    });

    expect(useCockpitBridgeStore.getState()).toMatchObject({
      status,
      selectedWorkspaceId: "ws_1",
      selectedProjectId: "prj_1",
      overview,
      reviewItems,
      boardMessageCount: 7,
      lastSyncedAtMs: baseMs,
    });

    vi.advanceTimersByTime(5_000);
    store.setSnapshot({ boardMessageCount: 9 });
    expect(useCockpitBridgeStore.getState()).toMatchObject({
      status,
      selectedWorkspaceId: "ws_1",
      selectedProjectId: "prj_1",
      overview,
      reviewItems,
      boardMessageCount: 9,
      lastSyncedAtMs: baseMs + 5_000,
    });

    store.resetConnection();
    expect(useCockpitBridgeStore.getState()).toMatchObject({
      status: null,
      selectedWorkspaceId: "",
      selectedProjectId: "",
      overview: null,
      reviewItems: [],
      boardMessageCount: 0,
      lastSyncedAtMs: null,
      pendingThreadWorkItem: null,
      threadWorkItemLinks: { "thread-keep": "wi_1" },
    });
  });

  it("hydrates sanitized persisted thread links on store init and ignores corrupt JSON", async () => {
    localStorageStub.setItem(
      COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY,
      JSON.stringify({
        " thread-a ": " wi_a ",
        "": "wi_empty_key",
        "thread-bad": 42,
        "thread-b": "wi_b",
      }),
    );
    vi.resetModules();
    const freshModule = await import("./cockpitBridgeStore");
    expect(freshModule.useCockpitBridgeStore.getState().threadWorkItemLinks).toEqual({
      "thread-a": "wi_a",
      "thread-b": "wi_b",
    });

    localStorageStub.setItem(COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY, "{not-valid-json");
    vi.resetModules();
    const corruptModule = await import("./cockpitBridgeStore");
    expect(corruptModule.useCockpitBridgeStore.getState().threadWorkItemLinks).toEqual({});
  });
});
