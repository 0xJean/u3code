import { ProjectId, type CockpitOverview, type TeamHubStatusResult } from "@t3tools/contracts";
import type { ChangeRequestAudit } from "@u3code/hub-contracts";
import { create } from "zustand";

export const COCKPIT_SECTIONS = [
  "overview",
  "insights",
  "triage_inbox",
  "docs_rules",
  "roadmap",
  "cycles",
  "kanban",
  "gantt",
  "pr_reviews",
  "releases",
  "recaps",
  "board",
  "members",
  "settings",
] as const;

export type CockpitSection = (typeof COCKPIT_SECTIONS)[number];

export interface CockpitRouteSearch {
  readonly section?: CockpitSection | undefined;
  readonly workItemId?: string | undefined;
  readonly projectId?: string | undefined;
}

export interface ValidatedCockpitRouteSearch {
  readonly section?: CockpitSection | undefined;
  readonly workItemId?: string | undefined;
  readonly projectId?: ProjectId;
}

export interface PendingThreadWorkItem {
  readonly workItemId: string;
  readonly workItemCode?: string | null | undefined;
  readonly createdAtMs: number;
}

export const COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY =
  "u3code:cockpit-thread-work-item-links:v1";

const COCKPIT_SECTION_SET: ReadonlySet<string> = new Set(COCKPIT_SECTIONS);
const WORK_ITEM_CODE_PATTERN = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/i;
const MAX_SEARCH_ID_LENGTH = 200;
const MAX_PERSISTED_THREAD_LINKS = 200;
const PENDING_THREAD_WORK_ITEM_TTL_MS = 60_000;
const EMPTY_REVIEW_ITEMS: ReadonlyArray<ChangeRequestAudit> = Object.freeze([]);

function readOptionalSearchId(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, MAX_SEARCH_ID_LENGTH) : undefined;
}

export function parseCockpitSection(raw: unknown): CockpitSection | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  return COCKPIT_SECTION_SET.has(trimmed) ? (trimmed as CockpitSection) : undefined;
}

// Omit empty projectId to match `/_chat/pull-requests` (`projectId?: ProjectId`) in TanStack Router's merged search schema.
export function validateCockpitRouteSearch(
  search: Record<string, unknown>,
): ValidatedCockpitRouteSearch {
  const projectId = readOptionalSearchId(search.projectId);
  return {
    section: parseCockpitSection(search.section),
    workItemId: readOptionalSearchId(search.workItemId),
    ...(projectId === undefined ? {} : { projectId: ProjectId.make(projectId) }),
  };
}

export function buildCockpitSearch(input: CockpitRouteSearch): ValidatedCockpitRouteSearch {
  const section = parseCockpitSection(input.section);
  const workItemId = readOptionalSearchId(input.workItemId);
  const projectId = readOptionalSearchId(input.projectId);
  return {
    ...(section === undefined ? {} : { section }),
    ...(workItemId === undefined ? {} : { workItemId }),
    ...(projectId === undefined ? {} : { projectId: ProjectId.make(projectId) }),
  };
}

export function extractWorkItemCodeFromText(text: string): string | null {
  const match = WORK_ITEM_CODE_PATTERN.exec(text);
  const code = match?.[1];
  return code ? code.toUpperCase() : null;
}

export function resolveLinkedWorkItemId(input: {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly threadWorkItemLinks: Readonly<Record<string, string>>;
  readonly overview: CockpitOverview | null;
}): string | null {
  const explicitWorkItemId =
    input.threadId.length > 0 && Object.hasOwn(input.threadWorkItemLinks, input.threadId)
      ? input.threadWorkItemLinks[input.threadId]
      : undefined;

  if (typeof explicitWorkItemId === "string" && explicitWorkItemId.trim().length > 0) {
    if (input.overview === null) {
      return explicitWorkItemId;
    }
    if (input.overview.cards.some((card) => card.workItem.id === explicitWorkItemId)) {
      return explicitWorkItemId;
    }
  }

  if (input.overview === null) {
    return null;
  }

  const code = extractWorkItemCodeFromText(input.threadTitle);
  if (code === null) {
    return null;
  }

  const matchedCard = input.overview.cards.find(
    (card) => card.workItem.code.toUpperCase() === code,
  );
  return matchedCard?.workItem.id ?? null;
}

function getSafeLocalStorage(): Storage | null {
  try {
    const storage = typeof window !== "undefined" ? window.localStorage : globalThis.localStorage;
    if (storage && typeof storage.getItem === "function" && typeof storage.setItem === "function") {
      return storage;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeThreadWorkItemLinks(raw: unknown): Readonly<Record<string, string>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const entries = Object.entries(raw as Record<string, unknown>).flatMap(
    ([threadId, workItemId]) => {
      const cleanThreadId = threadId.trim();
      const cleanWorkItemId = typeof workItemId === "string" ? workItemId.trim() : "";
      return cleanThreadId.length > 0 && cleanWorkItemId.length > 0
        ? [[cleanThreadId, cleanWorkItemId] as const]
        : [];
    },
  );
  return Object.fromEntries(entries.slice(-MAX_PERSISTED_THREAD_LINKS));
}

function loadPersistedThreadWorkItemLinks(): Readonly<Record<string, string>> {
  const storage = getSafeLocalStorage();
  if (storage === null) {
    return {};
  }
  try {
    const raw = storage.getItem(COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    return sanitizeThreadWorkItemLinks(JSON.parse(raw));
  } catch {
    return {};
  }
}

function persistThreadWorkItemLinks(links: Readonly<Record<string, string>>): void {
  const storage = getSafeLocalStorage();
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(COCKPIT_THREAD_WORK_ITEM_LINKS_STORAGE_KEY, JSON.stringify(links));
  } catch {}
}

function upsertThreadWorkItemLink(
  current: Readonly<Record<string, string>>,
  threadId: string,
  workItemId: string,
): Readonly<Record<string, string>> {
  const entries = Object.entries(current).filter(([existingId]) => existingId !== threadId);
  entries.push([threadId, workItemId]);
  return Object.fromEntries(entries.slice(-MAX_PERSISTED_THREAD_LINKS));
}

export interface CockpitBridgeState {
  readonly status: TeamHubStatusResult | null;
  readonly selectedWorkspaceId: string;
  readonly selectedProjectId: string;
  readonly overview: CockpitOverview | null;
  readonly reviewItems: ReadonlyArray<ChangeRequestAudit>;
  readonly boardMessageCount: number;
  readonly lastSyncedAtMs: number | null;
  readonly threadWorkItemLinks: Readonly<Record<string, string>>;
  readonly pendingThreadWorkItem: PendingThreadWorkItem | null;

  readonly setSnapshot: (patch: {
    readonly status?: TeamHubStatusResult | null | undefined;
    readonly selectedWorkspaceId?: string | undefined;
    readonly selectedProjectId?: string | undefined;
    readonly overview?: CockpitOverview | null | undefined;
    readonly reviewItems?: ReadonlyArray<ChangeRequestAudit> | undefined;
    readonly boardMessageCount?: number | undefined;
  }) => void;
  readonly linkThreadToWorkItem: (threadId: string, workItemId: string) => void;
  readonly unlinkThread: (threadId: string) => void;
  readonly setPendingThreadWorkItem: (
    workItemId: string | null,
    workItemCode?: string | null,
  ) => void;
  readonly consumePendingThreadWorkItemFor: (threadId: string) => string | null;
  readonly resetConnection: () => void;
}

export const useCockpitBridgeStore = create<CockpitBridgeState>((set, get) => ({
  status: null,
  selectedWorkspaceId: "",
  selectedProjectId: "",
  overview: null,
  reviewItems: EMPTY_REVIEW_ITEMS,
  boardMessageCount: 0,
  lastSyncedAtMs: null,
  threadWorkItemLinks: loadPersistedThreadWorkItemLinks(),
  pendingThreadWorkItem: null,

  setSnapshot: (patch) => {
    set((state) => ({
      status: patch.status !== undefined ? patch.status : state.status,
      selectedWorkspaceId:
        patch.selectedWorkspaceId !== undefined
          ? patch.selectedWorkspaceId
          : state.selectedWorkspaceId,
      selectedProjectId:
        patch.selectedProjectId !== undefined ? patch.selectedProjectId : state.selectedProjectId,
      overview: patch.overview !== undefined ? patch.overview : state.overview,
      reviewItems: patch.reviewItems !== undefined ? patch.reviewItems : state.reviewItems,
      boardMessageCount:
        patch.boardMessageCount !== undefined && Number.isFinite(patch.boardMessageCount)
          ? Math.max(0, Math.floor(patch.boardMessageCount))
          : state.boardMessageCount,
      lastSyncedAtMs: Date.now(),
    }));
  },

  linkThreadToWorkItem: (threadId, workItemId) => {
    const cleanThreadId = threadId.trim();
    const cleanWorkItemId = workItemId.trim();
    if (!cleanThreadId || !cleanWorkItemId) {
      return;
    }
    const current = get().threadWorkItemLinks;
    if (
      Object.hasOwn(current, cleanThreadId) &&
      current[cleanThreadId] === cleanWorkItemId &&
      Object.keys(current).length <= MAX_PERSISTED_THREAD_LINKS
    ) {
      return;
    }
    const nextLinks = upsertThreadWorkItemLink(current, cleanThreadId, cleanWorkItemId);
    persistThreadWorkItemLinks(nextLinks);
    set({ threadWorkItemLinks: nextLinks });
  },

  unlinkThread: (threadId) => {
    const cleanThreadId = threadId.trim();
    if (!cleanThreadId) {
      return;
    }
    const current = get().threadWorkItemLinks;
    if (!Object.hasOwn(current, cleanThreadId)) {
      return;
    }
    const nextLinks = Object.fromEntries(
      Object.entries(current).filter(([existingId]) => existingId !== cleanThreadId),
    );
    persistThreadWorkItemLinks(nextLinks);
    set({ threadWorkItemLinks: nextLinks });
  },

  setPendingThreadWorkItem: (workItemId, workItemCode) => {
    const cleanWorkItemId = typeof workItemId === "string" ? workItemId.trim() : "";
    if (!cleanWorkItemId) {
      set({ pendingThreadWorkItem: null });
      return;
    }
    const cleanCode =
      typeof workItemCode === "string" && workItemCode.trim().length > 0
        ? workItemCode.trim()
        : null;
    set({
      pendingThreadWorkItem: {
        workItemId: cleanWorkItemId,
        workItemCode: cleanCode,
        createdAtMs: Date.now(),
      },
    });
  },

  consumePendingThreadWorkItemFor: (threadId) => {
    const cleanThreadId = threadId.trim();
    const state = get();
    const pending = state.pendingThreadWorkItem;
    if (!cleanThreadId || pending === null) {
      return null;
    }
    if (Date.now() - pending.createdAtMs > PENDING_THREAD_WORK_ITEM_TTL_MS) {
      set({ pendingThreadWorkItem: null });
      return null;
    }
    const existingWorkItemId = Object.hasOwn(state.threadWorkItemLinks, cleanThreadId)
      ? state.threadWorkItemLinks[cleanThreadId]
      : undefined;
    if (existingWorkItemId) {
      if (existingWorkItemId === pending.workItemId) {
        set({ pendingThreadWorkItem: null });
        return existingWorkItemId;
      }
      return null;
    }
    const nextLinks = upsertThreadWorkItemLink(
      state.threadWorkItemLinks,
      cleanThreadId,
      pending.workItemId,
    );
    persistThreadWorkItemLinks(nextLinks);
    set({
      threadWorkItemLinks: nextLinks,
      pendingThreadWorkItem: null,
    });
    return pending.workItemId;
  },

  resetConnection: () => {
    set({
      status: null,
      selectedWorkspaceId: "",
      selectedProjectId: "",
      overview: null,
      reviewItems: EMPTY_REVIEW_ITEMS,
      boardMessageCount: 0,
      lastSyncedAtMs: null,
      pendingThreadWorkItem: null,
    });
  },
}));
