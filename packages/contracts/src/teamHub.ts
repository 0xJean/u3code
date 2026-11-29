import * as Schema from "effect/Schema";
import {
  AgileHorizon,
  AssigneeType,
  ChangeRequestAudit,
  ChecklistItem,
  CockpitDigest,
  CockpitOverview,
  CockpitPromptSlot,
  CycleStatus,
  DigestTriggerType,
  ForgeKind,
  GateApproval,
  GateApprovalStatus,
  HubAuthMe,
  HubPluginsListResponse,
  HubUser,
  HubWsEvent,
  MilestoneStatus,
  MilestoneTone,
  NotificationChannelSummary,
  NotificationEventKind,
  NotificationHandles,
  NotifierDriverKind,
  Project,
  ProjectCycle,
  ProjectDirective,
  ProjectMemory,
  ProjectMilestone,
  ProjectRepo,
  ProjectStandardCategory,
  ProjectStandardDoc,
  ProjectUpdateEntry,
  ProjectUpdateHealth,
  Pulse,
  PulseCreateInput,
  PulseDraft,
  ReleaseCard,
  ReleaseStatus,
  RepoPolicy,
  TeamBoardAuthorType,
  TeamBoardListResponse,
  TeamBoardMessage,
  TeamBoardMessageKind,
  WorkHealth,
  WorkItem,
  WorkItemDetail,
  WorkItemPriority,
  WorkItemType,
  WorkspaceMember,
} from "@u3code/hub-contracts";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export class TeamHubError extends Schema.TaggedError<TeamHubError>()("TeamHubError", {
  message: Schema.String,
  statusCode: Schema.optional(Schema.Int),
}) {}

export const TeamHubStatusResult = Schema.Struct({
  connected: Schema.Boolean,
  hubUrl: Schema.NullOr(Schema.String),
  me: Schema.NullOr(HubAuthMe),
});
export type TeamHubStatusResult = typeof TeamHubStatusResult.Type;

export const TeamHubConnectLocalInput = Schema.Struct({
  hubUrl: TrimmedNonEmptyString,
  username: TrimmedNonEmptyString,
  displayName: Schema.optional(TrimmedNonEmptyString),
});
export type TeamHubConnectLocalInput = typeof TeamHubConnectLocalInput.Type;

export const TeamHubConnectTokensInput = Schema.Struct({
  hubUrl: TrimmedNonEmptyString,
  accessToken: TrimmedNonEmptyString,
  refreshToken: TrimmedNonEmptyString,
});
export type TeamHubConnectTokensInput = typeof TeamHubConnectTokensInput.Type;

export const TeamHubOverviewInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TeamHubOverviewInput = typeof TeamHubOverviewInput.Type;

export const TeamHubReviewQueueInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  bucket: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
});
export type TeamHubReviewQueueInput = typeof TeamHubReviewQueueInput.Type;

export const TeamHubReviewQueueResult = Schema.Struct({
  items: Schema.Array(ChangeRequestAudit),
  grouped: Schema.Record(Schema.String, Schema.Array(ChangeRequestAudit)),
});
export type TeamHubReviewQueueResult = typeof TeamHubReviewQueueResult.Type;

export const TeamHubDigestsInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
});
export type TeamHubDigestsInput = typeof TeamHubDigestsInput.Type;

export const TeamHubDigestsResult = Schema.Struct({
  digests: Schema.Array(CockpitDigest),
});
export type TeamHubDigestsResult = typeof TeamHubDigestsResult.Type;

export const TeamHubGenerateDigestInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  triggerType: Schema.optional(DigestTriggerType),
  periodHours: Schema.optional(Schema.Int),
});
export type TeamHubGenerateDigestInput = typeof TeamHubGenerateDigestInput.Type;

export const TeamHubGenerateDigestResult = Schema.Struct({
  digest: CockpitDigest,
  updatedMemory: Schema.NullOr(ProjectMemory),
});
export type TeamHubGenerateDigestResult = typeof TeamHubGenerateDigestResult.Type;

export const TeamHubMemoryInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
});
export type TeamHubMemoryInput = typeof TeamHubMemoryInput.Type;

export const TeamHubMemoryResult = Schema.Struct({
  memory: Schema.NullOr(ProjectMemory),
});
export type TeamHubMemoryResult = typeof TeamHubMemoryResult.Type;

export const TeamHubUpdateDirectivesInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  directives: Schema.Array(ProjectDirective),
});
export type TeamHubUpdateDirectivesInput = typeof TeamHubUpdateDirectivesInput.Type;

export const TeamHubCreateWorkItemInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  itemType: Schema.optional(WorkItemType),
  priority: Schema.optional(WorkItemPriority),
  stage: Schema.optional(Schema.String),
  specMarkdown: Schema.optional(Schema.String),
  specUrl: Schema.optional(Schema.NullOr(Schema.String)),
  previewUrls: Schema.optional(Schema.Array(Schema.String)),
  checklistItems: Schema.optional(Schema.Array(ChecklistItem)),
  attributes: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  assigneeType: Schema.optional(AssigneeType),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeRunnerId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TeamHubCreateWorkItemInput = typeof TeamHubCreateWorkItemInput.Type;

export const TeamHubWorkItemResult = Schema.Struct({
  workItem: WorkItem,
});
export type TeamHubWorkItemResult = typeof TeamHubWorkItemResult.Type;

export const TeamHubUpdateWorkItemInput = Schema.Struct({
  workItemId: TrimmedNonEmptyString,
  title: Schema.optional(TrimmedNonEmptyString),
  stage: Schema.optional(Schema.String),
  health: Schema.optional(WorkHealth),
  specMarkdown: Schema.optional(Schema.String),
  specUrl: Schema.optional(Schema.NullOr(Schema.String)),
  previewUrls: Schema.optional(Schema.Array(Schema.String)),
  checklistItems: Schema.optional(Schema.Array(ChecklistItem)),
  attributes: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  assigneeType: Schema.optional(AssigneeType),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeRunnerId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TeamHubUpdateWorkItemInput = typeof TeamHubUpdateWorkItemInput.Type;

export const TeamHubApproveGateInput = Schema.Struct({
  targetType: Schema.Literals(["work_item", "release"]),
  targetId: TrimmedNonEmptyString,
  gateKey: TrimmedNonEmptyString,
  status: GateApprovalStatus,
  note: Schema.optional(Schema.String),
});
export type TeamHubApproveGateInput = typeof TeamHubApproveGateInput.Type;

export const TeamHubApproveGateResult = Schema.Struct({
  approval: GateApproval,
});
export type TeamHubApproveGateResult = typeof TeamHubApproveGateResult.Type;

export const TeamHubPublishPulseInput = Schema.Struct({
  workItemId: TrimmedNonEmptyString,
  pulse: PulseCreateInput,
});
export type TeamHubPublishPulseInput = typeof TeamHubPublishPulseInput.Type;

export const TeamHubPublishPulseResult = Schema.Struct({
  pulse: Pulse,
});
export type TeamHubPublishPulseResult = typeof TeamHubPublishPulseResult.Type;

export const TeamHubExtractPulseDraftInput = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.String,
  branchName: Schema.optional(Schema.NullOr(Schema.String)),
  recentExcerpts: Schema.optional(Schema.Array(Schema.String)),
});
export type TeamHubExtractPulseDraftInput = typeof TeamHubExtractPulseDraftInput.Type;

export const TeamHubCreateWorkspaceInput = Schema.Struct({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type TeamHubCreateWorkspaceInput = typeof TeamHubCreateWorkspaceInput.Type;

export const TeamHubCreateWorkspaceResult = Schema.Struct({
  workspace: Schema.Struct({
    id: Schema.String,
    slug: Schema.String,
    name: Schema.String,
    createdAt: Schema.String,
  }),
});
export type TeamHubCreateWorkspaceResult = typeof TeamHubCreateWorkspaceResult.Type;

export const TeamHubCreateProjectInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  preset: Schema.optional(TrimmedNonEmptyString),
});
export type TeamHubCreateProjectInput = typeof TeamHubCreateProjectInput.Type;

export const TeamHubCreateProjectResult = Schema.Struct({
  project: Project,
});
export type TeamHubCreateProjectResult = typeof TeamHubCreateProjectResult.Type;

export const TeamHubUpdateProjectPromptsInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  promptTemplates: Schema.Record(Schema.String, Schema.String),
});
export type TeamHubUpdateProjectPromptsInput = typeof TeamHubUpdateProjectPromptsInput.Type;

export const TeamHubUpdateProjectPromptsResult = Schema.Struct({
  project: Project,
});
export type TeamHubUpdateProjectPromptsResult = typeof TeamHubUpdateProjectPromptsResult.Type;

export const TeamHubUpdateProjectPlanningInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  cycles: Schema.optional(Schema.Array(ProjectCycle)),
  milestones: Schema.optional(Schema.Array(ProjectMilestone)),
  standards: Schema.optional(Schema.Array(ProjectStandardDoc)),
  projectUpdates: Schema.optional(Schema.Array(ProjectUpdateEntry)),
});
export type TeamHubUpdateProjectPlanningInput = typeof TeamHubUpdateProjectPlanningInput.Type;

export const TeamHubUpdateProjectPlanningResult = Schema.Struct({
  project: Project,
});
export type TeamHubUpdateProjectPlanningResult = typeof TeamHubUpdateProjectPlanningResult.Type;

export const TeamHubAddProjectRepoInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  forgeKind: Schema.optional(ForgeKind),
  repoFullName: TrimmedNonEmptyString,
  tags: Schema.optional(Schema.Array(Schema.String)),
  repoPolicy: Schema.optional(RepoPolicy),
});
export type TeamHubAddProjectRepoInput = typeof TeamHubAddProjectRepoInput.Type;

export const TeamHubAddProjectRepoResult = Schema.Struct({
  repo: ProjectRepo,
});
export type TeamHubAddProjectRepoResult = typeof TeamHubAddProjectRepoResult.Type;

export const TeamHubListNotificationChannelsInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
});
export type TeamHubListNotificationChannelsInput = typeof TeamHubListNotificationChannelsInput.Type;

export const TeamHubListNotificationChannelsResult = Schema.Struct({
  channels: Schema.Array(NotificationChannelSummary),
});
export type TeamHubListNotificationChannelsResult =
  typeof TeamHubListNotificationChannelsResult.Type;

export const TeamHubCreateNotificationChannelInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  driver: NotifierDriverKind,
  name: TrimmedNonEmptyString,
  events: Schema.optional(Schema.Array(NotificationEventKind)),
  webhookUrl: TrimmedNonEmptyString,
  secret: Schema.optional(Schema.String),
});
export type TeamHubCreateNotificationChannelInput =
  typeof TeamHubCreateNotificationChannelInput.Type;

export const TeamHubCreateNotificationChannelResult = Schema.Struct({
  channel: NotificationChannelSummary,
});
export type TeamHubCreateNotificationChannelResult =
  typeof TeamHubCreateNotificationChannelResult.Type;

export const TeamHubUpdateProfileInput = Schema.Struct({
  displayName: Schema.optional(TrimmedNonEmptyString),
  primaryVcsLogin: Schema.optional(Schema.NullOr(Schema.String)),
  notificationHandles: Schema.optional(NotificationHandles),
});
export type TeamHubUpdateProfileInput = typeof TeamHubUpdateProfileInput.Type;

export const TeamHubUpdateProfileResult = Schema.Struct({
  user: HubUser,
});
export type TeamHubUpdateProfileResult = typeof TeamHubUpdateProfileResult.Type;

export const TeamHubListMembersInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
});
export type TeamHubListMembersInput = typeof TeamHubListMembersInput.Type;

export const TeamHubListMembersResult = Schema.Struct({
  members: Schema.Array(WorkspaceMember),
});
export type TeamHubListMembersResult = typeof TeamHubListMembersResult.Type;

export const TeamHubUpdateMemberRolesInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  userId: TrimmedNonEmptyString,
  roles: Schema.Array(TrimmedNonEmptyString),
});
export type TeamHubUpdateMemberRolesInput = typeof TeamHubUpdateMemberRolesInput.Type;

export const TeamHubUpdateMemberRolesResult = Schema.Struct({
  workspaceId: Schema.String,
  userId: Schema.String,
  roles: Schema.Array(Schema.String),
});
export type TeamHubUpdateMemberRolesResult = typeof TeamHubUpdateMemberRolesResult.Type;

export const TeamHubListReleasesInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
});
export type TeamHubListReleasesInput = typeof TeamHubListReleasesInput.Type;

export const TeamHubListReleasesResult = Schema.Struct({
  releases: Schema.Array(ReleaseCard),
});
export type TeamHubListReleasesResult = typeof TeamHubListReleasesResult.Type;

export const TeamHubCreateReleaseInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  versionLabel: TrimmedNonEmptyString,
  repoSnapshots: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  rollbackPlan: Schema.optional(Schema.String),
  releaseNotesMd: Schema.optional(Schema.String),
  workItemIds: Schema.optional(Schema.Array(Schema.String)),
});
export type TeamHubCreateReleaseInput = typeof TeamHubCreateReleaseInput.Type;

export const TeamHubUpdateReleaseInput = Schema.Struct({
  releaseId: TrimmedNonEmptyString,
  status: Schema.optional(ReleaseStatus),
  repoSnapshots: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  rollbackPlan: Schema.optional(Schema.String),
  releaseNotesMd: Schema.optional(Schema.String),
});
export type TeamHubUpdateReleaseInput = typeof TeamHubUpdateReleaseInput.Type;

export const TeamHubReleaseResult = Schema.Struct({
  release: ReleaseCard,
});
export type TeamHubReleaseResult = typeof TeamHubReleaseResult.Type;

export const TeamHubSubscribeEventsInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
});
export type TeamHubSubscribeEventsInput = typeof TeamHubSubscribeEventsInput.Type;

export const TeamHubAddMemberInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  identifier: TrimmedNonEmptyString,
  roles: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type TeamHubAddMemberInput = typeof TeamHubAddMemberInput.Type;

export const TeamHubAddMemberResult = Schema.Struct({
  member: WorkspaceMember,
});
export type TeamHubAddMemberResult = typeof TeamHubAddMemberResult.Type;

export const TeamHubDeleteProjectRepoInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  repoId: TrimmedNonEmptyString,
});
export type TeamHubDeleteProjectRepoInput = typeof TeamHubDeleteProjectRepoInput.Type;

export const TeamHubToggleNotificationChannelInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  channelId: TrimmedNonEmptyString,
  isEnabled: Schema.Boolean,
});
export type TeamHubToggleNotificationChannelInput =
  typeof TeamHubToggleNotificationChannelInput.Type;

export const TeamHubDeleteNotificationChannelInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  channelId: TrimmedNonEmptyString,
});
export type TeamHubDeleteNotificationChannelInput =
  typeof TeamHubDeleteNotificationChannelInput.Type;

export const TeamHubWorkItemDetailInput = Schema.Struct({
  workItemId: TrimmedNonEmptyString,
});
export type TeamHubWorkItemDetailInput = typeof TeamHubWorkItemDetailInput.Type;

export const TeamHubLinkChangeRequestInput = Schema.Struct({
  changeRequestId: TrimmedNonEmptyString,
  workItemId: Schema.NullOr(TrimmedNonEmptyString),
});
export type TeamHubLinkChangeRequestInput = typeof TeamHubLinkChangeRequestInput.Type;

export const TeamHubLinkChangeRequestResult = Schema.Struct({
  changeRequest: ChangeRequestAudit,
});
export type TeamHubLinkChangeRequestResult = typeof TeamHubLinkChangeRequestResult.Type;

export const TeamHubListPluginsResult = HubPluginsListResponse;
export type TeamHubListPluginsResult = typeof TeamHubListPluginsResult.Type;

export const TeamHubSyncProjectRepoInput = Schema.Struct({
  projectId: TrimmedNonEmptyString,
  repoId: TrimmedNonEmptyString,
});
export type TeamHubSyncProjectRepoInput = typeof TeamHubSyncProjectRepoInput.Type;

export const TeamHubSyncProjectRepoResult = Schema.Struct({
  repoFullName: Schema.String,
  syncedCount: Schema.Int,
  openCount: Schema.Int,
  linkedCount: Schema.Int,
});
export type TeamHubSyncProjectRepoResult = typeof TeamHubSyncProjectRepoResult.Type;

export const TeamHubTestNotificationChannelInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  channelId: TrimmedNonEmptyString,
});
export type TeamHubTestNotificationChannelInput = typeof TeamHubTestNotificationChannelInput.Type;

export const TeamHubTestNotificationChannelResult = Schema.Struct({
  ok: Schema.Boolean,
  driver: NotifierDriverKind,
  channelName: Schema.String,
  mentioned: Schema.Boolean,
});
export type TeamHubTestNotificationChannelResult = typeof TeamHubTestNotificationChannelResult.Type;

export const TeamHubListBoardMessagesInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  since: Schema.optional(Schema.Int),
  limit: Schema.optional(Schema.Int),
});
export type TeamHubListBoardMessagesInput = typeof TeamHubListBoardMessagesInput.Type;

export const TeamHubListBoardMessagesResult = TeamBoardListResponse;
export type TeamHubListBoardMessagesResult = typeof TeamHubListBoardMessagesResult.Type;

export const TeamHubPostBoardMessageInput = Schema.Struct({
  workspaceId: TrimmedNonEmptyString,
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  kind: Schema.optional(TeamBoardMessageKind),
  authorType: Schema.optional(TeamBoardAuthorType),
  authorHandle: Schema.optional(TrimmedNonEmptyString),
  authorDisplayName: Schema.optional(TrimmedNonEmptyString),
  body: TrimmedNonEmptyString,
  mentions: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  workItemId: Schema.optional(Schema.NullOr(Schema.String)),
  workItemCode: Schema.optional(Schema.NullOr(Schema.String)),
  changeRequestId: Schema.optional(Schema.NullOr(Schema.String)),
  changeRequestRef: Schema.optional(Schema.NullOr(Schema.String)),
});
export type TeamHubPostBoardMessageInput = typeof TeamHubPostBoardMessageInput.Type;

export const TeamHubPostBoardMessageResult = Schema.Struct({
  message: TeamBoardMessage,
});
export type TeamHubPostBoardMessageResult = typeof TeamHubPostBoardMessageResult.Type;

export {
  AgileHorizon,
  AssigneeType,
  CockpitOverview,
  CockpitPromptSlot,
  CycleStatus,
  HubWsEvent,
  MilestoneStatus,
  MilestoneTone,
  ProjectCycle,
  ProjectMilestone,
  ProjectStandardCategory,
  ProjectStandardDoc,
  ProjectUpdateEntry,
  ProjectUpdateHealth,
  PulseDraft,
  TeamBoardAuthorType,
  TeamBoardMessage,
  TeamBoardMessageKind,
  WorkItemDetail,
};
