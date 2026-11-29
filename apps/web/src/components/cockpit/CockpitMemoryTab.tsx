import type { EnvironmentId, TeamHubDigestsResult, TeamHubMemoryResult } from "@t3tools/contracts";
import {
  synthesizeProjectLandingRecap,
  type ChangeRequestAudit,
  type CockpitWorkItemCard,
  type DistilledRuleSuggestion,
  type Project,
  type ProjectLandingRecapDraft,
  type ProjectStandardCategory,
  type ProjectStandardDoc,
  type ProjectUpdateEntry,
  type ProjectUpdateHealth,
  type ReleaseCard,
} from "@u3code/hub-contracts";
import { T, useGT, useLocale, Var } from "gt-react";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  ClipboardCheckIcon,
  CopyIcon,
  EyeIcon,
  FileTextIcon,
  LayersIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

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
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn, randomUUID } from "~/lib/utils";
import { teamHubEnvironment } from "~/state/teamHub";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  CockpitArtifactIcon,
  CockpitIllustration,
  CockpitStageArtworkIcon,
  CockpitStudioBanner,
} from "./CockpitArtwork";
import {
  CockpitIconBadge,
  CockpitSectionHeader,
  CockpitStatusDot,
  CockpitSurface,
  CockpitSurfaceRow,
  type CockpitIconBadgeTone,
  type CockpitTone,
} from "./CockpitPrimitives";
import { formatCockpitCommandError } from "./cockpitError";

export interface CockpitMemoryTabProps {
  readonly memory: TeamHubMemoryResult["memory"];
  readonly digests: TeamHubDigestsResult | null;
  readonly selectedProjectId: string;
  readonly savingDirectives: boolean;
  readonly generatingDigest: boolean;
  readonly onAddDirective: (text: string) => void;
  readonly onToggleDirective: (directiveId: string) => void;
  readonly onGenerateDigest: () => void;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly project?: Project | null | undefined;
  readonly cards?: ReadonlyArray<CockpitWorkItemCard> | undefined;
  readonly reviewItems?: ReadonlyArray<ChangeRequestAudit> | undefined;
  readonly releases?: ReadonlyArray<ReleaseCard> | undefined;
  readonly authorName?: string | null | undefined;
  readonly onRefresh?: (() => void) | undefined;
  readonly onShareToBoard?: ((body: string) => Promise<boolean>) | undefined;
  readonly onOpenDocsRules?: (() => void) | undefined;
  readonly onLaunchAiRecap?: (() => void) | undefined;
}

type MemorySubTab = "recaps" | "digests" | "memory";
type RecapEditorMode = "preview" | "edit";

interface RecapDraftOverride {
  readonly scopeKey: string;
  readonly title: string | null;
  readonly health: ProjectUpdateHealth | null;
  readonly summaryMarkdown: string | null;
}

interface InlineToken {
  readonly id: string;
  readonly kind: "bold" | "code" | "text";
  readonly value: string;
}

function tokenizeInlineMarkdown(text: string): ReadonlyArray<InlineToken> {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  const tokens: InlineToken[] = [];
  let offset = 0;
  for (const part of parts) {
    if (!part) continue;
    const id = `${offset}:${part.length}`;
    offset += part.length;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      tokens.push({ id, kind: "bold", value: part.slice(2, -2) });
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      tokens.push({ id, kind: "code", value: part.slice(1, -1) });
    } else {
      tokens.push({ id, kind: "text", value: part });
    }
  }
  return tokens;
}

function renderInlineMarkdown(text: string): ReadonlyArray<ReactNode> {
  return tokenizeInlineMarkdown(text).map((token) => {
    if (token.kind === "bold") {
      return (
        <strong key={token.id} className="font-medium text-foreground">
          {token.value}
        </strong>
      );
    }
    if (token.kind === "code") {
      return (
        <code
          key={token.id}
          className="rounded bg-muted/70 px-1 py-0.5 font-mono text-2xs text-foreground"
        >
          {token.value}
        </code>
      );
    }
    return <Fragment key={token.id}>{token.value}</Fragment>;
  });
}

interface DigestListItem {
  readonly id: string;
  readonly text: string;
}

type DigestBlock =
  | {
      readonly id: string;
      readonly kind: "heading";
      readonly level: 1 | 2 | 3;
      readonly text: string;
    }
  | { readonly id: string; readonly kind: "list"; readonly items: ReadonlyArray<DigestListItem> }
  | { readonly id: string; readonly kind: "paragraph"; readonly text: string };

function parseDigestBlocks(markdown: string): ReadonlyArray<DigestBlock> {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const blocks: DigestBlock[] = [];
  let listItems: DigestListItem[] = [];
  let paragraphLines: string[] = [];
  let blockStartLine = 0;

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ id: `list:${blockStartLine}`, kind: "list", items: listItems });
      listItems = [];
    }
  };

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({
        id: `p:${blockStartLine}`,
        kind: "paragraph",
        text: paragraphLines.join(" "),
      });
      paragraphLines = [];
    }
  };

  for (let lineNo = 0; lineNo < lines.length; lineNo += 1) {
    const trimmed = (lines[lineNo] ?? "").trim();
    if (!trimmed) {
      flushList();
      flushParagraph();
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushList();
      flushParagraph();
      const level = Math.min(3, headingMatch[1]?.length ?? 2) as 1 | 2 | 3;
      blocks.push({
        id: `h:${lineNo}`,
        kind: "heading",
        level,
        text: headingMatch[2] ?? "",
      });
      continue;
    }

    const bulletMatch = /^(?:[-*]|\d+\.)\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      flushParagraph();
      if (listItems.length === 0) blockStartLine = lineNo;
      listItems.push({ id: `li:${lineNo}`, text: bulletMatch[1] ?? "" });
      continue;
    }

    flushList();
    if (paragraphLines.length === 0) blockStartLine = lineNo;
    paragraphLines.push(trimmed);
  }

  flushList();
  flushParagraph();
  return blocks;
}

function DigestProse({
  markdown,
  compact = false,
}: {
  readonly markdown: string;
  readonly compact?: boolean;
}) {
  const blocks = parseDigestBlocks(markdown);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "space-y-3.5 text-sm leading-6 text-foreground/90",
        compact ? "px-5 py-4" : "px-6 py-6",
      )}
    >
      {blocks.map((block) => {
        if (block.kind === "heading") {
          const headingClass =
            block.level === 1
              ? "pt-1.5 text-base font-semibold tracking-tight text-foreground"
              : block.level === 2
                ? "pt-1.5 text-sm font-semibold tracking-tight text-foreground"
                : "pt-1 text-xs font-semibold text-foreground/85";
          return (
            <h4 key={block.id} className={headingClass}>
              {renderInlineMarkdown(block.text)}
            </h4>
          );
        }
        if (block.kind === "list") {
          return (
            <ul key={block.id} className="space-y-2 pl-5 text-sm leading-6 text-foreground/90">
              {block.items.map((item) => (
                <li key={item.id} className="list-disc marker:text-muted-foreground/65">
                  {renderInlineMarkdown(item.text)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={block.id} className="text-sm leading-6 text-foreground/90">
            {renderInlineMarkdown(block.text)}
          </p>
        );
      })}
    </div>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

function formatDirectiveAuthor(createdBy: string | null | undefined): string | null {
  const trimmed = createdBy?.trim() ?? "";
  if (!trimmed) return null;
  const normalized = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  if (!normalized) return null;
  if (/^usr_/i.test(normalized)) return null;
  if (!normalized.includes(" ") && normalized.length > 20) return null;
  return normalized;
}

function formatDigestTimestamp(createdAt: string): string {
  return createdAt.slice(0, 16).replace("T", " ");
}

function formatTriggerLabel(triggerType: string, gt: ReturnType<typeof useGT>): string {
  switch (triggerType) {
    case "manual":
      return gt("Manual");
    case "scheduled":
      return gt("Scheduled");
    case "release":
      return gt("Release");
    case "daily":
      return gt("Daily");
    default:
      return triggerType;
  }
}

function formatRiskSeverity(severity: string, gt: ReturnType<typeof useGT>): string {
  switch (severity) {
    case "high":
      return gt("High");
    case "medium":
      return gt("Medium");
    case "low":
      return gt("Low");
    default:
      return severity;
  }
}

function formatUpdateHealthLabel(
  health: ProjectUpdateHealth,
  gt: ReturnType<typeof useGT>,
): string {
  switch (health) {
    case "on_track":
      return gt("On Track");
    case "at_risk":
      return gt("At Risk");
    case "off_track":
      return gt("Off Track");
  }
}

function updateHealthBadgeVariant(health: ProjectUpdateHealth): "success" | "warning" | "error" {
  switch (health) {
    case "on_track":
      return "success";
    case "at_risk":
      return "warning";
    case "off_track":
      return "error";
  }
}

function updateHealthTone(health: ProjectUpdateHealth): CockpitTone {
  switch (health) {
    case "on_track":
      return "success";
    case "at_risk":
      return "warning";
    case "off_track":
      return "error";
  }
}

function updateHealthIconTone(health: ProjectUpdateHealth): CockpitIconBadgeTone {
  switch (health) {
    case "on_track":
      return "success";
    case "at_risk":
      return "warning";
    case "off_track":
      return "error";
  }
}

function formatStandardCategoryLabel(
  category: ProjectStandardCategory,
  gt: ReturnType<typeof useGT>,
): string {
  switch (category) {
    case "prd":
      return gt("PRD Standard");
    case "ui_prototype":
      return gt("UI & Prototype");
    case "engineering":
      return gt("Engineering");
    case "general":
      return gt("General");
  }
}

function standardCategoryBadgeVariant(
  category: ProjectStandardCategory,
): "info" | "secondary" | "outline" {
  switch (category) {
    case "prd":
      return "info";
    case "ui_prototype":
      return "secondary";
    case "engineering":
      return "outline";
    case "general":
      return "secondary";
  }
}

function buildConciseBoardRecapMessage(input: {
  readonly title: string;
  readonly healthLabel: string;
  readonly draft: ProjectLandingRecapDraft;
  readonly summaryMarkdown: string;
  readonly gt: ReturnType<typeof useGT>;
}): string {
  const highlights = input.summaryMarkdown
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .slice(0, 5)
    .join("\n");

  const shippedLine = input.gt(
    "{shippedCount} shipped · {deliveredPoints} pt · {mergedPrCount} merged PRs",
    {
      shippedCount: input.draft.metrics.shippedCount,
      deliveredPoints: input.draft.deliveredPoints,
      mergedPrCount: input.draft.metrics.mergedPrCount,
    },
  );
  const codesLine =
    input.draft.shippedCodes.length > 0
      ? `\n${input.draft.shippedCodes.slice(0, 8).join(", ")}`
      : "";

  const header = `[${input.healthLabel}] ${input.title}\n${shippedLine}${codesLine}`;
  if (!highlights) return header;
  const trimmedHighlights = highlights.length > 520 ? `${highlights.slice(0, 517)}...` : highlights;
  return `${header}\n\n${trimmedHighlights}`;
}

export function CockpitMemoryTab({
  memory,
  digests,
  selectedProjectId,
  savingDirectives,
  generatingDigest,
  onAddDirective,
  onToggleDirective,
  onGenerateDigest,
  environmentId,
  project,
  cards,
  reviewItems,
  releases,
  authorName,
  onRefresh,
  onShareToBoard,
  onOpenDocsRules,
  onLaunchAiRecap,
}: CockpitMemoryTabProps) {
  const gt = useGT();
  const locale = useLocale();

  const [activeSubTab, setActiveSubTab] = useState<MemorySubTab>("recaps");
  const [selectedDigestId, setSelectedDigestId] = useState<string>("");
  const [newDirectiveText, setNewDirectiveText] = useState("");
  const [recapEditorMode, setRecapEditorMode] = useState<RecapEditorMode>("preview");
  const [draftOverride, setDraftOverride] = useState<RecapDraftOverride | null>(null);
  const [publishingUpdate, setPublishingUpdate] = useState(false);
  const [sharingToBoard, setSharingToBoard] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyLessonId, setBusyLessonId] = useState<string | null>(null);
  const [adoptedLessonIds, setAdoptedLessonIds] = useState<ReadonlyArray<string>>([]);
  const [addedDirectiveIds, setAddedDirectiveIds] = useState<ReadonlyArray<string>>([]);
  const [deletingUpdateId, setDeletingUpdateId] = useState<string | null>(null);

  const updateProjectPlanning = useAtomCommand(teamHubEnvironment.updateProjectPlanning, {
    reportFailure: false,
  });

  const directives = memory?.directives ?? [];
  const activeDirectivesCount = directives.filter((directive) => directive.active).length;
  const architectureDecisions = memory?.architectureDecisions ?? [];
  const recurringRisks = memory?.recurringRisks ?? [];
  const digestList = digests?.digests ?? [];

  const existingStandards = project?.workflowConfig.standards ?? [];
  const activeStandardsCount = existingStandards.filter((doc) => doc.injectIntoAi).length;
  const publishedUpdates = [...(project?.workflowConfig.projectUpdates ?? [])].toSorted((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  const draft = synthesizeProjectLandingRecap({
    project: project ?? null,
    cards: cards ?? [],
    reviewItems: reviewItems ?? [],
    releases: releases ?? [],
    memory,
    locale,
  });

  const scopeKey = `${project?.id ?? selectedProjectId}:${locale}`;
  const activeOverride = draftOverride?.scopeKey === scopeKey ? draftOverride : null;
  const effectiveTitle = activeOverride?.title ?? draft.title;
  const effectiveHealth = activeOverride?.health ?? draft.health;
  const effectiveMarkdown = activeOverride?.summaryMarkdown ?? draft.summaryMarkdown;
  const isDraftCustomized =
    activeOverride !== null &&
    (activeOverride.title !== null ||
      activeOverride.health !== null ||
      activeOverride.summaryMarkdown !== null);

  const acVerifiedPct =
    draft.metrics.totalAcCount > 0
      ? Math.round((draft.metrics.verifiedAcCount / draft.metrics.totalAcCount) * 100)
      : 0;

  const activeDigest =
    digestList.find((digest) => digest.id === selectedDigestId) ?? digestList[0] ?? null;
  const activeDigestIndex = activeDigest
    ? digestList.findIndex((digest) => digest.id === activeDigest.id)
    : -1;

  const existingStandardTitles = new Set(
    existingStandards.map((doc) => doc.title.trim().toLowerCase()),
  );
  const existingDirectiveTexts = new Set(
    directives.map((directive) => directive.text.trim().toLowerCase()),
  );

  const patchDraftOverride = (patch: Partial<Omit<RecapDraftOverride, "scopeKey">>) => {
    setDraftOverride((prev) => {
      const base =
        prev && prev.scopeKey === scopeKey
          ? prev
          : { scopeKey, title: null, health: null, summaryMarkdown: null };
      return {
        ...base,
        ...patch,
        scopeKey,
      };
    });
  };

  const formatDigestOptionLabel = (createdAt: string, index: number) => {
    const timestamp = formatDigestTimestamp(createdAt);
    return index === 0 ? gt("{timestamp} (Latest)", { timestamp }) : timestamp;
  };

  const handleSubmitDirective = () => {
    const trimmed = newDirectiveText.trim();
    if (!trimmed || savingDirectives || !selectedProjectId) return;
    setNewDirectiveText("");
    onAddDirective(trimmed);
  };

  const handleGenerateDigestClick = () => {
    setSelectedDigestId("");
    setActiveSubTab("digests");
    onGenerateDigest();
  };

  const handlePublishProjectUpdate = async () => {
    if (!environmentId || !project) return;
    const trimmedTitle = effectiveTitle.trim();
    const trimmedSummary = effectiveMarkdown.trim();
    if (!trimmedTitle || !trimmedSummary) return;

    const activeCycle =
      (project.workflowConfig.cycles ?? []).find((cycle) => cycle.status === "active") ?? null;
    const trimmedAuthor = authorName?.trim() ?? "";

    const newEntry: ProjectUpdateEntry = {
      id: `upd_${randomUUID().slice(0, 8)}`,
      title: trimmedTitle,
      health: effectiveHealth,
      summaryMarkdown: trimmedSummary,
      ...(activeCycle ? { cycleId: activeCycle.id } : {}),
      ...(draft.periodLabel ? { periodLabel: draft.periodLabel } : {}),
      ...(draft.shippedCodes.length > 0 ? { shippedCodes: [...draft.shippedCodes] } : {}),
      deliveredPoints: draft.deliveredPoints,
      ...(trimmedAuthor ? { createdBy: trimmedAuthor } : {}),
      createdAt: new Date().toISOString(),
    };

    const nextUpdates = [newEntry, ...(project.workflowConfig.projectUpdates ?? [])];

    setPublishingUpdate(true);
    const res = await updateProjectPlanning({
      environmentId,
      input: {
        projectId: project.id,
        projectUpdates: nextUpdates,
      },
    });
    setPublishingUpdate(false);

    if (res._tag === "Success") {
      setDraftOverride(null);
      toastManager.add({
        title: gt("Project update published"),
        type: "success",
      });
      onRefresh?.();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to publish project update.")),
        type: "error",
      });
    }
  };

  const handleDeletePublishedUpdate = async (updateId: string) => {
    if (!environmentId || !project) return;
    const nextUpdates = (project.workflowConfig.projectUpdates ?? []).filter(
      (entry) => entry.id !== updateId,
    );

    setDeletingUpdateId(updateId);
    const res = await updateProjectPlanning({
      environmentId,
      input: {
        projectId: project.id,
        projectUpdates: nextUpdates,
      },
    });
    setDeletingUpdateId(null);

    if (res._tag === "Success") {
      toastManager.add({
        title: gt("Project update removed"),
        type: "success",
      });
      onRefresh?.();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to remove project update.")),
        type: "error",
      });
    }
  };

  const handleShareRecapToBoard = async () => {
    if (!onShareToBoard) return;
    const trimmedTitle = effectiveTitle.trim();
    if (!trimmedTitle) return;

    const body = buildConciseBoardRecapMessage({
      title: trimmedTitle,
      healthLabel: formatUpdateHealthLabel(effectiveHealth, gt),
      draft,
      summaryMarkdown: effectiveMarkdown,
      gt,
    });

    setSharingToBoard(true);
    const ok = await onShareToBoard(body);
    setSharingToBoard(false);

    if (ok) {
      toastManager.add({
        title: gt("Landing recap shared to Team Board"),
        type: "success",
      });
    }
  };

  const handleCopyMarkdown = async (id: string, title: string, markdown: string) => {
    const content = `# ${title.trim()}\n\n${markdown.trim()}`;
    const ok = await copyTextToClipboard(content);
    if (ok) {
      setCopiedId(id);
      toastManager.add({
        title: gt("Markdown copied to clipboard"),
        type: "success",
      });
    } else {
      toastManager.add({
        title: gt("Could not copy to clipboard"),
        type: "error",
      });
    }
  };

  const handleAdoptLessonAsStandard = async (lesson: DistilledRuleSuggestion) => {
    if (!environmentId || !project) return;
    const trimmedAuthor = authorName?.trim() ?? "";

    const newStandard: ProjectStandardDoc = {
      id: `std_${randomUUID().slice(0, 8)}`,
      category: lesson.category,
      title: lesson.title,
      summary: lesson.rationale,
      contentMarkdown: lesson.ruleMarkdown,
      injectIntoAi: true,
      updatedAt: new Date().toISOString(),
      ...(trimmedAuthor ? { updatedBy: trimmedAuthor } : {}),
    };

    const nextStandards = [...existingStandards, newStandard];

    setBusyLessonId(lesson.id);
    const res = await updateProjectPlanning({
      environmentId,
      input: {
        projectId: project.id,
        standards: nextStandards,
      },
    });
    setBusyLessonId(null);

    if (res._tag === "Success") {
      setAdoptedLessonIds((prev) => (prev.includes(lesson.id) ? prev : [...prev, lesson.id]));
      toastManager.add({
        title: gt("Adopted rule into AI-injected project standards"),
        type: "success",
      });
      onRefresh?.();
    } else {
      toastManager.add({
        title: formatCockpitCommandError(res, gt("Failed to adopt project standard.")),
        type: "error",
      });
    }
  };

  const handleAddLessonAsDirective = (lesson: DistilledRuleSuggestion) => {
    if (!selectedProjectId || savingDirectives) return;
    onAddDirective(lesson.directiveText);
    setAddedDirectiveIds((prev) => (prev.includes(lesson.id) ? prev : [...prev, lesson.id]));
    toastManager.add({
      title: gt("Added team directive to project memory"),
      type: "success",
    });
  };

  return (
    <div className="space-y-6">
      <CockpitStudioBanner
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {onLaunchAiRecap ? (
              <Button size="sm" variant="default" onClick={onLaunchAiRecap}>
                <BotIcon />
                <T>Deep AI Recap Session</T>
              </Button>
            ) : null}
            <Button
              disabled={generatingDigest}
              size="sm"
              variant={onLaunchAiRecap ? "outline" : "default"}
              onClick={handleGenerateDigestClick}
            >
              <FileTextIcon />
              {generatingDigest ? <T>Synthesizing...</T> : <T>Generate Digest</T>}
            </Button>
            {onOpenDocsRules ? (
              <Button size="sm" variant="outline" onClick={onOpenDocsRules}>
                <BookOpenIcon />
                <T>Docs &amp; Rules</T>
              </Button>
            ) : null}
          </div>
        }
        art="prompt_memory"
        compact
        description={
          <T>
            Auto-synthesize landed delivery recaps, distill reusable design and engineering rules
            from past work, and maintain living project memory.
          </T>
        }
        eyebrow={
          <span className="inline-flex items-center gap-1.5 text-2xs font-medium tracking-wider text-muted-foreground uppercase">
            <CockpitStatusDot
              ring={publishedUpdates.length > 0 || activeDirectivesCount > 0}
              tone={updateHealthTone(effectiveHealth)}
            />
            <T>Landing Recaps &amp; Project Memory</T>
          </span>
        }
        meta={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CockpitStatusDot tone={publishedUpdates.length > 0 ? "success" : "info"} />
              <span className="font-medium text-foreground">
                {gt(
                  "{count, plural, one {{count} project update} other {{count} project updates}}",
                  { count: publishedUpdates.length },
                )}
              </span>
            </span>
            <span aria-hidden className="opacity-35">
              ·
            </span>
            <span className="tabular-nums">
              {gt("{count, plural, one {{count} shipped item} other {{count} shipped items}}", {
                count: draft.metrics.shippedCount,
              })}
            </span>
            <span aria-hidden className="opacity-35">
              ·
            </span>
            <span className="tabular-nums">
              {gt("{count, plural, one {{count} digest} other {{count} digests}}", {
                count: digestList.length,
              })}
            </span>
            <span aria-hidden className="opacity-35">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CockpitStatusDot tone={activeDirectivesCount > 0 ? "success" : "neutral"} />
              <span>
                {gt(
                  "{count, plural, one {{count} active directive} other {{count} active directives}}",
                  { count: activeDirectivesCount },
                )}
              </span>
            </span>
            {memory ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="font-mono text-2xs tabular-nums">
                  <T>
                    v<Var>{memory.version}</Var>
                  </T>
                </span>
              </>
            ) : null}
          </div>
        }
        title={<T>Landing Recaps &amp; Project Memory</T>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          aria-label={gt("Recaps and memory sections")}
          size="segmented"
          value={[activeSubTab]}
          variant="segmented"
          onValueChange={(next) => {
            const value = next[0];
            if (value === "recaps" || value === "digests" || value === "memory") {
              setActiveSubTab(value);
            }
          }}
        >
          <Toggle value="recaps">
            <ClipboardCheckIcon />
            <T>Landing Recaps</T>
            {publishedUpdates.length > 0 ? (
              <span className="ml-1 tabular-nums opacity-60">{publishedUpdates.length}</span>
            ) : null}
          </Toggle>
          <Toggle value="digests">
            <BotIcon />
            <T>AI Digests</T>
            {digestList.length > 0 ? (
              <span className="ml-1 tabular-nums opacity-60">{digestList.length}</span>
            ) : null}
          </Toggle>
          <Toggle value="memory">
            <LockIcon />
            <T>Memory &amp; Directives</T>
            {activeDirectivesCount > 0 ? (
              <span className="ml-1 tabular-nums opacity-60">{activeDirectivesCount}</span>
            ) : null}
          </Toggle>
        </ToggleGroup>

        <div className="flex flex-wrap items-center gap-2">
          {activeSubTab === "recaps" && draft.periodLabel ? (
            <Badge size="sm" variant="outline">
              {draft.periodLabel}
            </Badge>
          ) : null}
          {activeSubTab === "recaps" && project && onOpenDocsRules ? (
            <Button size="xs" variant="ghost-muted" onClick={onOpenDocsRules}>
              <BookOpenIcon />
              {gt("{count, plural, one {{count} active rule} other {{count} active rules}}", {
                count: activeStandardsCount,
              })}
            </Button>
          ) : null}
          {activeSubTab === "memory" && memory ? (
            <Badge size="sm" variant="outline">
              <T>
                v<Var>{memory.version}</Var>
              </T>
            </Badge>
          ) : null}
        </div>
      </div>

      {activeSubTab === "recaps" ? (
        <div className="space-y-7">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <CockpitSurface padding="md" variant="grouped">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
                    <T>Shipped Items</T>
                  </p>
                  <p className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {draft.metrics.shippedCount}
                  </p>
                </div>
                <CockpitIconBadge size="md" tone="success">
                  <CockpitStageArtworkIcon stage="release" />
                </CockpitIconBadge>
              </div>
              <p className="mt-2 text-2xs text-muted-foreground tabular-nums">
                {gt("{inFlight} in flight · {blocked} blocked", {
                  inFlight: draft.metrics.inFlightCount,
                  blocked: draft.metrics.blockedCount,
                })}
              </p>
            </CockpitSurface>

            <CockpitSurface padding="md" variant="grouped">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
                    <T>Points Delivered</T>
                  </p>
                  <p className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {draft.deliveredPoints}
                  </p>
                </div>
                <CockpitIconBadge size="md" tone="primary">
                  <LayersIcon />
                </CockpitIconBadge>
              </div>
              <p className="mt-2 text-2xs text-muted-foreground tabular-nums">
                {draft.metrics.avgVelocity > 0 ? (
                  gt("Avg {velocity} pt / cycle", { velocity: draft.metrics.avgVelocity })
                ) : (
                  <T>Completed story points</T>
                )}
              </p>
            </CockpitSurface>

            <CockpitSurface padding="md" variant="grouped">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
                    <T>Merged PRs</T>
                  </p>
                  <p className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {draft.metrics.mergedPrCount}
                  </p>
                </div>
                <CockpitIconBadge size="md" tone="info">
                  <CockpitStageArtworkIcon stage="pr" />
                </CockpitIconBadge>
              </div>
              <p className="mt-2 text-2xs text-muted-foreground">
                <T>Audited pull requests landed</T>
              </p>
            </CockpitSurface>

            <CockpitSurface padding="md" variant="grouped">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">
                    <T>AC Verified</T>
                  </p>
                  <p className="font-mono text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {draft.metrics.verifiedAcCount}/{draft.metrics.totalAcCount}
                  </p>
                </div>
                <CockpitIconBadge size="md" tone="violet">
                  <ClipboardCheckIcon />
                </CockpitIconBadge>
              </div>
              <p className="mt-2 text-2xs text-muted-foreground tabular-nums">
                {draft.metrics.totalAcCount > 0 ? (
                  gt("{pct}% acceptance verified", { pct: acVerifiedPct })
                ) : (
                  <T>Acceptance checklist items</T>
                )}
              </p>
            </CockpitSurface>
          </div>

          <CockpitSurface
            className="overflow-hidden border-border/65 bg-linear-to-b from-card/85 to-card/45 shadow-sm ring-1 ring-inset ring-foreground/5"
            variant="grouped"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 bg-muted/15 px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <CockpitIconBadge size="md" tone={updateHealthIconTone(effectiveHealth)}>
                  <ClipboardCheckIcon />
                </CockpitIconBadge>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold tracking-tight text-foreground">
                    <T>Auto-Synthesized Landing Recap</T>
                  </span>
                  <Badge size="sm" variant={updateHealthBadgeVariant(effectiveHealth)}>
                    {formatUpdateHealthLabel(effectiveHealth, gt)}
                  </Badge>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ToggleGroup
                  aria-label={gt("Project update health status")}
                  size="segmented"
                  value={[effectiveHealth]}
                  variant="segmented"
                  onValueChange={(next) => {
                    const value = next[0];
                    if (value === "on_track" || value === "at_risk" || value === "off_track") {
                      patchDraftOverride({ health: value });
                    }
                  }}
                >
                  <Toggle value="on_track">
                    <CockpitStatusDot tone="success" />
                    <T>On Track</T>
                  </Toggle>
                  <Toggle value="at_risk">
                    <CockpitStatusDot tone="warning" />
                    <T>At Risk</T>
                  </Toggle>
                  <Toggle value="off_track">
                    <CockpitStatusDot tone="error" />
                    <T>Off Track</T>
                  </Toggle>
                </ToggleGroup>

                <ToggleGroup
                  aria-label={gt("Recap view mode")}
                  size="segmented"
                  value={[recapEditorMode]}
                  variant="segmented"
                  onValueChange={(next) => {
                    const value = next[0];
                    if (value === "preview" || value === "edit") {
                      setRecapEditorMode(value);
                    }
                  }}
                >
                  <Toggle value="preview">
                    <EyeIcon />
                    <T>Preview</T>
                  </Toggle>
                  <Toggle value="edit">
                    <PencilIcon />
                    <T>Edit</T>
                  </Toggle>
                </ToggleGroup>
              </div>
            </div>

            <div className="space-y-2.5 border-b border-border/45 bg-muted/8 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={gt("Project update title")}
                    placeholder={gt("Project update title...")}
                    size="sm"
                    value={effectiveTitle}
                    onChange={(event) => patchDraftOverride({ title: event.target.value })}
                  />
                </div>
                {isDraftCustomized ? (
                  <Button size="xs" variant="ghost-muted" onClick={() => setDraftOverride(null)}>
                    <RotateCcwIcon />
                    <T>Reset Auto-Draft</T>
                  </Button>
                ) : null}
              </div>

              {draft.shippedCodes.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-2xs font-medium text-muted-foreground">
                    <T>Shipped:</T>
                  </span>
                  {draft.shippedCodes.slice(0, 8).map((code) => (
                    <Badge key={code} size="sm" variant="secondary">
                      {code}
                    </Badge>
                  ))}
                  {draft.shippedCodes.length > 8 ? (
                    <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                      +{draft.shippedCodes.length - 8}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            {recapEditorMode === "preview" ? (
              effectiveMarkdown.trim() ? (
                <DigestProse markdown={effectiveMarkdown} />
              ) : (
                <div className="px-6 py-8 text-xs text-muted-foreground">
                  <T>
                    Switch to Edit to compose a project update, or complete work items to
                    auto-synthesize landing highlights.
                  </T>
                </div>
              )
            ) : (
              <div className="px-5 py-4">
                <Textarea
                  aria-label={gt("Landing recap Markdown")}
                  placeholder={gt("Summarize shipped items, metrics, blockers, and next focus...")}
                  rows={11}
                  value={effectiveMarkdown}
                  onChange={(event) => patchDraftOverride({ summaryMarkdown: event.target.value })}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 bg-muted/15 px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={
                    !environmentId ||
                    !project ||
                    publishingUpdate ||
                    !effectiveTitle.trim() ||
                    !effectiveMarkdown.trim()
                  }
                  size="sm"
                  variant="default"
                  onClick={() => void handlePublishProjectUpdate()}
                >
                  <ClipboardCheckIcon />
                  {publishingUpdate ? <T>Publishing...</T> : <T>Publish Project Update</T>}
                </Button>

                {onShareToBoard ? (
                  <Button
                    disabled={sharingToBoard || !effectiveTitle.trim()}
                    size="sm"
                    variant="outline"
                    onClick={() => void handleShareRecapToBoard()}
                  >
                    <SendIcon />
                    {sharingToBoard ? <T>Sharing...</T> : <T>Share to Team Board</T>}
                  </Button>
                ) : null}

                <Button
                  disabled={!effectiveMarkdown.trim()}
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void handleCopyMarkdown("draft", effectiveTitle, effectiveMarkdown)
                  }
                >
                  {copiedId === "draft" ? <CheckIcon /> : <CopyIcon />}
                  {copiedId === "draft" ? <T>Copied</T> : <T>Copy Markdown</T>}
                </Button>
              </div>

              {onLaunchAiRecap ? (
                <Button size="sm" variant="outline" onClick={onLaunchAiRecap}>
                  <BotIcon />
                  <T>Deep AI Recap Session</T>
                </Button>
              ) : null}
            </div>
          </CockpitSurface>

          {draft.distilledLessons.length > 0 ? (
            <section className="space-y-3">
              <CockpitSectionHeader
                action={
                  onOpenDocsRules ? (
                    <Button size="xs" variant="ghost-muted" onClick={onOpenDocsRules}>
                      <BookOpenIcon />
                      <T>Manage Docs &amp; Rules</T>
                    </Button>
                  ) : undefined
                }
                count={draft.distilledLessons.length}
                icon={
                  <CockpitStageArtworkIcon
                    className="size-3.5 shrink-0 text-primary"
                    stage="governance"
                  />
                }
                title={<T>Auto-Distilled Lessons &amp; Rule Suggestions</T>}
              />
              <p className="px-0.5 text-xs leading-relaxed text-muted-foreground">
                <T>
                  Concrete delivery patterns extracted from your work items, pull requests, and
                  project memory. Adopt any lesson into AI-injected standards or locked team
                  directives in one click.
                </T>
              </p>

              <div className="grid gap-3 md:grid-cols-2">
                {draft.distilledLessons.map((lesson) => {
                  const isAdopted =
                    adoptedLessonIds.includes(lesson.id) ||
                    existingStandardTitles.has(lesson.title.trim().toLowerCase());
                  const isDirectiveAdded =
                    addedDirectiveIds.includes(lesson.id) ||
                    existingDirectiveTexts.has(lesson.directiveText.trim().toLowerCase());
                  const isLessonBusy = busyLessonId === lesson.id;

                  return (
                    <CockpitSurface
                      key={lesson.id}
                      className="flex flex-col justify-between gap-3.5"
                      padding="md"
                      variant="grouped"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge size="sm" variant={standardCategoryBadgeVariant(lesson.category)}>
                            {formatStandardCategoryLabel(lesson.category, gt)}
                          </Badge>
                          {isAdopted ? (
                            <Badge size="sm" variant="success">
                              <CheckIcon />
                              <T>Adopted</T>
                            </Badge>
                          ) : null}
                        </div>

                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold tracking-tight text-foreground">
                            {lesson.title}
                          </h3>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {lesson.rationale}
                          </p>
                        </div>

                        <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2 text-xs leading-relaxed text-foreground/85 whitespace-pre-line">
                          {lesson.ruleMarkdown}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-border/45 pt-3">
                        <Button
                          disabled={!environmentId || !project || isLessonBusy || isAdopted}
                          size="xs"
                          variant="outline"
                          onClick={() => void handleAdoptLessonAsStandard(lesson)}
                        >
                          <BookOpenIcon />
                          {isAdopted ? (
                            <T>In Design/Doc Rules</T>
                          ) : isLessonBusy ? (
                            <T>Adopting...</T>
                          ) : (
                            <T>Adopt as Design/Doc Rule</T>
                          )}
                        </Button>

                        <Button
                          disabled={!selectedProjectId || savingDirectives || isDirectiveAdded}
                          size="xs"
                          variant="ghost"
                          onClick={() => handleAddLessonAsDirective(lesson)}
                        >
                          <LockIcon />
                          {isDirectiveAdded ? (
                            <T>Directive Locked</T>
                          ) : (
                            <T>Add as Team Directive</T>
                          )}
                        </Button>
                      </div>
                    </CockpitSurface>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section className="space-y-3">
            <CockpitSectionHeader
              count={publishedUpdates.length}
              icon={
                <CockpitStageArtworkIcon
                  className="size-3.5 shrink-0 text-success-foreground"
                  stage="release"
                />
              }
              title={<T>Published Project Updates</T>}
            />

            {publishedUpdates.length === 0 ? (
              <CockpitSurface padding="md" variant="subtle">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <T>
                    No project updates published yet. Review the auto-synthesized landing recap
                    above and publish it to start a chronological project delivery log.
                  </T>
                </p>
              </CockpitSurface>
            ) : (
              <div className="space-y-3.5">
                {publishedUpdates.map((entry) => {
                  const shippedCodes = entry.shippedCodes ?? [];
                  const isDeleting = deletingUpdateId === entry.id;

                  return (
                    <CockpitSurface
                      key={entry.id}
                      className="overflow-hidden border-border/60 bg-linear-to-b from-card/85 to-card/45 shadow-xs ring-1 ring-inset ring-foreground/5"
                      variant="grouped"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/45 bg-muted/12 px-5 py-3.5">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge size="sm" variant={updateHealthBadgeVariant(entry.health)}>
                              {formatUpdateHealthLabel(entry.health, gt)}
                            </Badge>
                            <h3 className="text-sm font-semibold tracking-tight text-foreground">
                              {entry.title}
                            </h3>
                            {entry.periodLabel ? (
                              <Badge size="sm" variant="outline">
                                {entry.periodLabel}
                              </Badge>
                            ) : null}
                            {typeof entry.deliveredPoints === "number" &&
                            entry.deliveredPoints > 0 ? (
                              <Badge size="sm" variant="secondary">
                                <T>
                                  <Var>{entry.deliveredPoints}</Var> pt
                                </T>
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              {formatDigestTimestamp(entry.createdAt)}
                            </span>
                            {entry.createdBy ? (
                              <>
                                <span aria-hidden className="opacity-35">
                                  ·
                                </span>
                                <span>{entry.createdBy}</span>
                              </>
                            ) : null}
                            {shippedCodes.length > 0 ? (
                              <>
                                <span aria-hidden className="opacity-35">
                                  ·
                                </span>
                                <span className="font-mono">
                                  {shippedCodes.slice(0, 6).join(", ")}
                                  {shippedCodes.length > 6 ? ` +${shippedCodes.length - 6}` : ""}
                                </span>
                              </>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            onClick={() =>
                              void handleCopyMarkdown(entry.id, entry.title, entry.summaryMarkdown)
                            }
                          >
                            {copiedId === entry.id ? <CheckIcon /> : <CopyIcon />}
                            {copiedId === entry.id ? <T>Copied</T> : <T>Copy</T>}
                          </Button>
                          {environmentId && project ? (
                            <Button
                              aria-label={gt("Delete project update")}
                              disabled={isDeleting}
                              size="icon-xs"
                              variant="ghost-destructive"
                              onClick={() => void handleDeletePublishedUpdate(entry.id)}
                            >
                              <Trash2Icon />
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <DigestProse compact markdown={entry.summaryMarkdown} />
                    </CockpitSurface>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : activeSubTab === "digests" ? (
        !activeDigest ? (
          <CockpitSurface
            className="border-border/60 bg-linear-to-b from-card/80 to-card/45 py-4 shadow-xs ring-1 ring-inset ring-foreground/5"
            variant="grouped"
          >
            <Empty size="compact">
              <EmptyMedia>
                <CockpitIllustration className="w-72 sm:w-80" kind="empty_memory" />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>No digests generated yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>
                    Synthesize recent work item pulses and pull request activity into an executive
                    summary and update living project memory.
                  </T>
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  disabled={generatingDigest}
                  size="sm"
                  variant="outline"
                  onClick={handleGenerateDigestClick}
                >
                  <FileTextIcon />
                  {generatingDigest ? <T>Synthesizing...</T> : <T>Generate First Digest</T>}
                </Button>
              </EmptyContent>
            </Empty>
          </CockpitSurface>
        ) : (
          <CockpitSurface
            className="overflow-hidden border-border/65 bg-linear-to-b from-card/85 to-card/45 shadow-sm ring-1 ring-inset ring-foreground/5"
            variant="grouped"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 bg-muted/15 px-6 py-4">
              <div className="flex items-center gap-3">
                <CockpitIconBadge size="md" tone="violet">
                  <CockpitArtifactIcon kind="prompt_template" />
                </CockpitIconBadge>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold tracking-tight text-foreground">
                    <T>Executive Digest</T>
                  </span>
                  <Badge size="sm" variant={activeDigestIndex === 0 ? "info" : "secondary"}>
                    {formatTriggerLabel(activeDigest.triggerType, gt)}
                  </Badge>
                  {digestList.length === 1 ? (
                    <span className="text-2xs font-medium text-muted-foreground">
                      <T>Latest</T>
                    </span>
                  ) : null}
                </div>
              </div>

              {digestList.length > 1 ? (
                <div className="w-56">
                  <Select
                    value={activeDigest.id}
                    onValueChange={(nextId) => {
                      if (nextId) setSelectedDigestId(nextId);
                    }}
                  >
                    <SelectTrigger aria-label={gt("Digest history")} size="compact">
                      <SelectValue>
                        {formatDigestOptionLabel(activeDigest.createdAt, activeDigestIndex)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end">
                      {digestList.map((digest, index) => (
                        <SelectItem key={digest.id} value={digest.id}>
                          {formatDigestOptionLabel(digest.createdAt, index)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : (
                <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                  {formatDigestTimestamp(activeDigest.createdAt)}
                </span>
              )}
            </div>

            <DigestProse markdown={activeDigest.markdownBody} />
          </CockpitSurface>
        )
      ) : (
        <div className="space-y-7">
          {onOpenDocsRules ? (
            <CockpitSurface padding="sm" variant="subtle">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CockpitIconBadge size="sm" tone="info">
                    <BookOpenIcon />
                  </CockpitIconBadge>
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Looking for PRD specifications, UI/Prototype design guidelines, or engineering
                      standards injected into AI prompts?
                    </T>
                  </p>
                </div>
                <Button size="xs" variant="outline" onClick={onOpenDocsRules}>
                  <BookOpenIcon />
                  <T>Open Docs &amp; Rules</T>
                </Button>
              </div>
            </CockpitSurface>
          ) : null}

          <section className="space-y-3">
            <CockpitSectionHeader
              count={directives.length}
              icon={
                <CockpitStageArtworkIcon
                  className="size-3.5 shrink-0 text-primary"
                  stage="governance"
                />
              }
              title={<T>Owner Directives</T>}
            />
            <p className="px-1 text-xs leading-relaxed text-muted-foreground">
              <T>Locked project rules preserved against AI overwrite during digest synthesis.</T>
            </p>

            <CockpitSurface
              className="border-border/60 bg-linear-to-b from-card/85 to-card/45 shadow-xs ring-1 ring-inset ring-foreground/5"
              divided
              variant="grouped"
            >
              {directives.length === 0 ? (
                <CockpitSurfaceRow className="px-5 py-4">
                  <p className="text-xs text-muted-foreground">
                    <T>
                      No directives locked yet. Add permanent engineering or release guardrails
                      below.
                    </T>
                  </p>
                </CockpitSurfaceRow>
              ) : (
                directives.map((directive) => {
                  const author = formatDirectiveAuthor(directive.createdBy);
                  return (
                    <CockpitSurfaceRow
                      key={directive.id}
                      className="flex items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          className={
                            directive.active
                              ? "text-sm leading-relaxed text-foreground"
                              : "text-sm leading-relaxed text-muted-foreground line-through"
                          }
                        >
                          {directive.text}
                        </p>
                        {author ? (
                          <p className="text-2xs text-muted-foreground/80">{author}</p>
                        ) : null}
                      </div>
                      <Switch
                        aria-label={
                          directive.active ? gt("Disable directive") : gt("Enable directive")
                        }
                        checked={directive.active}
                        disabled={savingDirectives}
                        size="sm"
                        onCheckedChange={() => onToggleDirective(directive.id)}
                      />
                    </CockpitSurfaceRow>
                  );
                })
              )}

              <CockpitSurfaceRow className="bg-muted/15 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      disabled={!selectedProjectId || savingDirectives}
                      placeholder={gt("Add permanent rule (e.g. Never auto-merge main)")}
                      size="sm"
                      value={newDirectiveText}
                      onChange={(event) => setNewDirectiveText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleSubmitDirective();
                        }
                      }}
                    />
                  </div>
                  <Button
                    disabled={savingDirectives || !newDirectiveText.trim() || !selectedProjectId}
                    size="sm"
                    variant="outline"
                    onClick={handleSubmitDirective}
                  >
                    <PlusIcon />
                    <T>Add rule</T>
                  </Button>
                </div>
              </CockpitSurfaceRow>
            </CockpitSurface>
          </section>

          {architectureDecisions.length === 0 && recurringRisks.length === 0 ? (
            <CockpitSurface
              className="border-border/60 bg-linear-to-b from-card/80 to-card/45 py-4 shadow-xs ring-1 ring-inset ring-foreground/5"
              variant="grouped"
            >
              <Empty size="compact">
                <EmptyMedia>
                  <CockpitIllustration className="w-72 sm:w-80" kind="empty_memory" />
                </EmptyMedia>
                <EmptyHeader>
                  <EmptyTitle>
                    <T>No distilled project memory yet</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>
                      No architecture decisions or recurring risks distilled yet. Generate a digest
                      to synthesize them automatically.
                    </T>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    disabled={generatingDigest}
                    size="sm"
                    variant="outline"
                    onClick={handleGenerateDigestClick}
                  >
                    <FileTextIcon />
                    {generatingDigest ? <T>Synthesizing...</T> : <T>Generate Digest</T>}
                  </Button>
                </EmptyContent>
              </Empty>
            </CockpitSurface>
          ) : (
            <>
              {architectureDecisions.length > 0 ? (
                <section className="space-y-3">
                  <CockpitSectionHeader
                    count={architectureDecisions.length}
                    icon={<LayersIcon className="size-3.5 shrink-0 text-info-foreground" />}
                    title={<T>Architecture Decisions</T>}
                  />
                  <CockpitSurface
                    className="border-border/60 bg-linear-to-b from-card/85 to-card/45 shadow-xs ring-1 ring-inset ring-foreground/5"
                    divided
                    variant="grouped"
                  >
                    {architectureDecisions.map((adr) => (
                      <CockpitSurfaceRow key={adr.id} className="space-y-1.5 px-5 py-4">
                        <p className="text-sm leading-relaxed font-medium text-foreground">
                          {adr.summary}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-2xs tabular-nums text-muted-foreground">
                          <span>{adr.date}</span>
                          {adr.repoFullName ? (
                            <span className="rounded border border-border/55 bg-muted/30 px-1.5 py-0.5 text-foreground/80">
                              {adr.repoFullName}
                            </span>
                          ) : null}
                        </div>
                      </CockpitSurfaceRow>
                    ))}
                  </CockpitSurface>
                </section>
              ) : null}

              {recurringRisks.length > 0 ? (
                <section className="space-y-3">
                  <CockpitSectionHeader
                    count={recurringRisks.length}
                    icon={
                      <AlertTriangleIcon className="size-3.5 shrink-0 text-warning-foreground" />
                    }
                    title={<T>Recurring Risks</T>}
                  />
                  <CockpitSurface
                    className="border-border/60 bg-linear-to-b from-card/85 to-card/45 shadow-xs ring-1 ring-inset ring-foreground/5"
                    divided
                    variant="grouped"
                  >
                    {recurringRisks.map((risk) => (
                      <CockpitSurfaceRow
                        key={risk.id}
                        className="flex items-start justify-between gap-4 px-5 py-4"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <CockpitStatusDot
                            className="mt-1.5"
                            tone={risk.severity === "high" ? "error" : "warning"}
                          />
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-medium text-foreground">{risk.title}</p>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {risk.mitigation}
                            </p>
                          </div>
                        </div>
                        <Badge size="sm" variant={risk.severity === "high" ? "error" : "warning"}>
                          <T>
                            <Var>{formatRiskSeverity(risk.severity, gt)}</Var> x
                            <Var>{risk.occurrences}</Var>
                          </T>
                        </Badge>
                      </CockpitSurfaceRow>
                    ))}
                  </CockpitSurface>
                </section>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );
}
