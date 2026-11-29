import type { EnvironmentId } from "@t3tools/contracts";
import {
  createStarterProjectStandards,
  type CockpitPromptSlot,
  type Project,
  type ProjectStandardCategory,
  type ProjectStandardDoc,
} from "@u3code/hub-contracts";
import { T, useGT, useLocale, Var } from "gt-react";
import {
  BookOpenCheckIcon,
  CheckIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileTextIcon,
  LayersIcon,
  Link2Icon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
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
import { cn } from "~/lib/utils";
import { teamHubEnvironment } from "~/state/teamHub";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  CockpitArtifactIcon,
  CockpitIllustration,
  CockpitStageArtworkIcon,
  CockpitStudioBanner,
} from "./CockpitArtwork";
import {
  CockpitFieldLabel,
  CockpitIconBadge,
  CockpitInlineAlert,
  CockpitStatusDot,
  CockpitSurface,
  CockpitSurfaceRow,
  type CockpitIconBadgeTone,
} from "./CockpitPrimitives";
import { formatCockpitCommandError } from "./cockpitError";

export interface CockpitDocsRulesViewProps {
  readonly environmentId: EnvironmentId;
  readonly project: Project | null;
  readonly authorName?: string | null | undefined;
  readonly onOpenPromptSettings: () => void;
  readonly onRefresh: () => void;
}

type CategoryFilter = "all" | ProjectStandardCategory;
type EditorMode = "edit" | "preview";

interface StandardDocDraft {
  readonly category: ProjectStandardCategory;
  readonly title: string;
  readonly summary: string;
  readonly contentMarkdown: string;
  readonly referenceUrls: ReadonlyArray<string>;
  readonly injectIntoAi: boolean;
}

interface PendingCreateState {
  readonly projectId: string;
  readonly draft: StandardDocDraft;
}

const NEW_DRAFT_SENTINEL = "__new_standard_draft__";

const STANDARD_CATEGORIES: ReadonlyArray<ProjectStandardCategory> = [
  "prd",
  "ui_prototype",
  "engineering",
  "general",
];

const CATEGORY_AI_SLOTS: Readonly<
  Record<ProjectStandardCategory, ReadonlyArray<CockpitPromptSlot>>
> = {
  prd: ["prd", "prototype", "issue_dispatch", "landing_recap"],
  ui_prototype: ["prototype", "dev_branch", "pr_audit", "pr_fix", "landing_recap"],
  engineering: [
    "issue_dispatch",
    "dev_branch",
    "pr_audit",
    "pr_fix",
    "repo_governance",
    "landing_recap",
  ],
  general: [
    "prd",
    "prototype",
    "issue_dispatch",
    "dev_branch",
    "pr_audit",
    "pr_fix",
    "repo_governance",
    "landing_recap",
  ],
};

function createStandardId(category: ProjectStandardCategory): string {
  return `std_${category}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeSafeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function formatLinkLabel(safeUrl: string): string {
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const compactPath = path.length > 32 ? `${path.slice(0, 29)}...` : path;
    return `${host}${compactPath}`;
  } catch {
    return safeUrl;
  }
}

function formatUpdatedTimestamp(iso: string | undefined): string | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 16).replace("T", " ");
}

function docToDraft(doc: ProjectStandardDoc): StandardDocDraft {
  return {
    category: doc.category,
    title: doc.title,
    summary: doc.summary ?? "",
    contentMarkdown: doc.contentMarkdown,
    referenceUrls: doc.referenceUrls ? [...doc.referenceUrls] : [],
    injectIntoAi: doc.injectIntoAi,
  };
}

function areStringArraysEqual(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function hasDraftChanges(draft: StandardDocDraft, saved: ProjectStandardDoc): boolean {
  return (
    draft.category !== saved.category ||
    draft.title.trim() !== saved.title.trim() ||
    draft.summary.trim() !== (saved.summary ?? "").trim() ||
    draft.contentMarkdown !== saved.contentMarkdown ||
    draft.injectIntoAi !== saved.injectIntoAi ||
    !areStringArraysEqual(draft.referenceUrls, saved.referenceUrls ?? [])
  );
}

function getCategoryMeta(
  category: ProjectStandardCategory,
  gt: ReturnType<typeof useGT>,
): {
  readonly label: string;
  readonly shortLabel: string;
  readonly tone: CockpitIconBadgeTone;
  readonly description: string;
} {
  switch (category) {
    case "prd":
      return {
        label: gt("PRD Standards"),
        shortLabel: gt("PRD Standard"),
        tone: "info",
        description: gt(
          "Product requirements structure, user journeys, acceptance criteria, and non-goals.",
        ),
      };
    case "ui_prototype":
      return {
        label: gt("UI & Prototype Rules"),
        shortLabel: gt("UI & Prototype Rules"),
        tone: "violet",
        description: gt(
          "Design tokens, light/dark themes, layout rhythm, accessibility, and interactive prototype guidelines.",
        ),
      };
    case "engineering":
      return {
        label: gt("Engineering & Docs"),
        shortLabel: gt("Engineering & Docs"),
        tone: "success",
        description: gt(
          "Architecture boundaries, PR size budgets, branch conventions, testing, and definition of done.",
        ),
      };
    case "general":
      return {
        label: gt("General Docs"),
        shortLabel: gt("General Doc"),
        tone: "neutral",
        description: gt(
          "Shared project glossary, domain context, onboarding guides, and cross-functional playbooks.",
        ),
      };
  }
}

function CategoryArtIcon({ category }: { readonly category: ProjectStandardCategory }) {
  switch (category) {
    case "prd":
      return <CockpitStageArtworkIcon stage="prd" />;
    case "ui_prototype":
      return <CockpitStageArtworkIcon stage="prototype" />;
    case "engineering":
      return <CockpitStageArtworkIcon stage="governance" />;
    case "general":
      return <FileTextIcon />;
  }
}

function getAiSlotChipLabel(slot: CockpitPromptSlot, gt: ReturnType<typeof useGT>): string {
  switch (slot) {
    case "prd":
      return gt("AI PRD");
    case "prototype":
      return gt("AI Prototype");
    case "issue_dispatch":
      return gt("Issue Dispatch");
    case "dev_branch":
      return gt("Dev Branch");
    case "pr_audit":
      return gt("PR Audit");
    case "pr_fix":
      return gt("PR Fix");
    case "repo_governance":
      return gt("Governance");
    case "landing_recap":
      return gt("Landing Recap");
  }
}

interface MarkdownInlineToken {
  readonly id: string;
  readonly kind: "bold" | "code" | "link" | "text";
  readonly value: string;
  readonly href?: string;
}

function tokenizeInlineMarkdown(text: string): ReadonlyArray<MarkdownInlineToken> {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
  const tokens: MarkdownInlineToken[] = [];
  let offset = 0;

  for (const part of parts) {
    if (!part) continue;
    const id = `${offset}:${part.length}`;
    offset += part.length;

    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const label = linkMatch[1] ?? "";
      const safeHref = normalizeSafeHttpUrl(linkMatch[2] ?? "");
      if (safeHref) {
        tokens.push({ id, kind: "link", value: label, href: safeHref });
      } else {
        tokens.push({ id, kind: "text", value: label || part });
      }
      continue;
    }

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
        <strong key={token.id} className="font-semibold text-foreground">
          {token.value}
        </strong>
      );
    }
    if (token.kind === "code") {
      return (
        <code
          key={token.id}
          className="rounded border border-border/50 bg-muted/65 px-1.5 py-0.5 font-mono text-2xs text-foreground"
        >
          {token.value}
        </code>
      );
    }
    if (token.kind === "link" && token.href) {
      return (
        <a
          key={token.id}
          className="inline-flex items-center gap-0.5 font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          href={token.href}
          rel="noopener noreferrer"
          target="_blank"
        >
          <span>{token.value}</span>
          <ExternalLinkIcon aria-hidden className="size-3 shrink-0 opacity-75" />
        </a>
      );
    }
    return <Fragment key={token.id}>{token.value}</Fragment>;
  });
}

interface MarkdownListItem {
  readonly id: string;
  readonly text: string;
  readonly checked?: boolean | undefined;
}

type MarkdownBlock =
  | {
      readonly id: string;
      readonly kind: "heading";
      readonly level: 1 | 2 | 3;
      readonly text: string;
    }
  | {
      readonly id: string;
      readonly kind: "list";
      readonly ordered: boolean;
      readonly items: ReadonlyArray<MarkdownListItem>;
    }
  | {
      readonly id: string;
      readonly kind: "code";
      readonly language: string;
      readonly content: string;
    }
  | {
      readonly id: string;
      readonly kind: "quote";
      readonly text: string;
    }
  | {
      readonly id: string;
      readonly kind: "paragraph";
      readonly text: string;
    };

function parseStandardMarkdown(markdown: string): ReadonlyArray<MarkdownBlock> {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let listItems: MarkdownListItem[] = [];
  let listOrdered = false;
  let paragraphLines: string[] = [];
  let quoteLines: string[] = [];
  let codeLines: string[] = [];
  let codeLanguage = "";
  let inCodeFence = false;
  let blockStartLine = 0;

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({
        id: `list:${blockStartLine}`,
        kind: "list",
        ordered: listOrdered,
        items: listItems,
      });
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

  const flushQuote = () => {
    if (quoteLines.length > 0) {
      blocks.push({
        id: `q:${blockStartLine}`,
        kind: "quote",
        text: quoteLines.join(" "),
      });
      quoteLines = [];
    }
  };

  const flushCode = () => {
    if (inCodeFence) {
      blocks.push({
        id: `code:${blockStartLine}`,
        kind: "code",
        language: codeLanguage,
        content: codeLines.join("\n"),
      });
      codeLines = [];
      codeLanguage = "";
      inCodeFence = false;
    }
  };

  for (let lineNo = 0; lineNo < lines.length; lineNo += 1) {
    const rawLine = lines[lineNo] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```")) {
      if (inCodeFence) {
        flushCode();
      } else {
        flushList();
        flushParagraph();
        flushQuote();
        inCodeFence = true;
        blockStartLine = lineNo;
        codeLanguage = trimmed.slice(3).trim();
        codeLines = [];
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed) {
      flushList();
      flushParagraph();
      flushQuote();
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushList();
      flushParagraph();
      flushQuote();
      const level = Math.min(3, headingMatch[1]?.length ?? 2) as 1 | 2 | 3;
      blocks.push({
        id: `h:${lineNo}`,
        kind: "heading",
        level,
        text: headingMatch[2] ?? "",
      });
      continue;
    }

    const quoteMatch = /^>\s*(.+)$/.exec(trimmed);
    if (quoteMatch) {
      flushList();
      flushParagraph();
      if (quoteLines.length === 0) blockStartLine = lineNo;
      quoteLines.push(quoteMatch[1] ?? "");
      continue;
    }

    const taskMatch = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (taskMatch) {
      flushParagraph();
      flushQuote();
      if (listItems.length > 0 && listOrdered) {
        flushList();
      }
      if (listItems.length === 0) {
        blockStartLine = lineNo;
        listOrdered = false;
      }
      listItems.push({
        id: `li:${lineNo}`,
        text: taskMatch[2] ?? "",
        checked: (taskMatch[1] ?? "").toLowerCase() === "x",
      });
      continue;
    }

    const unorderedMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (unorderedMatch) {
      flushParagraph();
      flushQuote();
      if (listItems.length > 0 && listOrdered) {
        flushList();
      }
      if (listItems.length === 0) {
        blockStartLine = lineNo;
        listOrdered = false;
      }
      listItems.push({ id: `li:${lineNo}`, text: unorderedMatch[1] ?? "" });
      continue;
    }

    const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (orderedMatch) {
      flushParagraph();
      flushQuote();
      if (listItems.length > 0 && !listOrdered) {
        flushList();
      }
      if (listItems.length === 0) {
        blockStartLine = lineNo;
        listOrdered = true;
      }
      listItems.push({ id: `li:${lineNo}`, text: orderedMatch[1] ?? "" });
      continue;
    }

    flushList();
    flushQuote();
    if (paragraphLines.length === 0) blockStartLine = lineNo;
    paragraphLines.push(trimmed);
  }

  flushCode();
  flushList();
  flushParagraph();
  flushQuote();

  return blocks;
}

function StandardMarkdownPreview({ markdown }: { readonly markdown: string }) {
  const blocks = parseStandardMarkdown(markdown);

  if (blocks.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/60 bg-muted/15 px-5 py-8 text-center text-xs text-muted-foreground">
        <T>No specification content written yet. Switch to Edit to author guidelines.</T>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 rounded-xl border border-border/55 bg-background/80 px-5 py-5 text-sm leading-6 text-foreground/90">
      {blocks.map((block) => {
        if (block.kind === "heading") {
          const headingClass =
            block.level === 1
              ? "border-b border-border/45 pb-1.5 pt-1 text-base font-semibold tracking-tight text-foreground"
              : block.level === 2
                ? "pt-1.5 text-sm font-semibold tracking-tight text-foreground"
                : "pt-1 text-xs font-semibold tracking-wide text-foreground/85 uppercase";
          return (
            <h4 key={block.id} className={headingClass}>
              {renderInlineMarkdown(block.text)}
            </h4>
          );
        }

        if (block.kind === "code") {
          return (
            <div
              key={block.id}
              className="overflow-hidden rounded-lg border border-border/55 bg-muted/35"
            >
              {block.language ? (
                <div className="border-b border-border/45 bg-muted/45 px-3 py-1 font-mono text-2xs text-muted-foreground">
                  {block.language}
                </div>
              ) : null}
              <pre className="overflow-x-auto p-3 font-mono text-2xs leading-relaxed text-foreground">
                <code>{block.content}</code>
              </pre>
            </div>
          );
        }

        if (block.kind === "quote") {
          return (
            <blockquote
              key={block.id}
              className="border-l-2 border-primary/50 bg-muted/20 py-1.5 pr-3 pl-3.5 text-xs leading-relaxed text-muted-foreground"
            >
              {renderInlineMarkdown(block.text)}
            </blockquote>
          );
        }

        if (block.kind === "list") {
          if (block.ordered) {
            return (
              <ol
                key={block.id}
                className="list-decimal space-y-1.5 pl-5 text-sm leading-6 text-foreground/90 marker:text-muted-foreground"
              >
                {block.items.map((item) => (
                  <li key={item.id}>{renderInlineMarkdown(item.text)}</li>
                ))}
              </ol>
            );
          }

          return (
            <ul key={block.id} className="space-y-1.5 text-sm leading-6 text-foreground/90">
              {block.items.map((item) => {
                if (item.checked !== undefined) {
                  return (
                    <li key={item.id} className="flex items-start gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          "mt-1 inline-flex size-4 shrink-0 items-center justify-center rounded border",
                          item.checked
                            ? "border-success/50 bg-success/15 text-success-foreground"
                            : "border-border/70 bg-background text-transparent",
                        )}
                      >
                        <CheckIcon className="size-3" />
                      </span>
                      <span
                        className={
                          item.checked ? "text-muted-foreground line-through" : "text-foreground/90"
                        }
                      >
                        {renderInlineMarkdown(item.text)}
                      </span>
                    </li>
                  );
                }
                return (
                  <li
                    key={item.id}
                    className="ml-5 list-disc text-sm leading-6 marker:text-muted-foreground/65"
                  >
                    {renderInlineMarkdown(item.text)}
                  </li>
                );
              })}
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

export function CockpitDocsRulesView({
  environmentId,
  project,
  authorName,
  onOpenPromptSettings,
  onRefresh,
}: CockpitDocsRulesViewProps) {
  const gt = useGT();
  const locale = useLocale();
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("all");
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<EditorMode>("edit");
  const [draftsByKey, setDraftsByKey] = useState<Record<string, StandardDocDraft>>({});
  const [pendingCreate, setPendingCreate] = useState<PendingCreateState | null>(null);
  const [newUrlInput, setNewUrlInput] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [pendingDeleteDoc, setPendingDeleteDoc] = useState<ProjectStandardDoc | null>(null);
  const [saving, setSaving] = useState(false);

  const updateProjectPlanning = useAtomCommand(teamHubEnvironment.updateProjectPlanning, {
    reportFailure: false,
  });

  if (!project) {
    return (
      <CockpitSurface variant="grouped">
        <Empty>
          <EmptyMedia>
            <CockpitIllustration kind="empty_prompts" />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>
              <T>Select a project first</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>
                Choose or create a project to manage PRD standards, UI &amp; Prototype design rules,
                and engineering documentation.
              </T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CockpitSurface>
    );
  }

  const standards: ReadonlyArray<ProjectStandardDoc> = project.workflowConfig.standards ?? [];
  const activeCreateDraft =
    pendingCreate && pendingCreate.projectId === project.id ? pendingCreate.draft : null;

  const countByCategory: Record<ProjectStandardCategory, number> = {
    prd: 0,
    ui_prototype: 0,
    engineering: 0,
    general: 0,
  };
  let activeAiCount = 0;

  for (const doc of standards) {
    countByCategory[doc.category] += 1;
    if (doc.injectIntoAi && doc.contentMarkdown.trim().length > 0) {
      activeAiCount += 1;
    }
  }

  const filteredStandards =
    activeCategory === "all"
      ? standards
      : standards.filter((doc) => doc.category === activeCategory);

  const isCreating = activeCreateDraft !== null && selectedDocId === NEW_DRAFT_SENTINEL;
  const selectedDoc = isCreating
    ? null
    : ((selectedDocId ? filteredStandards.find((doc) => doc.id === selectedDocId) : undefined) ??
      filteredStandards[0] ??
      null);

  const draftKey = selectedDoc ? `${project.id}:${selectedDoc.id}` : null;
  const activeDraft: StandardDocDraft | null = isCreating
    ? activeCreateDraft
    : selectedDoc
      ? (draftsByKey[draftKey ?? ""] ?? docToDraft(selectedDoc))
      : null;

  const isDirty =
    selectedDoc !== null && activeDraft !== null && hasDraftChanges(activeDraft, selectedDoc);

  const persistStandards = async (
    nextStandards: ReadonlyArray<ProjectStandardDoc>,
    successTitle: string,
    options?: {
      readonly nextSelectedId?: string | null;
      readonly clearDraftKey?: string | null;
      readonly clearCreate?: boolean;
      readonly nextViewMode?: EditorMode;
      readonly ensureCategoryVisible?: ProjectStandardCategory;
    },
  ): Promise<boolean> => {
    setSaving(true);
    const res = await updateProjectPlanning({
      environmentId,
      input: {
        projectId: project.id,
        standards: [...nextStandards],
      },
    });
    setSaving(false);

    if (res._tag === "Success") {
      if (options?.clearDraftKey) {
        const keyToClear = options.clearDraftKey;
        setDraftsByKey((prev) => {
          const next = { ...prev };
          delete next[keyToClear];
          return next;
        });
      }
      if (options?.clearCreate) {
        setPendingCreate(null);
      }
      if (
        options?.ensureCategoryVisible &&
        activeCategory !== "all" &&
        activeCategory !== options.ensureCategoryVisible
      ) {
        setActiveCategory("all");
      }
      if (options?.nextSelectedId !== undefined) {
        setSelectedDocId(options.nextSelectedId);
      }
      if (options?.nextViewMode) {
        setViewMode(options.nextViewMode);
      }
      setNewUrlInput("");
      setUrlError(null);
      toastManager.add({ title: successTitle, type: "success" });
      onRefresh();
      return true;
    }

    toastManager.add({
      title: formatCockpitCommandError(res, gt("Failed to save project standards.")),
      type: "error",
    });
    return false;
  };

  const updateActiveDraft = (updater: (current: StandardDocDraft) => StandardDocDraft) => {
    if (isCreating && activeCreateDraft) {
      setPendingCreate({
        projectId: project.id,
        draft: updater(activeCreateDraft),
      });
      return;
    }
    if (!selectedDoc || !draftKey) return;
    setDraftsByKey((prev) => {
      const base = prev[draftKey] ?? docToDraft(selectedDoc);
      return { ...prev, [draftKey]: updater(base) };
    });
  };

  const handleStartCreate = (preferredCategory?: ProjectStandardCategory) => {
    const initialCategory: ProjectStandardCategory =
      preferredCategory ?? (activeCategory === "all" ? "prd" : activeCategory);
    if (!activeCreateDraft) {
      setPendingCreate({
        projectId: project.id,
        draft: {
          category: initialCategory,
          title: "",
          summary: "",
          contentMarkdown: "",
          referenceUrls: [],
          injectIntoAi: true,
        },
      });
    } else if (preferredCategory && activeCreateDraft.title.trim().length === 0) {
      setPendingCreate({
        projectId: project.id,
        draft: { ...activeCreateDraft, category: preferredCategory },
      });
    }
    setSelectedDocId(NEW_DRAFT_SENTINEL);
    setViewMode("edit");
    setNewUrlInput("");
    setUrlError(null);
  };

  const handleCancelCreate = () => {
    setPendingCreate(null);
    setSelectedDocId(filteredStandards[0]?.id ?? null);
    setNewUrlInput("");
    setUrlError(null);
  };

  const handleDiscardEdits = () => {
    if (!draftKey) return;
    setDraftsByKey((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    setNewUrlInput("");
    setUrlError(null);
  };

  const handleInstallStarterPack = async () => {
    const nowIso = new Date().toISOString();
    const trimmedAuthor = authorName?.trim() ?? "";
    const starterDocs = createStarterProjectStandards(locale).map((doc) => ({
      ...doc,
      updatedAt: doc.updatedAt ?? nowIso,
      ...(doc.updatedBy
        ? { updatedBy: doc.updatedBy }
        : trimmedAuthor
          ? { updatedBy: trimmedAuthor }
          : {}),
    }));
    await persistStandards(starterDocs, gt("Starter PRD & UI design rules installed"), {
      nextSelectedId: starterDocs[0]?.id ?? null,
      nextViewMode: "preview",
    });
  };

  const handleSaveActiveDraft = async () => {
    if (!activeDraft) return;
    const trimmedTitle = activeDraft.title.trim();
    const trimmedContent = activeDraft.contentMarkdown.trim();
    if (!trimmedTitle || !trimmedContent) {
      toastManager.add({
        title: gt("Enter both a title and specification content before saving."),
        type: "warning",
      });
      return;
    }

    const trimmedSummary = activeDraft.summary.trim();
    const trimmedAuthor = authorName?.trim() ?? "";
    const sanitizedUrls = activeDraft.referenceUrls.filter((url) => url.trim().length > 0);
    const nowIso = new Date().toISOString();

    if (isCreating) {
      const createdDoc: ProjectStandardDoc = {
        id: createStandardId(activeDraft.category),
        category: activeDraft.category,
        title: trimmedTitle,
        ...(trimmedSummary ? { summary: trimmedSummary } : {}),
        contentMarkdown: activeDraft.contentMarkdown,
        ...(sanitizedUrls.length > 0 ? { referenceUrls: sanitizedUrls } : {}),
        injectIntoAi: activeDraft.injectIntoAi,
        updatedAt: nowIso,
        ...(trimmedAuthor ? { updatedBy: trimmedAuthor } : {}),
      };
      await persistStandards([...standards, createdDoc], gt("Standard saved to project hub"), {
        nextSelectedId: createdDoc.id,
        clearCreate: true,
        ensureCategoryVisible: createdDoc.category,
      });
      return;
    }

    if (!selectedDoc || !draftKey) return;
    const updatedDoc: ProjectStandardDoc = {
      id: selectedDoc.id,
      category: activeDraft.category,
      title: trimmedTitle,
      ...(trimmedSummary ? { summary: trimmedSummary } : {}),
      contentMarkdown: activeDraft.contentMarkdown,
      ...(sanitizedUrls.length > 0 ? { referenceUrls: sanitizedUrls } : {}),
      injectIntoAi: activeDraft.injectIntoAi,
      updatedAt: nowIso,
      ...(trimmedAuthor
        ? { updatedBy: trimmedAuthor }
        : selectedDoc.updatedBy
          ? { updatedBy: selectedDoc.updatedBy }
          : {}),
    };
    const nextStandards = standards.map((doc) => (doc.id === selectedDoc.id ? updatedDoc : doc));
    await persistStandards(nextStandards, gt("Standard updated"), {
      nextSelectedId: updatedDoc.id,
      clearDraftKey: draftKey,
      ensureCategoryVisible: updatedDoc.category,
    });
  };

  const handleToggleInjectIntoAi = async (checked: boolean) => {
    if (isCreating || !selectedDoc || isDirty) {
      updateActiveDraft((current) => ({ ...current, injectIntoAi: checked }));
      return;
    }
    const trimmedAuthor = authorName?.trim() ?? "";
    const nowIso = new Date().toISOString();
    const updatedDoc: ProjectStandardDoc = {
      ...selectedDoc,
      injectIntoAi: checked,
      updatedAt: nowIso,
      ...(trimmedAuthor ? { updatedBy: trimmedAuthor } : {}),
    };
    const nextStandards = standards.map((doc) => (doc.id === selectedDoc.id ? updatedDoc : doc));
    await persistStandards(
      nextStandards,
      checked ? gt("Auto-inject into AI enabled") : gt("Set to reference only"),
    );
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteDoc) return;
    const targetId = pendingDeleteDoc.id;
    const targetKey = `${project.id}:${targetId}`;
    const remaining = standards.filter((doc) => doc.id !== targetId);
    const nextFiltered =
      activeCategory === "all"
        ? remaining
        : remaining.filter((doc) => doc.category === activeCategory);
    const ok = await persistStandards(remaining, gt("Standard removed"), {
      nextSelectedId: nextFiltered[0]?.id ?? null,
      clearDraftKey: targetKey,
    });
    if (ok) {
      setPendingDeleteDoc(null);
    }
  };

  const handleAddReferenceUrl = () => {
    if (!activeDraft) return;
    const safeUrl = normalizeSafeHttpUrl(newUrlInput);
    if (!safeUrl) {
      setUrlError(gt("Enter a valid https:// or http:// URL."));
      return;
    }
    if (activeDraft.referenceUrls.includes(safeUrl)) {
      setUrlError(gt("This reference link is already attached."));
      return;
    }
    updateActiveDraft((current) => ({
      ...current,
      referenceUrls: [...current.referenceUrls, safeUrl],
    }));
    setNewUrlInput("");
    setUrlError(null);
  };

  const handleRemoveReferenceUrl = (urlToRemove: string) => {
    updateActiveDraft((current) => ({
      ...current,
      referenceUrls: current.referenceUrls.filter((url) => url !== urlToRemove),
    }));
  };

  const activeCategoryMeta = activeDraft ? getCategoryMeta(activeDraft.category, gt) : null;
  const activeSlots = activeDraft ? CATEGORY_AI_SLOTS[activeDraft.category] : [];
  const updatedTimestamp = selectedDoc ? formatUpdatedTimestamp(selectedDoc.updatedAt) : null;

  return (
    <div className="space-y-5">
      <CockpitStudioBanner
        actions={
          <>
            <Button
              disabled={saving}
              size="sm"
              variant="default"
              onClick={() => handleStartCreate()}
            >
              <PlusIcon />
              <T>New Standard / Doc</T>
            </Button>
            {standards.length === 0 ? (
              <Button
                disabled={saving}
                size="sm"
                variant="outline"
                onClick={() => void handleInstallStarterPack()}
              >
                <BookOpenCheckIcon />
                <T>Load Starter Rule Pack</T>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={standards.length === 0 ? "ghost-muted" : "outline"}
              onClick={onOpenPromptSettings}
            >
              <CockpitArtifactIcon className="size-3.5" kind="prompt_template" />
              <T>Prompt Templates</T>
            </Button>
          </>
        }
        art="prompt_memory"
        compact
        description={
          <T>
            Enabled PRD rules, UI &amp; Prototype design guidelines, and engineering standards are
            automatically injected into every AI PRD, Prototype, Dev, and PR Audit session across
            the team.
          </T>
        }
        eyebrow={
          <span className="inline-flex items-center gap-1.5">
            <CockpitArtifactIcon className="size-3.5 text-primary" kind="governance" />
            <T>Design Rules &amp; Documentation Hub</T>
          </span>
        }
        meta={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border/55 bg-background/75 px-2 py-0.5 text-2xs font-medium text-foreground">
              <CockpitStatusDot
                ring={activeAiCount > 0}
                tone={activeAiCount > 0 ? "success" : "neutral"}
              />
              <span className="tabular-nums">
                {gt(
                  "{count, plural, one {{count} active standard injected into AI} other {{count} active standards injected into AI}}",
                  { count: activeAiCount },
                )}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border/55 bg-background/75 px-2 py-0.5 text-2xs text-muted-foreground tabular-nums">
              <T>
                PRD: <Var>{countByCategory.prd}</Var>
              </T>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border/55 bg-background/75 px-2 py-0.5 text-2xs text-muted-foreground tabular-nums">
              <T>
                UI / Prototype: <Var>{countByCategory.ui_prototype}</Var>
              </T>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border/55 bg-background/75 px-2 py-0.5 text-2xs text-muted-foreground tabular-nums">
              <T>
                Engineering: <Var>{countByCategory.engineering}</Var>
              </T>
            </span>
          </>
        }
        title={
          <T>
            <Var>{project.name}</Var> Standards &amp; Specs
          </T>
        }
      />

      <div
        aria-label={gt("Standard categories")}
        className="flex flex-wrap items-center gap-2"
        role="tablist"
      >
        <button
          aria-selected={activeCategory === "all"}
          className={cn(
            "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            activeCategory === "all"
              ? "border-border bg-accent/80 font-medium text-foreground shadow-2xs"
              : "border-border/50 bg-card/55 text-muted-foreground hover:bg-muted/40 hover:text-foreground",
          )}
          role="tab"
          type="button"
          onClick={() => setActiveCategory("all")}
        >
          <CockpitIconBadge size="sm" tone={activeCategory === "all" ? "primary" : "neutral"}>
            <LayersIcon />
          </CockpitIconBadge>
          <span>
            <T>All</T>
          </span>
          <span className="font-mono text-2xs tabular-nums opacity-70">{standards.length}</span>
        </button>

        {STANDARD_CATEGORIES.map((category) => {
          const meta = getCategoryMeta(category, gt);
          const count = countByCategory[category];
          const active = activeCategory === category;
          return (
            <button
              key={category}
              aria-selected={active}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                active
                  ? "border-border bg-accent/80 font-medium text-foreground shadow-2xs"
                  : "border-border/50 bg-card/55 text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
              role="tab"
              type="button"
              onClick={() => setActiveCategory(category)}
            >
              <CockpitIconBadge size="sm" tone={meta.tone}>
                <CategoryArtIcon category={category} />
              </CockpitIconBadge>
              <span>{meta.label}</span>
              <span className="font-mono text-2xs tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {standards.length === 0 && activeCreateDraft === null ? (
        <CockpitSurface variant="grouped">
          <Empty>
            <EmptyMedia>
              <CockpitIllustration kind="empty_prompts" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                <T>No PRD rules or UI design standards yet</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Install the starter pack to bootstrap PRD specs, UI &amp; Prototype design rules,
                  and engineering standards. U3 Code injects active rules into every AI session
                  automatically.
                </T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  disabled={saving}
                  size="sm"
                  variant="default"
                  onClick={() => void handleInstallStarterPack()}
                >
                  <BookOpenCheckIcon />
                  <T>Install Starter PRD &amp; UI Design Rules</T>
                </Button>
                <Button
                  disabled={saving}
                  size="sm"
                  variant="outline"
                  onClick={() => handleStartCreate()}
                >
                  <PlusIcon />
                  <T>Create Custom Standard</T>
                </Button>
              </div>
            </EmptyContent>
          </Empty>
        </CockpitSurface>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <CockpitSurface className="overflow-hidden" variant="grouped">
            <div className="flex items-center justify-between border-b border-border/45 bg-muted/15 px-3.5 py-2.5 text-2xs font-medium text-muted-foreground">
              <span>
                {activeCategory === "all" ? (
                  <T>Project Standards &amp; Docs</T>
                ) : (
                  getCategoryMeta(activeCategory, gt).label
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono tabular-nums text-muted-foreground/70">
                  {filteredStandards.length}
                </span>
                <Button
                  aria-label={gt("New Standard / Doc")}
                  disabled={saving}
                  size="icon-xs"
                  variant="ghost-muted"
                  onClick={() => handleStartCreate()}
                >
                  <PlusIcon />
                </Button>
              </div>
            </div>

            <div className="space-y-1 p-1.5">
              {activeCreateDraft ? (
                <button
                  aria-current={isCreating ? "true" : undefined}
                  className={cn(
                    "relative flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    isCreating
                      ? "bg-accent/70 text-foreground shadow-2xs"
                      : "text-muted-foreground hover:bg-muted/35 hover:text-foreground",
                  )}
                  type="button"
                  onClick={() => {
                    setSelectedDocId(NEW_DRAFT_SENTINEL);
                    setViewMode("edit");
                  }}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "absolute inset-y-1.5 left-0.5 w-0.5 rounded-full transition-opacity",
                      isCreating ? "bg-primary opacity-100" : "opacity-0",
                    )}
                  />
                  <CockpitIconBadge
                    className="mt-0.5"
                    size="sm"
                    tone={getCategoryMeta(activeCreateDraft.category, gt).tone}
                  >
                    <CategoryArtIcon category={activeCreateDraft.category} />
                  </CockpitIconBadge>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {activeCreateDraft.title.trim() || gt("Untitled Standard Draft")}
                    </div>
                    <div className="flex items-center gap-1.5 text-2xs text-warning-foreground">
                      <CockpitStatusDot tone="warning" />
                      <span>
                        <T>Unsaved draft</T>
                      </span>
                    </div>
                  </div>
                </button>
              ) : null}

              {filteredStandards.length === 0 && !activeCreateDraft ? (
                <div className="space-y-3 px-3 py-6 text-center">
                  <CockpitIllustration className="mx-auto max-w-44" kind="empty_prompts" />
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-foreground">
                      <T>No standards in this category</T>
                    </p>
                    <p className="text-2xs leading-relaxed text-muted-foreground">
                      <T>Create a focused rule document or switch back to All.</T>
                    </p>
                  </div>
                  <Button
                    disabled={saving}
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      handleStartCreate(activeCategory === "all" ? "prd" : activeCategory)
                    }
                  >
                    <PlusIcon />
                    <T>New Standard / Doc</T>
                  </Button>
                </div>
              ) : (
                filteredStandards.map((doc) => {
                  const meta = getCategoryMeta(doc.category, gt);
                  const isSelected = !isCreating && selectedDoc?.id === doc.id;
                  const docDraftKey = `${project.id}:${doc.id}`;
                  const pendingDocDraft = draftsByKey[docDraftKey];
                  const docHasEdits = pendingDocDraft
                    ? hasDraftChanges(pendingDocDraft, doc)
                    : false;
                  const effectiveInject = pendingDocDraft
                    ? pendingDocDraft.injectIntoAi
                    : doc.injectIntoAi;
                  const displaySummary = pendingDocDraft
                    ? pendingDocDraft.summary.trim()
                    : (doc.summary ?? "").trim();

                  return (
                    <button
                      key={doc.id}
                      aria-current={isSelected ? "true" : undefined}
                      className={cn(
                        "relative flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        isSelected
                          ? "bg-accent/70 text-foreground shadow-2xs"
                          : "text-muted-foreground hover:bg-muted/35 hover:text-foreground",
                      )}
                      type="button"
                      onClick={() => {
                        setSelectedDocId(doc.id);
                        setNewUrlInput("");
                        setUrlError(null);
                      }}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-1.5 left-0.5 w-0.5 rounded-full transition-opacity",
                          isSelected ? "bg-primary opacity-100" : "opacity-0",
                        )}
                      />
                      <CockpitIconBadge className="mt-0.5" size="sm" tone={meta.tone}>
                        <CategoryArtIcon category={doc.category} />
                      </CockpitIconBadge>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate text-xs font-medium text-foreground">
                          {pendingDocDraft?.title.trim() || doc.title}
                        </div>
                        {displaySummary ? (
                          <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                            {displaySummary}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-2xs">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5",
                              effectiveInject
                                ? "font-medium text-success-foreground"
                                : "text-muted-foreground",
                            )}
                          >
                            <CockpitStatusDot
                              ring={effectiveInject}
                              tone={effectiveInject ? "success" : "neutral"}
                            />
                            {effectiveInject ? <T>AI Active</T> : <T>Reference only</T>}
                          </span>
                          {docHasEdits ? (
                            <span className="inline-flex items-center gap-1 text-warning-foreground">
                              <CockpitStatusDot tone="warning" />
                              <T>Modified</T>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </CockpitSurface>

          <CockpitSurface divided variant="grouped">
            {activeDraft && activeCategoryMeta ? (
              <>
                <CockpitSurfaceRow className="flex flex-wrap items-start justify-between gap-3 bg-linear-to-b from-muted/20 to-transparent">
                  <div className="flex min-w-0 items-start gap-3">
                    <CockpitIconBadge size="lg" tone={activeCategoryMeta.tone}>
                      <CategoryArtIcon category={activeDraft.category} />
                    </CockpitIconBadge>
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-48">
                          <Select
                            value={activeDraft.category}
                            onValueChange={(value) => {
                              if (
                                value === "prd" ||
                                value === "ui_prototype" ||
                                value === "engineering" ||
                                value === "general"
                              ) {
                                updateActiveDraft((current) => ({ ...current, category: value }));
                              }
                            }}
                          >
                            <SelectTrigger aria-label={gt("Document category")} size="compact">
                              <SelectValue>
                                <span className="inline-flex items-center gap-1.5">
                                  <span>{activeCategoryMeta.shortLabel}</span>
                                </span>
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {STANDARD_CATEGORIES.map((category) => {
                                const meta = getCategoryMeta(category, gt);
                                return (
                                  <SelectItem key={category} value={category}>
                                    <span className="inline-flex items-center gap-2">
                                      <CategoryArtIcon category={category} />
                                      <span>{meta.shortLabel}</span>
                                    </span>
                                  </SelectItem>
                                );
                              })}
                            </SelectPopup>
                          </Select>
                        </div>

                        {isCreating ? (
                          <Badge size="sm" variant="info">
                            <T>New Standard</T>
                          </Badge>
                        ) : isDirty ? (
                          <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-warning-foreground">
                            <CockpitStatusDot tone="warning" />
                            <T>Unsaved changes</T>
                          </span>
                        ) : (
                          <Badge size="sm" variant="secondary">
                            <T>Synced</T>
                          </Badge>
                        )}
                      </div>

                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {activeCategoryMeta.description}
                      </p>

                      {updatedTimestamp ? (
                        <div className="text-2xs text-muted-foreground/80 tabular-nums">
                          {selectedDoc?.updatedBy ? (
                            <T>
                              Updated <Var>{updatedTimestamp}</Var> by{" "}
                              <Var>{selectedDoc.updatedBy}</Var>
                            </T>
                          ) : (
                            <T>
                              Updated <Var>{updatedTimestamp}</Var>
                            </T>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <ToggleGroup
                      aria-label={gt("Document view mode")}
                      size="segmented"
                      value={[viewMode]}
                      variant="segmented"
                      onValueChange={(next) => {
                        const value = next[0];
                        if (value === "edit" || value === "preview") {
                          setViewMode(value);
                        }
                      }}
                    >
                      <Toggle value="edit">
                        <PencilIcon />
                        <T>Edit</T>
                      </Toggle>
                      <Toggle value="preview">
                        <EyeIcon />
                        <T>Preview</T>
                      </Toggle>
                    </ToggleGroup>

                    {isCreating ? (
                      <>
                        <Button
                          disabled={saving}
                          size="xs"
                          variant="ghost-muted"
                          onClick={handleCancelCreate}
                        >
                          <XIcon />
                          <T>Cancel</T>
                        </Button>
                        <Button
                          disabled={
                            saving ||
                            !activeDraft.title.trim() ||
                            !activeDraft.contentMarkdown.trim()
                          }
                          size="xs"
                          variant="default"
                          onClick={() => void handleSaveActiveDraft()}
                        >
                          <SaveIcon />
                          {saving ? <T>Saving...</T> : <T>Create Standard</T>}
                        </Button>
                      </>
                    ) : (
                      <>
                        {isDirty ? (
                          <Button
                            disabled={saving}
                            size="xs"
                            variant="ghost-muted"
                            onClick={handleDiscardEdits}
                          >
                            <RotateCcwIcon />
                            <T>Discard</T>
                          </Button>
                        ) : null}
                        {selectedDoc ? (
                          <Button
                            disabled={saving}
                            size="xs"
                            variant="ghost-destructive"
                            onClick={() => setPendingDeleteDoc(selectedDoc)}
                          >
                            <Trash2Icon />
                            <T>Delete</T>
                          </Button>
                        ) : null}
                        <Button
                          disabled={
                            saving ||
                            !isDirty ||
                            !activeDraft.title.trim() ||
                            !activeDraft.contentMarkdown.trim()
                          }
                          size="xs"
                          variant="default"
                          onClick={() => void handleSaveActiveDraft()}
                        >
                          <SaveIcon />
                          {saving ? <T>Saving...</T> : <T>Save</T>}
                        </Button>
                      </>
                    )}
                  </div>
                </CockpitSurfaceRow>

                <CockpitSurfaceRow className="space-y-3.5">
                  {viewMode === "edit" ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <CockpitFieldLabel htmlFor="standard-doc-title">
                          <T>Title</T>
                        </CockpitFieldLabel>
                        <Input
                          id="standard-doc-title"
                          placeholder={gt("e.g. UI & Interactive Prototype Design Guidelines")}
                          value={activeDraft.title}
                          onChange={(event) =>
                            updateActiveDraft((current) => ({
                              ...current,
                              title: event.target.value,
                            }))
                          }
                        />
                      </div>
                      <div>
                        <CockpitFieldLabel htmlFor="standard-doc-summary">
                          <T>Summary</T>
                        </CockpitFieldLabel>
                        <Input
                          id="standard-doc-summary"
                          placeholder={gt("Concise one-line takeaway shown in the standards list")}
                          value={activeDraft.summary}
                          onChange={(event) =>
                            updateActiveDraft((current) => ({
                              ...current,
                              summary: event.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold tracking-tight text-foreground">
                        {activeDraft.title.trim() || gt("Untitled Standard")}
                      </h3>
                      {activeDraft.summary.trim() ? (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {activeDraft.summary.trim()}
                        </p>
                      ) : null}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/55 bg-muted/18 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <Switch
                        aria-label={gt("Auto-inject into AI prompts")}
                        checked={activeDraft.injectIntoAi}
                        disabled={saving}
                        size="sm"
                        onCheckedChange={(checked) => void handleToggleInjectIntoAi(checked)}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-foreground">
                            <T>Auto-inject into AI prompts</T>
                          </span>
                          {activeDraft.injectIntoAi ? (
                            <Badge size="sm" variant="success">
                              <T>AI Active</T>
                            </Badge>
                          ) : (
                            <Badge size="sm" variant="secondary">
                              <T>Reference Only</T>
                            </Badge>
                          )}
                        </div>
                        <p className="text-2xs leading-relaxed text-muted-foreground">
                          {activeDraft.injectIntoAi ? (
                            <T>Automatically attached to matching AI workflow prompts:</T>
                          ) : (
                            <T>
                              Kept in the team hub as human documentation without injecting into AI
                              prompts.
                            </T>
                          )}
                        </p>
                      </div>
                    </div>

                    {activeDraft.injectIntoAi ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {activeSlots.map((slot) => (
                          <Badge key={slot} size="sm" variant="outline">
                            {getAiSlotChipLabel(slot, gt)}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </CockpitSurfaceRow>

                <CockpitSurfaceRow className="space-y-2.5 bg-muted/10" density="compact">
                  <div className="flex items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Link2Icon aria-hidden className="size-3.5 shrink-0 text-primary" />
                      <T>Reference Links (Figma, Storybook, Wiki, Repo Docs)</T>
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground/70">
                      {activeDraft.referenceUrls.length}
                    </span>
                  </div>

                  {activeDraft.referenceUrls.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeDraft.referenceUrls.map((rawUrl) => {
                        const safeUrl = normalizeSafeHttpUrl(rawUrl);
                        return (
                          <span
                            key={rawUrl}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/55 bg-background/85 px-2.5 py-1 text-2xs shadow-2xs"
                          >
                            {safeUrl ? (
                              <a
                                className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground transition-colors hover:text-primary hover:underline"
                                href={safeUrl}
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                <span className="truncate">{formatLinkLabel(safeUrl)}</span>
                                <ExternalLinkIcon
                                  aria-hidden
                                  className="size-3 shrink-0 opacity-65"
                                />
                              </a>
                            ) : (
                              <span className="truncate font-mono text-muted-foreground">
                                {rawUrl}
                              </span>
                            )}
                            {viewMode === "edit" ? (
                              <button
                                aria-label={gt("Remove reference link")}
                                className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                type="button"
                                onClick={() => handleRemoveReferenceUrl(rawUrl)}
                              >
                                <XIcon className="size-3" />
                              </button>
                            ) : null}
                          </span>
                        );
                      })}
                    </div>
                  ) : viewMode === "preview" ? (
                    <p className="text-2xs text-muted-foreground/80">
                      <T>No external design system or repository links attached yet.</T>
                    </p>
                  ) : null}

                  {viewMode === "edit" ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-56 flex-1">
                          <Input
                            aria-label={gt("Add reference URL")}
                            placeholder={gt(
                              "https://figma.com/design/... or https://storybook.example.com",
                            )}
                            size="compact"
                            type="url"
                            value={newUrlInput}
                            onChange={(event) => {
                              setNewUrlInput(event.target.value);
                              if (urlError) setUrlError(null);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                handleAddReferenceUrl();
                              }
                            }}
                          />
                        </div>
                        <Button
                          disabled={!newUrlInput.trim()}
                          size="xs"
                          variant="outline"
                          onClick={handleAddReferenceUrl}
                        >
                          <PlusIcon />
                          <T>Add Link</T>
                        </Button>
                      </div>
                      {urlError ? (
                        <CockpitInlineAlert tone="warning">{urlError}</CockpitInlineAlert>
                      ) : null}
                    </div>
                  ) : null}
                </CockpitSurfaceRow>

                <CockpitSurfaceRow className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                    <span>
                      {viewMode === "edit" ? (
                        <T>Rule &amp; Standard Specification (Markdown)</T>
                      ) : (
                        <T>Formatted Specification Preview</T>
                      )}
                    </span>
                    {viewMode === "edit" ? (
                      <span className="text-muted-foreground/75">
                        <T>Supports headings, bullet checklists, bold text, code, and links</T>
                      </span>
                    ) : null}
                  </div>

                  {viewMode === "edit" ? (
                    <Textarea
                      aria-label={gt("Rule and standard Markdown specification")}
                      placeholder={gt(
                        "## Design & Delivery Rules\n- Define clear acceptance criteria before coding...\n- Always use semantic theme tokens for light & dark modes...",
                      )}
                      rows={12}
                      value={activeDraft.contentMarkdown}
                      onChange={(event) =>
                        updateActiveDraft((current) => ({
                          ...current,
                          contentMarkdown: event.target.value,
                        }))
                      }
                    />
                  ) : (
                    <StandardMarkdownPreview markdown={activeDraft.contentMarkdown} />
                  )}
                </CockpitSurfaceRow>
              </>
            ) : (
              <div className="p-8">
                <Empty>
                  <EmptyMedia>
                    <CockpitIllustration kind="empty_prompts" />
                  </EmptyMedia>
                  <EmptyHeader>
                    <EmptyTitle>
                      <T>Select or create a standard</T>
                    </EmptyTitle>
                    <EmptyDescription>
                      <T>
                        Choose a document from the left rail, switch categories, or author a new PRD
                        or UI design rule for your team.
                      </T>
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      disabled={saving}
                      size="sm"
                      variant="default"
                      onClick={() =>
                        handleStartCreate(activeCategory === "all" ? "prd" : activeCategory)
                      }
                    >
                      <PlusIcon />
                      <T>New Standard / Doc</T>
                    </Button>
                  </EmptyContent>
                </Empty>
              </div>
            )}
          </CockpitSurface>
        </div>
      )}

      <Dialog
        open={pendingDeleteDoc !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteDoc(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>Delete standard document?</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Remove <Var>{pendingDeleteDoc?.title ?? ""}</Var> from <Var>{project.name}</Var>.
                Active AI prompts will immediately stop receiving this rule.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button size="sm" variant="outline" />}>
              <T>Cancel</T>
            </DialogClose>
            <Button
              disabled={saving}
              size="sm"
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
            >
              <Trash2Icon />
              {saving ? <T>Deleting...</T> : <T>Delete Standard</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
