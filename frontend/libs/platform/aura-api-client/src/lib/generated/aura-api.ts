// Generated from contracts/openapi/aura-v1.yaml. Do not edit by hand.
// Contract SHA-256: 2af80e9544b6c5eeaa560c7cd289ea066768665e5422b249d7125a1bc55c9733

export type AuraBinaryRequestBody = Blob | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array>;

export interface AuraBinaryResponse {
  readonly body: ReadableStream<Uint8Array>;
  readonly contentType: string;
  readonly contentLength: number;
  readonly contentDisposition: string;
}

export type Session = { readonly "principal": Principal; readonly "csrfToken": string; readonly "idleExpiresAt": string; readonly "absoluteExpiresAt": string; };

export type Principal = { readonly "issuer": string; readonly "subject": string; readonly "displayName"?: string | null; };

export type ModelCatalog = { readonly "models": ReadonlyArray<Model>; readonly "defaultModelId": string | null; readonly "observedAt": string; };

export type Model = { readonly "id": string; readonly "displayName": string; readonly "provider": string; readonly "capabilities": ReadonlyArray<"chat" | "completion" | "embedding" | "vision" | "tools" | "structured_output">; readonly "availability": "available" | "unavailable" | "unknown"; readonly "selectable": boolean; readonly "disabledReason": string | null; };

export type ToolCatalog = { readonly "items": ReadonlyArray<ToolDescriptorSummary>; };

export type ToolDescriptorSummary = { readonly "id": string; readonly "version": number; readonly "displayName": string; readonly "description": string; readonly "classification": ToolClassification; readonly "permissionScope": string; readonly "confirmation": ToolConfirmation; readonly "timeoutMs": number; readonly "retryLimit": number; readonly "idempotency": ToolIdempotency; readonly "sensitivity": ToolSensitivity; readonly "observableComponent": string; };

export type ToolClassification = "read" | "mutation";

export type ToolConfirmation = "never" | "policy" | "always";

export type ToolIdempotency = "read_only" | "idempotent" | "non_idempotent";

export type ToolSensitivity = "public" | "internal" | "private" | "restricted";

export type MemoryKind = "episodic" | "semantic" | "procedural" | "preference" | "system";

export type MemoryScopeType = "user" | "agent";

export type MemoryCollectionScopeType = "user" | "agent" | "all";

export type MemoryLifecycleStatus = "active" | "dormant" | "archived" | "disabled" | "disputed" | "superseded";

export type MemoryProvenanceType = "manual" | "conversation_message" | "run" | "system" | "import";

export type MemoryRelationType = "supersedes" | "superseded_by" | "disputes" | "disputed_by";

export type MemoryEmbeddingGenerationStatus = "building" | "active" | "retired" | "failed";

export type MemoryScope = MemoryUserScope | MemoryAgentScope;

export type MemoryUserScope = { readonly "type": "user"; };

export type MemoryAgentScope = { readonly "type": "agent"; readonly "agentProfileId": string; };

export type MemoryPage = { readonly "items": ReadonlyArray<MemorySummary>; readonly "nextCursor": string | null; };

export type SearchMemoriesRequest = { readonly "query": string; readonly "cursor"?: string; readonly "limit"?: number; readonly "kind"?: MemoryKind; readonly "scopeType"?: MemoryCollectionScopeType; readonly "agentProfileId"?: string; readonly "status"?: MemoryLifecycleStatus; readonly "provenanceType"?: MemoryProvenanceType; readonly "confidenceMin"?: number; readonly "confidenceMax"?: number; readonly "createdFrom"?: string; readonly "createdTo"?: string; readonly "includeHistorical"?: boolean; readonly "pinned"?: boolean; };

export type MemorySummary = { readonly "id": string; readonly "scope": MemoryScope; readonly "status": MemoryLifecycleStatus; readonly "pinned": boolean; readonly "version": number; readonly "currentRevision": MemoryRevision; readonly "reinforcedAt": string | null; readonly "dormantAt": string | null; readonly "archivedAt": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "currentRelevance"?: number; readonly "source"?: MemorySource | null; };

export type MemoryDetail = { readonly "id": string; readonly "scope": MemoryScope; readonly "status": MemoryLifecycleStatus; readonly "pinned": boolean; readonly "version": number; readonly "currentRevision": MemoryRevision; readonly "reinforcedAt": string | null; readonly "dormantAt": string | null; readonly "archivedAt": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "currentRelevance"?: number; readonly "source"?: MemorySource | null; readonly "revisions": ReadonlyArray<MemoryRevision>; readonly "provenance": ReadonlyArray<MemoryProvenance>; readonly "embeddingGenerations": ReadonlyArray<MemoryEmbeddingGeneration>; readonly "embeddings": ReadonlyArray<MemoryEmbedding>; readonly "relations": ReadonlyArray<MemoryRelation>; };

export type MemoryRevision = { readonly "id": string; readonly "memoryId": string; readonly "revision": number; readonly "kind": MemoryKind; readonly "content": string; readonly "correctionReason": string | null; readonly "confidence": number; readonly "importance": number; readonly "halfLifeDays": number; readonly "observedAt": string | null; readonly "validFrom": string | null; readonly "validTo": string | null; readonly "createdAt": string; };

export type MemoryProvenance = { readonly "id": string; readonly "memoryRevisionId": string; readonly "type": MemoryProvenanceType; readonly "sourceId": string | null; readonly "sourceContentDigest": string | null; readonly "evidence": string | null; readonly "observedAt": string | null; readonly "createdAt": string; readonly "conversationId"?: string | null; readonly "messageId"?: string | null; readonly "runId"?: string | null; };

export type MemorySource = { readonly "type": MemoryProvenanceType; readonly "conversationId": string | null; readonly "messageId": string | null; readonly "runId": string | null; readonly "observedAt": string; };

export type MemoryEmbeddingGeneration = { readonly "id": string; readonly "generation": number; readonly "modelId": string; readonly "modelRevision": string | null; readonly "modelDigest"?: string | null; readonly "dimension": number; readonly "status": MemoryEmbeddingGenerationStatus; readonly "createdAt": string; readonly "activatedAt": string | null; };

export type MemoryEmbedding = { readonly "id": string; readonly "memoryRevisionId": string; readonly "generationId": string; readonly "generation": number; readonly "modelId": string; readonly "modelRevision": string | null; readonly "modelDigest"?: string | null; readonly "digest": string; readonly "dimension": number; readonly "createdAt": string; };

export type MemoryRelation = { readonly "type": MemoryRelationType; readonly "memoryId": string; readonly "createdAt": string; };

export type CreateMemoryRequest = { readonly "content": string; readonly "kind": MemoryKind; readonly "scope": MemoryScope; readonly "confidence": number; readonly "importance": number; readonly "halfLifeDays": number; readonly "observedAt"?: string | null; readonly "validFrom"?: string | null; readonly "validTo"?: string | null; };

export type CorrectMemoryRequest = { readonly "content": string; readonly "reason": string; readonly "kind"?: MemoryKind; readonly "confidence"?: number; readonly "importance"?: number; readonly "halfLifeDays"?: number; readonly "observedAt"?: string | null; readonly "validFrom"?: string | null; readonly "validTo"?: string | null; readonly "expectedVersion": number; };

export type UpdateMemoryStatusRequest = { readonly "status": MemoryLifecycleStatus; readonly "relatedMemoryId"?: string | null; readonly "expectedVersion": number; };

export type UpdateMemoryPinRequest = { readonly "pinned": boolean; readonly "expectedVersion": number; };

export type PurgeMemoryRequest = { readonly "confirmation": "PURGE MEMORY"; readonly "expectedVersion": number; };

export type MemoryPurgeReceipt = { readonly "memoryId": string; readonly "auditId": string; readonly "purgedAt": string; };

export type MemoryCandidateAction = "ignore" | "create" | "reinforce" | "supersede" | "dispute" | "review";

export type MemoryCandidateState = "proposed" | "accepted" | "rejected" | "review" | "retryable";

export type MemorySensitivity = "ordinary" | "health" | "finance" | "identity" | "intimate" | "precise_location" | "sensitive" | "credential" | "unknown_risk";

export type MemoryCandidatePage = { readonly "items": ReadonlyArray<MemoryCandidateSummary>; readonly "nextCursor": string | null; };

export type MemoryCandidateSummary = { readonly "id": string; readonly "jobId": string; readonly "runId": string; readonly "version": number; readonly "action": MemoryCandidateAction; readonly "state": MemoryCandidateState; readonly "content": string | null; readonly "kind": MemoryKind | null; readonly "scope": MemoryScope | null; readonly "confidence": number; readonly "importance": number | null; readonly "halfLifeDays": number | null; readonly "validTo": string | null; readonly "sensitivity": MemorySensitivity; readonly "relatedMemoryId": string | null; readonly "memoryId": string | null; readonly "decisionReason": string | null; readonly "createdAt": string; readonly "decidedAt": string | null; };

export type MemoryCandidateDetail = MemoryCandidateSummary & { readonly "groundedMessageIds": ReadonlyArray<string>; };

export type MemoryCandidateEdit = { readonly "content": string; readonly "action": MemoryCandidateAction; readonly "kind": MemoryKind; readonly "scope": MemoryScope; readonly "confidence": number; readonly "importance": number; readonly "halfLifeDays": number; readonly "validTo": string | null; readonly "relatedMemoryId": string | null; };

export type ApproveMemoryCandidateRequest = { readonly "expectedVersion": number; readonly "edit"?: MemoryCandidateEdit; };

export type RejectMemoryCandidateRequest = { readonly "expectedVersion": number; readonly "reason": string; };

export type MemoryCandidateDecisionReceipt = { readonly "candidate": MemoryCandidateDetail; readonly "activityId": string; };

export type MemoryModelCapability = "structured_output" | "embedding";

export type MemoryCompatibleModel = { readonly "id": string; readonly "displayName": string; readonly "provider": string; readonly "modelRevision": string | null; readonly "modelDigest": string; readonly "capabilities": ReadonlyArray<MemoryModelCapability>; readonly "dimension": number | null; readonly "available": boolean; readonly "disabledReason": string | null; };

export type MemoryModelInventory = { readonly "models": ReadonlyArray<MemoryCompatibleModel>; readonly "observedAt": string; };

export type MemoryModelSelection = { readonly "modelId": string; readonly "modelRevision": string | null; readonly "modelDigest": string; };

export type MemoryManagedEmbeddingGeneration = { readonly "id": string; readonly "generation": number; readonly "model": MemoryModelSelection; readonly "dimension": number; readonly "status": MemoryEmbeddingGenerationStatus; readonly "createdAt": string; readonly "activatedAt": string | null; };

export type MemoryModelConfiguration = { readonly "version": number; readonly "extraction": MemoryModelSelection; readonly "embedding": MemoryModelSelection; readonly "activeGeneration": MemoryManagedEmbeddingGeneration | null; readonly "buildingGeneration": MemoryManagedEmbeddingGeneration | null; readonly "updatedAt": string; };

export type UpdateMemoryModelConfigurationRequest = { readonly "extractionModelId": string; readonly "embeddingModelId": string; readonly "expectedVersion": number; };

export type MemoryReindexPhase = "idle" | "queued" | "running" | "failed" | "completed";

export type MemoryReindexStatus = { readonly "phase": MemoryReindexPhase; readonly "activeGeneration": MemoryManagedEmbeddingGeneration | null; readonly "replacementGeneration": MemoryManagedEmbeddingGeneration | null; readonly "processedRevisionCount": number; readonly "totalRevisionCount": number; readonly "startedAt": string | null; readonly "updatedAt": string | null; readonly "completedAt": string | null; readonly "retryable": boolean; };

export type ResumeMemoryReindexRequest = { readonly "generationId": string; };

export type AgentMemoryPolicyCollection = { readonly "items": ReadonlyArray<AgentMemoryPolicy>; readonly "attachedPolicyRevisionId": string; readonly "agentVersion": number; };

export type MemoryRecallMode = "off" | "automatic";

export type AgentMemoryPolicy = { readonly "id": string; readonly "agentProfileId": string; readonly "revision": number; readonly "recallMode": MemoryRecallMode; readonly "automaticRecallThreshold": number; readonly "sharedUserRead": boolean; readonly "currentAgentRead": boolean; readonly "sharedUserPromotion": boolean; readonly "fallbackRelevanceThreshold": number; readonly "maxMemories": number; readonly "contextBudgetFraction": number; readonly "fallbackAgentProfileIds": ReadonlyArray<string>; readonly "createdAt": string; };

export type CreateAgentMemoryPolicyRequest = { readonly "recallMode"?: MemoryRecallMode; readonly "automaticRecallThreshold"?: number; readonly "sharedUserRead": boolean; readonly "currentAgentRead": boolean; readonly "sharedUserPromotion": boolean; readonly "fallbackRelevanceThreshold": number; readonly "maxMemories": number; readonly "contextBudgetFraction": number; readonly "fallbackAgentProfileIds": ReadonlyArray<string>; readonly "expectedRevision": number; };

export type AttachAgentMemoryPolicyRequest = { readonly "expectedAgentVersion": number; };

export type AgentToolPolicyCollection = { readonly "items": ReadonlyArray<AgentToolPolicy>; readonly "attachedPolicyRevisionId": string; readonly "agentVersion": number; };

export type AgentToolPolicy = { readonly "id": string; readonly "agentProfileId": string; readonly "revision": number; readonly "grants": ReadonlyArray<ToolGrant>; readonly "maxCallsPerRun": number; readonly "timeoutMs": number; readonly "retryLimit": number; readonly "createdAt": string; };

export type ToolGrant = { readonly "toolId": string; readonly "toolVersion": number; };

export type CreateAgentToolPolicyRequest = { readonly "grants": ReadonlyArray<ToolGrant>; readonly "expectedRevision": number; };

export type AttachAgentToolPolicyRequest = { readonly "expectedAgentVersion": number; };

export type MemoryActivityAction = "created" | "reinforced" | "disputed" | "recalled" | "queued_for_review";

export type MemoryActivityStatus = "queued" | "completed" | "failed";

export type MemoryActivityReconciliationStatus = "pending" | "authoritative";

export type MemoryActivity = { readonly "id": string; readonly "action": MemoryActivityAction; readonly "status": MemoryActivityStatus; readonly "scope": MemoryScope | null; readonly "candidateId": string | null; readonly "memoryId": string | null; readonly "memoryRevisionId": string | null; readonly "policyRevisionId": string | null; readonly "embeddingGenerationId": string | null; readonly "reconciliationStatus": MemoryActivityReconciliationStatus; readonly "occurredAt": string; };

export type MemoryProcessingStatus = "queued" | "running" | "settled";

export type RunMemoryActivitySnapshot = { readonly "runId": string; readonly "processingStatus": MemoryProcessingStatus; readonly "items": ReadonlyArray<MemoryActivity>; readonly "lastEventId": string | null; readonly "reconciledAt": string; };

export type ProfileStatus = "active" | "disabled";

export type AgentCollection = { readonly "items": ReadonlyArray<AgentProfile>; };

export type AgentProfile = { readonly "id": string; readonly "status": ProfileStatus; readonly "version": number; readonly "currentRevision": AgentRevision; readonly "createdAt": string; readonly "updatedAt": string; };

export type AgentDetail = { readonly "id": string; readonly "status": ProfileStatus; readonly "version": number; readonly "currentRevision": AgentRevision; readonly "revisions": ReadonlyArray<AgentRevision>; readonly "createdAt": string; readonly "updatedAt": string; };

export type AgentRevision = { readonly "id": string; readonly "profileId": string; readonly "revision": number; readonly "displayName": string; readonly "purpose": string; readonly "instructions": string; readonly "personaRevisionId": string; readonly "promptBundleRevisionId": string; readonly "modelPolicyRevisionId": string; readonly "memoryPolicyRevisionId"?: string; readonly "toolPolicyRevisionId"?: string; readonly "createdAt": string; };

export type CreateAgentRequest = { readonly "displayName": string; readonly "purpose": string; readonly "instructions": string; readonly "personaRevisionId": string; readonly "initialToolGrants"?: ReadonlyArray<ToolGrant>; readonly "initialMemoryPolicy"?: InitialAgentMemoryPolicy; };

export type InitialAgentMemoryPolicy = { readonly "recallMode"?: MemoryRecallMode; readonly "automaticRecallThreshold"?: number; readonly "sharedUserRead": boolean; readonly "currentAgentRead": boolean; readonly "sharedUserPromotion": boolean; readonly "fallbackRelevanceThreshold": number; readonly "maxMemories": number; readonly "contextBudgetFraction": number; readonly "fallbackAgentProfileIds": ReadonlyArray<string>; };

export type CreateAgentRevisionRequest = { readonly "displayName": string; readonly "purpose": string; readonly "instructions": string; readonly "personaRevisionId": string; readonly "expectedVersion": number; };

export type UpdateAgentStatusRequest = { readonly "status": ProfileStatus; readonly "expectedVersion": number; };

export type PersonaCollection = { readonly "items": ReadonlyArray<PersonaProfile>; };

export type PersonaProfile = { readonly "id": string; readonly "status": ProfileStatus; readonly "version": number; readonly "currentRevision": PersonaRevision; readonly "assignedAgentCount": number; readonly "createdAt": string; readonly "updatedAt": string; };

export type PersonaDetail = { readonly "id": string; readonly "status": ProfileStatus; readonly "version": number; readonly "currentRevision": PersonaRevision; readonly "revisions": ReadonlyArray<PersonaRevision>; readonly "assignedAgentCount": number; readonly "assignedAgents": ReadonlyArray<PersonaAgentAssignment>; readonly "assignedAgentsTruncated": boolean; readonly "createdAt": string; readonly "updatedAt": string; };

export type PersonaAgentAssignment = { readonly "agentProfileId": string; readonly "displayName": string; readonly "status": ProfileStatus; readonly "currentRevisionNumber": number; };

export type PersonaRevision = { readonly "id": string; readonly "profileId": string; readonly "revision": number; readonly "displayName": string; readonly "description": string; readonly "instructions": string; readonly "createdAt": string; };

export type CreatePersonaRequest = { readonly "displayName": string; readonly "description": string; readonly "instructions": string; };

export type CreatePersonaRevisionRequest = { readonly "displayName": string; readonly "description": string; readonly "instructions": string; readonly "expectedVersion": number; };

export type UpdatePersonaStatusRequest = { readonly "status": ProfileStatus; readonly "expectedVersion": number; };

export type PersonaPreviewDraft = { readonly "displayName": string; readonly "description": string; readonly "instructions": string; };

export type PersonaDraftPreviewRequest = { readonly "modelId": string; readonly "prompt": string; readonly "draft": PersonaPreviewDraft; };

export type PersonaRevisionPreviewRequest = { readonly "modelId": string; readonly "prompt": string; readonly "personaRevisionId": string; };

export type PersonaPreviewRequest = PersonaDraftPreviewRequest | PersonaRevisionPreviewRequest;

export type PersonaPreviewResponse = { readonly "modelId": string; readonly "content": string; };

export type CreateConversationRequest = { readonly "message": string; readonly "modelId": string; readonly "agentRevisionId"?: string; readonly "personaRevisionId"?: string; readonly "clientTimeZone"?: ClientTimeZone; readonly "attachments"?: MessageAttachmentInput; };

export type UpdateConversationRequest = { readonly "modelId"?: string; readonly "agentRevisionId"?: string; readonly "personaRevisionId"?: string; readonly "useAgentDefaultPersona"?: true; readonly "transcriptSharingConfirmed"?: boolean; readonly "version": number; };

export type UpdateConversationMetadataRequest = { readonly "title"?: string; readonly "archived"?: boolean; readonly "pinned"?: boolean; readonly "version": number; };

export type CreateRunRequest = { readonly "message": string; readonly "conversationVersion": number; readonly "branchId"?: string; readonly "clientTimeZone"?: ClientTimeZone; readonly "attachments"?: MessageAttachmentInput; };

export type CreateConversationBranchRequest = { readonly "sourceUserMessageId": string; readonly "message": string; readonly "conversationVersion": number; readonly "branchId"?: string; readonly "clientTimeZone"?: ClientTimeZone; readonly "attachments"?: MessageAttachmentInput; };

export type RegenerateRunRequest = { readonly "conversationVersion": number; readonly "clientTimeZone"?: ClientTimeZone; };

export type ConversationPage = { readonly "items": ReadonlyArray<ConversationSummary>; readonly "nextCursor": string | null; };

export type ConversationSummary = { readonly "id": string; readonly "title": string; readonly "agentProfileId": string; readonly "agentRevisionId": string; readonly "agent"?: AgentReference; readonly "agentAssignments"?: ReadonlyArray<AgentAssignment>; readonly "persona"?: PersonaReference; readonly "personaOverride"?: boolean; readonly "personaAssignments"?: ReadonlyArray<PersonaAssignment>; readonly "modelId": string; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "archivedAt"?: string | null; readonly "pinnedAt"?: string | null; readonly "pinned"?: boolean; readonly "currentRun": Run | null; };

export type SavedLibraryAnswer = { readonly "artifactId": string; readonly "title": string; readonly "createdAt": string; };

export type ConversationBranchOrigin = "root" | "edited_message" | "regenerated_response";

export type ConversationBranchSummary = { readonly "id": string; readonly "conversationId": string; readonly "parentBranchId": string | null; readonly "forkedFromMessageId": string | null; readonly "headMessageId": string | null; readonly "origin": ConversationBranchOrigin; readonly "createdAt": string; };

export type ConversationBranchPage = { readonly "items": ReadonlyArray<ConversationBranchSummary>; readonly "nextCursor": string | null; };

export type ConversationBranchDetail = { readonly "branch": ConversationBranchSummary; readonly "messages": ReadonlyArray<Message>; readonly "recentRuns": ReadonlyArray<Run>; };

export type AgentReference = { readonly "profileId": string; readonly "revisionId": string; readonly "displayName": string; readonly "revision": number; readonly "status": ProfileStatus; readonly "newerRevisionAvailable": boolean; };

export type AgentAssignment = { readonly "id": string; readonly "agent": AgentReference; readonly "reason": "initial" | "manual_switch" | "revision_upgrade"; readonly "effectiveAfterMessageId": string | null; readonly "createdAt": string; };

export type PersonaReference = { readonly "profileId": string; readonly "revisionId": string; readonly "displayName": string; readonly "revision": number; readonly "status": ProfileStatus; readonly "newerRevisionAvailable": boolean; };

export type PersonaAssignment = { readonly "id": string; readonly "persona": PersonaReference; readonly "source": "agent_default" | "conversation_override"; readonly "reason": "initial" | "agent_switch" | "agent_revision_upgrade" | "manual_override" | "reset_to_agent_default"; readonly "effectiveAfterMessageId": string | null; readonly "createdAt": string; };

export type ConversationDetail = ConversationSummary & { readonly "messages": ReadonlyArray<Message>; readonly "recentRuns": ReadonlyArray<Run>; readonly "branches"?: ReadonlyArray<ConversationBranchSummary>; };

export type Message = { readonly "id": string; readonly "conversationId": string; readonly "role": "user" | "assistant"; readonly "content": string; readonly "state": "complete" | "partial" | "interrupted" | "failed"; readonly "runId": string | null; readonly "branchId"?: string; readonly "parentMessageId"?: string | null; readonly "citations"?: ReadonlyArray<DocumentCitation>; readonly "webCitations"?: ReadonlyArray<ResearchCitation>; readonly "attachments"?: ReadonlyArray<MessageAttachmentSummary>; readonly "taskRefs"?: ReadonlyArray<OpaqueTaskReference>; readonly "artifactRefs"?: ReadonlyArray<OpaqueArtifactReference>; readonly "researchActivity"?: ResearchActivity; readonly "createdAt": string; readonly "updatedAt": string; };

export type Run = { readonly "id": string; readonly "conversationId": string | null; readonly "userMessageId": string | null; readonly "assistantMessageId": string | null; readonly "status": RunStatus; readonly "agentRevisionId": string; readonly "modelPolicyRevisionId": string; readonly "toolPolicyRevisionId"?: string; readonly "toolCallLimit"?: number; readonly "toolCallsUsed"?: number; readonly "clientTimeZone"?: ClientTimeZone | null; readonly "approvalId"?: string | null; readonly "pendingToolCallId"?: string | null; readonly "toolLifecycleStatus"?: RunToolLifecycleStatus | null; readonly "citations"?: ReadonlyArray<DocumentCitation>; readonly "webCitations"?: ReadonlyArray<ResearchCitation>; readonly "attachments"?: ReadonlyArray<MessageAttachmentSummary>; readonly "taskRefs"?: ReadonlyArray<OpaqueTaskReference>; readonly "artifactRefs"?: ReadonlyArray<OpaqueArtifactReference>; readonly "researchOrigin"?: ResearchRunOrigin; readonly "personaRevisionId"?: string; readonly "promptBundleRevisionId"?: string; readonly "promptHash"?: string; readonly "provider": string; readonly "modelId": string; readonly "retryOfRunId": string | null; readonly "branchId"?: string | null; readonly "regeneratedFromRunId"?: string | null; readonly "workflowOrigin"?: WorkflowRunOrigin; readonly "createdAt": string; readonly "startedAt": string | null; readonly "finishedAt": string | null; readonly "error": RunError | null; };

export type RunStatus = "queued" | "running" | "waiting_for_confirmation" | "cancel_requested" | "canceled" | "completed" | "failed" | "interrupted";

export type ClientTimeZone = string;

export type RunToolLifecycleStatus = "awaiting_confirmation" | "approved" | "denied" | "executing" | "completed" | "failed";

export type ConversationArchiveState = "active" | "archived" | "all";

export type RunError = { readonly "code": string; readonly "message": string; readonly "retryable": boolean; readonly "traceId": string; };

export type ConversationRunAccepted = { readonly "conversation": ConversationSummary; readonly "userMessage": Message; readonly "run": Run; readonly "branch"?: ConversationBranchSummary; };

export type RunEvent = RunSnapshotEvent | RunStatusEvent | AssistantDeltaEvent | ModelThinkingDeltaEvent | AssistantSnapshotEvent | RunErrorEvent | MemoryActivityEvent | ToolStatusEvent | ApprovalStatusEvent | HeartbeatEvent;

export type RunEventBase = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "sequence": number; readonly "eventType": string; readonly "runId": string; readonly "conversationId": string | null; readonly "workflowOrigin"?: WorkflowRunOrigin; readonly "occurredAt": string; };

export type WorkflowRunOrigin = { readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepExecutionId": string; };

export type RunSnapshotEvent = RunEventBase & { readonly "eventType": "run.snapshot"; readonly "data": RunSnapshotData; };

export type RunStatusEvent = RunEventBase & { readonly "eventType": "run.status"; readonly "data": RunStatusData; };

export type AssistantDeltaEvent = RunEventBase & { readonly "eventType": "assistant.delta"; readonly "data": AssistantDeltaData; };

export type ModelThinkingDeltaEvent = RunEventBase & { readonly "eventType": "model.thinking.delta"; readonly "data": ModelThinkingDeltaData; };

export type AssistantSnapshotEvent = RunEventBase & { readonly "eventType": "assistant.snapshot"; readonly "data": AssistantSnapshotData; };

export type RunErrorEvent = RunEventBase & { readonly "eventType": "run.error"; readonly "data": RunError; };

export type MemoryActivityEvent = RunEventBase & { readonly "eventType": "memory.activity"; readonly "data": MemoryActivity; };

export type ToolStatusEvent = RunEventBase & { readonly "eventType": "tool.status"; readonly "data": ToolStatusData; };

export type ApprovalStatusEvent = RunEventBase & { readonly "eventType": "approval.status"; readonly "data": ApprovalStatusData; };

export type HeartbeatEvent = RunEventBase & { readonly "eventType": "heartbeat"; readonly "data": { readonly "serverTime": string; }; };

export type RunSnapshotData = { readonly "run": Run; readonly "assistantMessage": Message | null; };

export type RunStatusData = { readonly "status": RunStatus; readonly "startedAt": string | null; readonly "finishedAt": string | null; };

export type AssistantDeltaData = { readonly "messageId": string; readonly "offset": number; readonly "text": string; };

export type ModelThinkingDeltaData = { readonly "offset": number; readonly "text": string; };

export type AssistantSnapshotData = { readonly "message": Message; };

export type ToolStatus = "pending" | "awaiting_confirmation" | "executing" | "completed" | "denied" | "failed";

export type ToolStatusData = { readonly "callId": string; readonly "toolId": string; readonly "toolVersion": number; readonly "status": ToolStatus; readonly "errorClass"?: "capability" | "validation" | "policy" | "budget" | "timeout" | "provider_protocol" | "execution" | "cancellation"; readonly "errorCode"?: string; readonly "resultCount"?: number; readonly "researchAdmission"?: ResearchToolAdmissionResult; };

export type ApprovalStatusData = { readonly "approvalId": string; readonly "proposalId": string; readonly "runId": string; readonly "conversationId": string; readonly "status": ApprovalStatus; readonly "executionStatus": ApprovalExecutionStatus; readonly "version": number; };

export type ReminderStatus = "scheduled" | "fired" | "completed" | "canceled";

export type ReminderListView = "upcoming" | "history";

export type Reminder = { readonly "id": string; readonly "content": string; readonly "dueAt": string; readonly "status": ReminderStatus; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "firedAt": string | null; readonly "completedAt": string | null; readonly "canceledAt": string | null; };

export type ReminderPage = { readonly "items": ReadonlyArray<Reminder>; readonly "nextCursor": string | null; };

export type CreateReminderRequest = { readonly "content": string; readonly "dueAt": string; };

export type ReminderTransitionRequest = { readonly "expectedVersion": number; };

export type ReminderUpdateRequest = { readonly "expectedVersion": number; readonly "content"?: string; readonly "dueAt"?: string; };

export type RecurrenceFrequency = "daily" | "selected_weekday" | "weekly" | "monthly";

export type RecurrenceRule = { readonly "frequency": "daily" | "selected_weekday" | "weekly" | "monthly"; readonly "interval": number; readonly "weekdays"?: ReadonlyArray<number>; readonly "monthDay"?: number | null; };

export type ReminderSeriesRecurrence = { readonly "frequency": "daily" | "selected_weekday" | "weekly" | "monthly"; readonly "interval": number; readonly "weekdays": ReadonlyArray<number>; readonly "monthDay": number | null; readonly "localStart": string; readonly "timeZone": ClientTimeZone; readonly "count": number | null; readonly "endDate": string | null; };

export type ReminderSeriesStatus = "active" | "paused" | "completed" | "canceled";

export type ReminderOccurrenceStatus = "scheduled" | "fired" | "completed" | "skipped" | "replaced" | "paused-window" | "series-canceled";

export type ReminderSeries = { readonly "id": string; readonly "content": string; readonly "recurrence": ReminderSeriesRecurrence; readonly "timeZone": ClientTimeZone; readonly "localStart": string; readonly "status": ReminderSeriesStatus; readonly "version": number; readonly "readableRule": string; readonly "nextOccurrence": string | null; readonly "nextReminderId": string | null; readonly "missedCount": number; readonly "occurrenceCount": number; readonly "count": number | null; readonly "endDate": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "pausedAt": string | null; readonly "completedAt": string | null; readonly "canceledAt": string | null; };

export type ReminderSeriesPage = { readonly "items": ReadonlyArray<ReminderSeries>; readonly "nextCursor": string | null; };

export type ReminderOccurrence = { readonly "id": string; readonly "seriesId": string; readonly "reminderId": string; readonly "sequence": number; readonly "outcome": "scheduled" | "fired" | "completed" | "skipped" | "replaced" | "paused-window" | "series-canceled"; readonly "localDueAt": string; readonly "dueAt": string; readonly "occurredAt": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "skippedAt": string | null; readonly "firedAt": string | null; readonly "completedAt": string | null; };

export type ReminderOccurrencePage = { readonly "items": ReadonlyArray<ReminderOccurrence>; readonly "nextCursor": string | null; };

export type CreateReminderSeriesRequest = { readonly "content": string; readonly "recurrence": ReminderSeriesRecurrence; };

export type UpdateReminderSeriesRequest = { readonly "expectedVersion": number; readonly "content"?: string; readonly "recurrence"?: ReminderSeriesRecurrence; };

export type ReminderSeriesTransitionRequest = { readonly "expectedVersion": number; };

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "canceled";

export type ApprovalExecutionStatus = "not_started" | "queued" | "executing" | "completed" | "failed" | "denied";

export type ReminderApprovalToolId = "reminder.create" | "reminder.series.create" | "reminder.reschedule" | "reminder.series.update" | "reminder.series.pause" | "reminder.series.resume" | "reminder.cancel";

export type Approval = ReminderApproval | WorkflowApproval;

export type ReminderApproval = { readonly "id": string; readonly "proposalId": string; readonly "runId": string; readonly "conversationId": string; readonly "toolCallId": string; readonly "toolId": ReminderApprovalToolId; readonly "toolVersion": 1; readonly "status": ApprovalStatus; readonly "executionStatus": ApprovalExecutionStatus; readonly "version": number; readonly "expiresAt": string; readonly "createdAt": string; readonly "updatedAt": string; readonly "decidedAt": string | null; };

export type WorkflowApproval = { readonly "id": string; readonly "proposalId": string; readonly "origin": "manual_workflow_instance"; readonly "runId": null; readonly "conversationId": null; readonly "toolCallId": null; readonly "toolId": "workflow.owner_approval"; readonly "toolVersion": 1; readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "status": ApprovalStatus; readonly "executionStatus": ApprovalExecutionStatus; readonly "version": number; readonly "expiresAt": string; readonly "createdAt": string; readonly "updatedAt": string; readonly "decidedAt": string | null; };

export type ReminderProposalDetail = { readonly "id": string; readonly "content": string; readonly "dueAt": string; };

export type ReminderCommandProposalDetail = { readonly "id": string; readonly "operation": "series.create" | "reschedule" | "series.update" | "series.pause" | "series.resume" | "cancel"; readonly "summary": string; readonly "targetType": "series" | "reminder" | "occurrence" | null; readonly "targetId": string | null; readonly "expectedVersion": number | null; };

export type ApprovalDetail = ReminderApprovalDetail | WorkflowApprovalDetail;

export type ReminderApprovalDetail = ReminderApproval & { readonly "proposal": ReminderProposalDetail | ReminderCommandProposalDetail; };

export type WorkflowApprovalNextStepKind = "agent_run" | "owner_approval" | "owner_notification" | "wait_until" | "complete";

export type WorkflowApprovalConsequence = "continue_to_agent_run" | "continue_to_owner_approval" | "continue_to_owner_notification" | "continue_to_wait_until" | "complete_workflow";

export type WorkflowApprovalConsequenceCopy = "Approve this step to continue to the agent run." | "Approve this step to continue to the next approval." | "Approve this step to continue to the private notification." | "Approve this step to continue to the wait." | "Approve this step to complete the workflow.";

export type WorkflowApprovalProposal = { readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowDisplayName": string; readonly "stepOrdinal": number; readonly "stepExecutionId": string; readonly "nextStepKind": WorkflowApprovalNextStepKind; readonly "consequence": WorkflowApprovalConsequence; readonly "consequenceCopy": WorkflowApprovalConsequenceCopy; readonly "ownerScopeId": OpaqueWorkflowIdentifier; readonly "workspaceScopeId": OpaqueWorkflowIdentifier; readonly "origin": "manual_workflow_instance"; readonly "expiresAt": string; };

export type WorkflowApprovalDetail = WorkflowApproval & { readonly "proposal": WorkflowApprovalProposal; };

export type ApprovalPage = { readonly "items": ReadonlyArray<Approval>; readonly "nextCursor": string | null; };

export type ApprovalDecisionRequest = { readonly "expectedVersion": number; };

export type ApprovalStreamEvent = ApprovalEvent | ApprovalHeartbeatEvent;

export type ApprovalEvent = ReminderApprovalEvent | WorkflowApprovalEvent;

export type ReminderApprovalEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "approval.pending" | "approval.approved" | "approval.rejected" | "approval.expired" | "approval.canceled"; readonly "approvalId": string; readonly "proposalId": string; readonly "runId": string; readonly "conversationId": string; readonly "toolId": ReminderApprovalToolId; readonly "toolVersion": 1; readonly "status": ApprovalStatus; readonly "executionStatus": ApprovalExecutionStatus; readonly "version": number; readonly "occurredAt": string; };

export type WorkflowApprovalEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "approval.pending" | "approval.approved" | "approval.rejected" | "approval.expired" | "approval.canceled"; readonly "approvalId": string; readonly "proposalId": string; readonly "origin": "manual_workflow_instance"; readonly "runId": null; readonly "conversationId": null; readonly "toolId": "workflow.owner_approval"; readonly "toolVersion": 1; readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "status": ApprovalStatus; readonly "executionStatus": ApprovalExecutionStatus; readonly "version": number; readonly "occurredAt": string; };

export type ApprovalHeartbeatEvent = { readonly "schemaVersion": 1; readonly "eventType": "heartbeat"; readonly "occurredAt": string; };

export type NotificationStatus = "delivered" | "acknowledged";

export type Notification = ReminderNotification | BriefingNotification | WorkflowNotification | ResearchNotification;

export type ReminderNotification = { readonly "id": string; readonly "reminderId": string; readonly "status": NotificationStatus; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "deliveredAt": string; readonly "acknowledgedAt": string | null; };

export type BriefingNotification = { readonly "id": string; readonly "briefingScheduleId": string; readonly "briefingOccurrenceId": string; readonly "briefingResultId": string; readonly "status": NotificationStatus; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "deliveredAt": string; readonly "acknowledgedAt": string | null; };

export type WorkflowNotification = { readonly "id": string; readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "workflowResultId": string; readonly "status": NotificationStatus; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "deliveredAt": string; readonly "acknowledgedAt": string | null; };

export type ResearchNotification = { readonly "id": string; readonly "researchId": string; readonly "status": NotificationStatus; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "deliveredAt": string; readonly "acknowledgedAt": string | null; };

export type NotificationPage = { readonly "items": ReadonlyArray<Notification>; readonly "nextCursor": string | null; readonly "unacknowledgedCount": number; };

export type NotificationAcknowledgeRequest = { readonly "expectedVersion": number; };

export type NotificationAcknowledgeAllRequest = { readonly "deliveredUpTo"?: string | null; };

export type NotificationBulkAcknowledgement = { readonly "acknowledgedCount": number; readonly "unacknowledgedCount": number; readonly "hasMore": boolean; };

export type NotificationStreamEvent = ReminderNotificationLifecycleEvent | BriefingNotificationLifecycleEvent | WorkflowNotificationLifecycleEvent | ResearchNotificationLifecycleEvent | NotificationHeartbeatEvent;

export type NotificationLifecycleEvent = ReminderNotificationLifecycleEvent | BriefingNotificationLifecycleEvent | WorkflowNotificationLifecycleEvent | ResearchNotificationLifecycleEvent;

export type ReminderNotificationLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "notification.delivered" | "notification.acknowledged"; readonly "notificationId": string; readonly "reminderId": string; readonly "status": NotificationStatus; readonly "notificationVersion": number; readonly "occurredAt": string; };

export type BriefingNotificationLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "notification.delivered" | "notification.acknowledged"; readonly "notificationId": string; readonly "briefingScheduleId": string; readonly "briefingOccurrenceId": string; readonly "briefingResultId": string; readonly "status": NotificationStatus; readonly "notificationVersion": number; readonly "occurredAt": string; };

export type WorkflowNotificationLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "notification.delivered" | "notification.acknowledged"; readonly "notificationId": string; readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "workflowResultId": string; readonly "status": NotificationStatus; readonly "notificationVersion": number; readonly "occurredAt": string; };

export type ResearchNotificationLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "notification.delivered" | "notification.acknowledged"; readonly "notificationId": string; readonly "researchId": string; readonly "status": NotificationStatus; readonly "notificationVersion": number; readonly "occurredAt": string; };

export type NotificationHeartbeatEvent = { readonly "schemaVersion": 1; readonly "eventType": "heartbeat"; readonly "occurredAt": string; };

export type BoundedWorkflowText = string;

export type OpaqueWorkflowIdentifier = string;

export type WorkflowInputType = "bounded_text" | "instant";

export type WorkflowInputFieldDefinition = { readonly "name": string; readonly "valueType": WorkflowInputType; };

export type WorkflowInstanceInputSelector = { readonly "source": "instance_input"; readonly "field": string; };

export type WorkflowStepOutputSelector = { readonly "source": "step_output"; readonly "stepOrdinal": number; readonly "field": "output" | "decision" | "decided_at" | "notification_id" | "status" | "resumed_at"; };

export type WorkflowSelector = WorkflowInstanceInputSelector | WorkflowStepOutputSelector;

export type WorkflowAgentRunStep = { readonly "kind": "agent_run"; readonly "agentRevisionId": OpaqueWorkflowIdentifier; readonly "instructions": BoundedWorkflowText; readonly "input": WorkflowSelector; };

export type WorkflowOwnerApprovalStep = { readonly "kind": "owner_approval"; };

export type WorkflowOwnerNotificationStep = { readonly "kind": "owner_notification"; readonly "content": WorkflowSelector; };

export type WorkflowWaitUntilStep = { readonly "kind": "wait_until"; readonly "dueAt": WorkflowSelector; };

export type WorkflowStep = WorkflowAgentRunStep | WorkflowOwnerApprovalStep | WorkflowOwnerNotificationStep | WorkflowWaitUntilStep;

export type WorkflowLimits = { readonly "maxSteps": 8; readonly "maxAgentRuns": 1; readonly "agentRunDeadlineSeconds": 300; readonly "approvalLifetimeSeconds": 604800; readonly "waitHorizonSeconds": 2592000; readonly "instanceLifetimeSeconds": 2592000; readonly "maxDefinitionBytes": 65536; readonly "maxInstanceInputBytes": 32768; readonly "maxStepRecordBytes": 32768; readonly "maxCombinedValueBytes": 65536; readonly "maxCheckpointBytes": 8192; readonly "maxCheckpoints": 9; readonly "toolsEnabled": false; readonly "memoryEnabled": false; readonly "delegationEnabled": false; readonly "agentRunReplayEnabled": false; };

export type WorkflowDefinitionStatus = "active" | "retired" | "deleted";

export type WorkflowDefinition = { readonly "id": string; readonly "displayName": string; readonly "status": WorkflowDefinitionStatus; readonly "latestRevisionId": string | null; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; readonly "retiredAt": string | null; readonly "latestDraftId"?: string | null; };

export type WorkflowDefinitionPage = { readonly "items": ReadonlyArray<WorkflowDefinition>; readonly "nextCursor": string | null; };

export type WorkflowDraft = { readonly "id": string; readonly "workflowId": string; readonly "displayName": string; readonly "inputFields": ReadonlyArray<WorkflowInputFieldDefinition>; readonly "steps": ReadonlyArray<WorkflowStep>; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; };

export type WorkflowRevision = { readonly "id": string; readonly "workflowId": string; readonly "revision": number; readonly "displayName": string; readonly "inputFields": ReadonlyArray<WorkflowInputFieldDefinition>; readonly "steps": ReadonlyArray<WorkflowStep>; readonly "limits": WorkflowLimits; readonly "status": WorkflowRevisionStatus; readonly "version": number; readonly "publishedAt": string; readonly "retiredAt": string | null; };

export type WorkflowRevisionStatus = "published" | "retired";

export type CreateWorkflowDraftRequest = { readonly "displayName": string; readonly "inputFields": ReadonlyArray<WorkflowInputFieldDefinition>; readonly "steps": ReadonlyArray<WorkflowStep>; };

export type UpdateWorkflowDraftRequest = { readonly "displayName": string; readonly "inputFields": ReadonlyArray<WorkflowInputFieldDefinition>; readonly "steps": ReadonlyArray<WorkflowStep>; readonly "expectedVersion": number; };

export type CloneWorkflowDraftRequest = { readonly "revisionId": string; readonly "expectedDefinitionVersion": number; };

export type WorkflowVersionCommand = { readonly "expectedVersion": number; };

export type WorkflowValidationIssue = { readonly "code": "invalid_value" | "invalid_selector" | "forward_reference" | "type_mismatch" | "resource_limit" | "agent_run_limit"; readonly "path": string; };

export type WorkflowValidationResult = { readonly "valid": boolean; readonly "issues": ReadonlyArray<WorkflowValidationIssue>; readonly "validatedVersion": number; };

export type WorkflowInputValue = BoundedWorkflowText | string;

export type WorkflowInstanceInput = Readonly<Record<string, WorkflowInputValue>>;

export type StartWorkflowInstanceRequest = { readonly "revisionId": string; readonly "input": WorkflowInstanceInput; };

export type WorkflowAgentResult = { readonly "status": "completed"; readonly "output": BoundedWorkflowText; };

export type WorkflowApprovalResult = { readonly "decision": "approved" | "rejected" | "expired"; readonly "decidedAt": string; };

export type WorkflowNotificationReceipt = { readonly "notificationId": OpaqueWorkflowIdentifier; readonly "status": "inbox_available"; };

export type WorkflowWaitResult = { readonly "resumedAt": string; };

export type WorkflowStepResult = WorkflowAgentResult | WorkflowApprovalResult | WorkflowNotificationReceipt | WorkflowWaitResult;

export type CreateWorkflowApproval = { readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "workflowDisplayName": string; readonly "nextStepKind": WorkflowApprovalNextStepKind; readonly "consequence": WorkflowApprovalConsequence; readonly "consequenceCopy": WorkflowApprovalConsequenceCopy; readonly "ownerScopeId": OpaqueWorkflowIdentifier; readonly "workspaceScopeId": OpaqueWorkflowIdentifier; readonly "expiresAt": string; };

export type CreateWorkflowNotification = { readonly "workflowId": string; readonly "workflowRevisionId": string; readonly "workflowInstanceId": string; readonly "workflowStepOrdinal": number; readonly "workflowStepExecutionId": string; readonly "workflowResultId": string; };

export type WorkflowInstanceStatus = "queued" | "running" | "waiting_for_time" | "waiting_for_approval" | "waiting_for_resolution" | "resolution_required" | "cancel_requested" | "terminal";

export type WorkflowTerminalOutcome = "completed" | "canceled" | "failed";

export type WorkflowStepStatus = "pending" | "running" | "waiting_for_time" | "waiting_for_approval" | "failed_replayable" | "resolution_required" | "completed" | "rejected" | "expired" | "canceled" | "failed";

export type WorkflowEffectOutcome = "not_attempted" | "completed" | "definitively_failed" | "unknown";

export type WorkflowRecoveryCapability = "request_replay" | "settle_failed" | "reconcile" | "cancel";

export type WorkflowStepKind = "agent_run" | "owner_approval" | "owner_notification" | "wait_until";

export type WorkflowStepState = { readonly "ordinal": number; readonly "kind": WorkflowStepKind; readonly "stepExecutionId"?: string; readonly "status": WorkflowStepStatus; readonly "effectOutcome": WorkflowEffectOutcome; readonly "recoveryCapabilities": ReadonlyArray<WorkflowRecoveryCapability>; readonly "replayUsed": boolean; readonly "result": WorkflowStepResult | null; readonly "startedAt": string | null; readonly "settledAt": string | null; };

export type WorkflowCompletedEffect = { readonly "stepOrdinal": number; readonly "stepKind": WorkflowStepKind; };

export type WorkflowCheckpointStatus = "current" | "settled";

export type WorkflowCheckpointSummary = { readonly "id": string; readonly "stepOrdinal": number; readonly "status": WorkflowCheckpointStatus; readonly "version": number; readonly "createdAt": string; };

export type WorkflowInstance = { readonly "id": string; readonly "workflowId": string; readonly "revisionId": string; readonly "input": WorkflowInstanceInput; readonly "status": WorkflowInstanceStatus; readonly "terminalOutcome": WorkflowTerminalOutcome | null; readonly "currentStepOrdinal": number | null; readonly "steps": ReadonlyArray<WorkflowStepState>; readonly "completedEffects": ReadonlyArray<WorkflowCompletedEffect>; readonly "checkpoints": ReadonlyArray<WorkflowCheckpointSummary>; readonly "result": WorkflowStepResult | null; readonly "version": number; readonly "admittedAt": string; readonly "deadlineAt": string; readonly "updatedAt": string; readonly "terminalAt": string | null; };

export type WorkflowInstanceSummary = { readonly "id": string; readonly "workflowId": string; readonly "revisionId": string; readonly "status": WorkflowInstanceStatus; readonly "terminalOutcome": WorkflowTerminalOutcome | null; readonly "currentStepOrdinal": number | null; readonly "completedEffects": ReadonlyArray<WorkflowCompletedEffect>; readonly "version": number; readonly "admittedAt": string; readonly "deadlineAt": string; readonly "updatedAt": string; readonly "terminalAt": string | null; };

export type WorkflowInstancePage = { readonly "items": ReadonlyArray<WorkflowInstanceSummary>; readonly "nextCursor": string | null; };

export type WorkflowResolutionAction = "request_replay" | "settle_failed" | "reconcile_completed" | "reconcile_failed";

export type ResolveWorkflowInstanceRequest = { readonly "action": WorkflowResolutionAction; readonly "stepExecutionId": string; readonly "expectedVersion": number; };

export type WorkflowDeletionScope = "draft" | "retired_definition" | "published_revision" | "terminal_instance_state" | "terminal_instance_history" | "terminal_instance_result" | "terminal_instance_checkpoints";

export type DeleteWorkflowDraftRequest = { readonly "scope": "draft"; readonly "expectedVersion": number; };

export type DeleteWorkflowDefinitionRequest = { readonly "scope": "retired_definition"; readonly "expectedVersion": number; };

export type DeleteWorkflowRevisionRequest = { readonly "scope": "published_revision"; readonly "expectedVersion": number; };

export type DeleteWorkflowInstanceStateRequest = { readonly "scope": "terminal_instance_state"; readonly "expectedVersion": number; };

export type DeleteWorkflowInstanceHistoryRequest = { readonly "scope": "terminal_instance_history"; readonly "expectedVersion": number; };

export type DeleteWorkflowInstanceResultRequest = { readonly "scope": "terminal_instance_result"; readonly "expectedVersion": number; };

export type DeleteWorkflowInstanceCheckpointsRequest = { readonly "scope": "terminal_instance_checkpoints"; readonly "expectedVersion": number; };

export type WorkflowDeletionReceipt = { readonly "scope": WorkflowDeletionScope; readonly "deleted": boolean; readonly "tombstoneRetained": boolean; readonly "deletedAt": string; };

export type WorkflowStreamEvent = WorkflowDefinitionLifecycleEvent | WorkflowInstanceLifecycleEvent | WorkflowStepLifecycleEvent | WorkflowRetentionLifecycleEvent | WorkflowHeartbeatEvent;

export type WorkflowDefinitionLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "workflow.revision.published" | "workflow.revision.retired" | "workflow.definition.retired"; readonly "workflowId": string; readonly "revisionId": string | null; readonly "version": number; readonly "occurredAt": string; };

export type WorkflowInstanceLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "workflow.instance.admitted" | "workflow.instance.status_changed" | "workflow.instance.terminal"; readonly "workflowId": string; readonly "revisionId": string; readonly "instanceId": string; readonly "instanceStatus": WorkflowInstanceStatus; readonly "terminalOutcome": WorkflowTerminalOutcome | null; readonly "currentStepOrdinal": number | null; readonly "version": number; readonly "occurredAt": string; };

export type WorkflowStepLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "workflow.step.status_changed" | "workflow.step.reconciled"; readonly "workflowId": string; readonly "revisionId": string; readonly "instanceId": string; readonly "stepExecutionId": string; readonly "stepOrdinal": number; readonly "stepKind": WorkflowStepKind; readonly "stepStatus": WorkflowStepStatus; readonly "effectOutcome": WorkflowEffectOutcome; readonly "recoveryCapabilities": ReadonlyArray<WorkflowRecoveryCapability>; readonly "instanceVersion": number; readonly "occurredAt": string; };

export type WorkflowRetentionLifecycleEvent = { readonly "schemaVersion": 1; readonly "eventId": string; readonly "eventType": "workflow.retention.deleted"; readonly "workflowId": string; readonly "revisionId": string | null; readonly "instanceId": string | null; readonly "deletionScope": WorkflowDeletionScope; readonly "tombstoneRetained": boolean; readonly "version": number; readonly "occurredAt": string; };

export type WorkflowHeartbeatEvent = { readonly "schemaVersion": 1; readonly "eventType": "heartbeat"; readonly "occurredAt": string; };

export type BriefingScheduleStatus = "active" | "paused" | "deleted";

export type BriefingOccurrenceStatus = "scheduled" | "admitted" | "running" | "completed" | "partial" | "failed" | "canceled" | "skipped" | "unknown";

export type BriefingResultStatus = "completed" | "partial" | "failed" | "canceled" | "unknown" | "deleted";

export type BriefingSourceCompleteness = "complete" | "partial" | "unavailable" | "unknown";

export type BriefingDeletionScope = "schedule" | "occurrence_history" | "result_content";

export type BriefingCapabilities = { readonly "executionPolicyRevisionId": "e80e8c61-575a-5a8c-862e-0c7cc91baa61"; readonly "executionPolicyRevision": "briefing-execution-v1"; readonly "deadlineSeconds": 300; readonly "maxOutputTokens": 16384; readonly "maxOutputChars": 32768; readonly "cadenceKind": "daily"; readonly "memoryEnabled": false; readonly "toolsEnabled": false; };

export type BriefingDailyCadence = { readonly "kind": "daily"; readonly "localTime": string; readonly "timeZone": ClientTimeZone; };

export type BriefingSourceGrants = { readonly "includeReminders": true; readonly "calendarIds": ReadonlyArray<string>; readonly "documentIds": ReadonlyArray<string>; };

export type BriefingExecutionPolicyReferences = { readonly "executionPolicyRevisionId": string; readonly "promptBundleRevisionId": string; readonly "modelPolicyRevisionId": string; readonly "toolPolicyRevisionId": string; };

export type CreateBriefingScheduleRequest = { readonly "displayName": string; readonly "cadence": BriefingDailyCadence; readonly "sources": BriefingSourceGrants; readonly "agentRevisionId": string; readonly "executionPolicies": BriefingExecutionPolicyReferences; };

export type BriefingSchedule = { readonly "id": string; readonly "displayName": string; readonly "status": BriefingScheduleStatus; readonly "version": number; readonly "cadence": BriefingDailyCadence; readonly "sources": BriefingSourceGrants; readonly "agentRevisionId": string; readonly "executionPolicies": BriefingExecutionPolicyReferences; readonly "nextDueAt": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "deletedAt": string | null; };

export type BriefingSchedulePage = { readonly "items": ReadonlyArray<BriefingSchedule>; readonly "nextCursor": string | null; };

export type BriefingVersionCommand = { readonly "expectedVersion": number; };

export type BriefingOccurrence = { readonly "id": string; readonly "scheduleId": string; readonly "sequence": number; readonly "status": BriefingOccurrenceStatus; readonly "version": number; readonly "dueAt": string; readonly "dueLocalDate": string; readonly "dueLocalTime": string; readonly "timeZone": ClientTimeZone; readonly "sourceCompleteness": BriefingSourceCompleteness; readonly "runId": string | null; readonly "resultId": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "startedAt": string | null; readonly "finishedAt": string | null; readonly "trigger"?: "scheduled" | "manual"; };

export type BriefingOccurrencePage = { readonly "items": ReadonlyArray<BriefingOccurrence>; readonly "nextCursor": string | null; };

export type BriefingResult = { readonly "id": string; readonly "scheduleId": string; readonly "occurrenceId": string; readonly "runId": string | null; readonly "status": BriefingResultStatus; readonly "version": number; readonly "sourceCompleteness": BriefingSourceCompleteness; readonly "content": string | null; readonly "createdAt": string; readonly "updatedAt": string; readonly "deletedAt": string | null; };

export type DeleteBriefingScheduleRequest = { readonly "scope": "schedule"; readonly "expectedVersion": number; };

export type DeleteBriefingHistoryRequest = { readonly "scope": "occurrence_history"; readonly "expectedScheduleVersion": number; };

export type DeleteBriefingResultRequest = { readonly "scope": "result_content"; readonly "expectedVersion": number; };

export type BriefingDeletionReceipt = { readonly "deletionId": string; readonly "scope": BriefingDeletionScope; readonly "scheduleId": string; readonly "occurrenceId": string | null; readonly "resultId": string | null; readonly "deletedAt": string; };

export type DocumentAttachmentReference = { readonly "kind": "document"; readonly "documentId": string; };

export type ImageAttachmentReference = { readonly "kind": "image"; readonly "attachmentId": string; };

export type AttachmentReference = DocumentAttachmentReference | ImageAttachmentReference;

export type MessageAttachmentInput = ReadonlyArray<AttachmentReference>;

export type AttachmentAvailability = "available" | "unavailable";

export type AttachmentSummaryMediaType = DocumentMediaType | AttachmentMediaType;

export type AvailableMessageAttachmentSummary = { readonly "linkId": string; readonly "kind": "document" | "image"; readonly "sourceId": string; readonly "displayFilename": string; readonly "mediaType": AttachmentSummaryMediaType; readonly "byteCount": number; readonly "availability": "available"; readonly "width"?: number; readonly "height"?: number; };

export type UnavailableMessageAttachmentSummary = { readonly "linkId": string; readonly "kind": "document" | "image"; readonly "sourceId": string; readonly "displayFilename": "Attachment unavailable"; readonly "mediaType": "application/octet-stream"; readonly "byteCount": 0; readonly "availability": "unavailable"; };

export type MessageAttachmentSummary = AvailableMessageAttachmentSummary | UnavailableMessageAttachmentSummary;

export type AttachmentStatus = "uploading" | "processing" | "ready" | "failed" | "deleting";

export type AttachmentMediaType = "image/png" | "image/jpeg" | "image/webp";

export type AttachmentFailure = { readonly "code": string; readonly "retryable": boolean; };

export type CreateAttachmentUploadRequest = { readonly "filename": string; readonly "mediaType": AttachmentMediaType; readonly "byteCount": number; };

export type AttachmentUploadSession = { readonly "id": string; readonly "attachmentId": string; readonly "filename": string; readonly "mediaType": AttachmentMediaType; readonly "byteCount": number; readonly "status": "uploading"; readonly "version": number; readonly "createdAt": string; readonly "expiresAt": string; };

export type AttachmentPage = { readonly "items": ReadonlyArray<AttachmentDetail>; readonly "nextCursor": string | null; };

export type AttachmentDetail = { readonly "id": string; readonly "filename": string; readonly "mediaType": AttachmentMediaType; readonly "byteCount": number; readonly "status": AttachmentStatus; readonly "failure": AttachmentFailure | null; readonly "version": number; readonly "width": number | null; readonly "height": number | null; readonly "createdAt": string; readonly "updatedAt": string; };

export type AttachmentUploadReceipt = { readonly "attachment": AttachmentDetail; };

export type AttachmentTransitionRequest = { readonly "expectedVersion": number; };

export type AttachmentDeletionReceipt = { readonly "attachmentId": string; readonly "status": "deleting"; readonly "version": number; readonly "acceptedAt": string; };

export type DocumentStatus = "uploading" | "queued" | "processing" | "ready" | "failed" | "deleting";

export type DocumentMediaType = "application/pdf" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document" | "text/markdown" | "text/plain";

export type DocumentFailure = { readonly "code": string; readonly "retryable": boolean; };

export type CreateDocumentUploadRequest = { readonly "filename": string; readonly "mediaType": DocumentMediaType; readonly "byteCount": number; };

export type DocumentUploadSession = { readonly "id": string; readonly "documentId": string; readonly "filename": string; readonly "mediaType": DocumentMediaType; readonly "byteCount": number; readonly "status": "uploading"; readonly "version": number; readonly "createdAt": string; readonly "expiresAt": string; };

export type DocumentPage = { readonly "items": ReadonlyArray<DocumentSummary>; readonly "nextCursor": string | null; };

export type DocumentSummary = { readonly "id": string; readonly "filename": string; readonly "mediaType": DocumentMediaType; readonly "byteCount": number; readonly "status": DocumentStatus; readonly "failure": DocumentFailure | null; readonly "version": number; readonly "createdAt": string; readonly "updatedAt": string; };

export type DocumentDetail = { readonly "id": string; readonly "filename": string; readonly "mediaType": DocumentMediaType; readonly "byteCount": number; readonly "status": DocumentStatus; readonly "failure": DocumentFailure | null; readonly "version": number; readonly "extractedTextLength": number; readonly "chunkCount": number; readonly "createdAt": string; readonly "updatedAt": string; };

export type DocumentPreview = { readonly "documentId": string; readonly "text": string; readonly "truncated": boolean; readonly "totalCharacters": number; };

export type DocumentPassage = { readonly "documentId": string; readonly "filename": string; readonly "locator": string; readonly "before": string; readonly "text": string; readonly "after": string; };

export type DocumentCollection = { readonly "id": string; readonly "name": string; readonly "documentCount": number; readonly "readyDocumentCount": number; readonly "createdAt": string; readonly "updatedAt": string; };

export type DocumentCollectionList = { readonly "items": ReadonlyArray<DocumentCollection>; };

export type CreateDocumentCollectionRequest = { readonly "name": string; };

export type RenameDocumentCollectionRequest = { readonly "name": string; };

export type DocumentCollectionMembershipRequest = { readonly "documentIds": ReadonlyArray<string>; };

export type DocumentUploadReceipt = { readonly "document": DocumentDetail; readonly "duplicate": boolean; };

export type SearchDocumentsRequest = { readonly "query": string; readonly "cursor"?: string; readonly "limit"?: number; readonly "mediaType"?: DocumentMediaType; };

export type DocumentPageLocator = { readonly "kind": "page"; readonly "pageNumber": number; };

export type DocumentSectionLocator = { readonly "kind": "section"; readonly "sectionOrdinal": number; readonly "heading": string | null; };

export type DocumentLocator = DocumentPageLocator | DocumentSectionLocator;

export type DocumentCitation = { readonly "documentId": string; readonly "displayLabel": string; readonly "locator": string; };

export type DocumentSearchResult = { readonly "evidenceId": string; readonly "documentId": string; readonly "displayName": string; readonly "excerpt": string; readonly "locator": DocumentLocator; readonly "score": number; };

export type DocumentSearchResultPage = { readonly "items": ReadonlyArray<DocumentSearchResult>; readonly "nextCursor": string | null; };

export type DocumentTransitionRequest = { readonly "expectedVersion": number; };

export type DocumentDeletionReceipt = { readonly "documentId": string; readonly "status": "deleting"; readonly "version": number; readonly "acceptedAt": string; };

export type CalendarConnectionStatus = "disconnected" | "connecting" | "connected" | "reauthorization_required" | "revocation_uncertain" | "disabled" | "unavailable";

export type CalendarRecoveryAction = "connect" | "complete_connection" | "retry" | "reauthorize" | "disconnect" | "wait" | "contact_administrator";

export type CalendarFailureCategory = "authorization" | "validation" | "callback_rejected" | "provider_auth" | "provider_rate_limit" | "provider_unavailable" | "calendar_unavailable" | "dependency_unavailable" | "deadline_exceeded" | "revocation_uncertain";

export type CalendarErrorEnvelope = { readonly "type": string; readonly "title": string; readonly "status": number; readonly "category": CalendarFailureCategory; readonly "detail": string; readonly "retryable": boolean; readonly "recoveryAction": CalendarRecoveryAction; readonly "traceId": string; };

export type CalendarConnectionError = { readonly "category": CalendarFailureCategory; readonly "message": string; readonly "retryable": boolean; readonly "recoveryAction": CalendarRecoveryAction; readonly "occurredAt": string; };

export type CalendarConnectionAction = "connect" | "complete_connection" | "reauthorize" | "disconnect";

export type CalendarConnection = { readonly "status": CalendarConnectionStatus; readonly "readsEnabled": boolean; readonly "selectedCalendarCount": number; readonly "connectedAt": string | null; readonly "updatedAt": string; readonly "lastError": CalendarConnectionError | null; readonly "availableActions": ReadonlyArray<CalendarConnectionAction>; };

export type CalendarAuthorizationStart = { readonly "connection": CalendarConnection; readonly "authorizationPath": string; readonly "expiresAt": string; };

export type SelectableCalendar = { readonly "id": string; readonly "displayName": string; readonly "timeZone": ClientTimeZone; readonly "selected": boolean; readonly "discoveredAt": string; };

export type SelectableCalendarPage = { readonly "items": ReadonlyArray<SelectableCalendar>; readonly "nextCursor": string | null; readonly "selectionVersion": number; readonly "observedAt": string; };

export type ReplaceCalendarSelectionRequest = { readonly "calendarIds": ReadonlyArray<string>; readonly "expectedVersion": number; };

export type CalendarSelection = { readonly "calendarIds": ReadonlyArray<string>; readonly "version": number; readonly "updatedAt": string; };

export type CalendarEventQuery = { readonly "rangeStart": string; readonly "rangeEnd": string; readonly "displayTimeZone": ClientTimeZone; readonly "calendarIds": ReadonlyArray<string>; readonly "limit"?: number; readonly "cursor"?: string; readonly "timeoutMs"?: number; };

export type CalendarEventAvailability = "busy" | "free";

export type TimedCalendarEvent = { readonly "kind": "timed"; readonly "id": string; readonly "calendarId": string; readonly "title": string; readonly "description": string | null; readonly "location": string | null; readonly "availability": CalendarEventAvailability; readonly "startInstant": string; readonly "endInstant": string; readonly "eventTimeZone": ClientTimeZone; readonly "displayTimeZone": ClientTimeZone; readonly "spansMultipleDays": boolean; };

export type AllDayCalendarEvent = { readonly "kind": "all_day"; readonly "id": string; readonly "calendarId": string; readonly "title": string; readonly "description": string | null; readonly "location": string | null; readonly "availability": CalendarEventAvailability; readonly "startDate": string; readonly "endDateExclusive": string; readonly "eventTimeZone": ClientTimeZone; readonly "displayTimeZone": ClientTimeZone; readonly "spansMultipleDays": boolean; };

export type CalendarEvent = TimedCalendarEvent | AllDayCalendarEvent;

export type CalendarReadWarning = { readonly "calendarId": string; readonly "category": CalendarFailureCategory; readonly "retryable": boolean; readonly "recoveryAction": CalendarRecoveryAction; };

export type CalendarEventPage = { readonly "rangeStart": string; readonly "rangeEnd": string; readonly "displayTimeZone": ClientTimeZone; readonly "items": ReadonlyArray<CalendarEvent>; readonly "nextCursor": string | null; readonly "partial": boolean; readonly "warnings": ReadonlyArray<CalendarReadWarning>; readonly "retrievedAt": string; };

export type CalendarConflictQuery = { readonly "rangeStart": string; readonly "rangeEnd": string; readonly "displayTimeZone": ClientTimeZone; readonly "calendarIds": ReadonlyArray<string>; readonly "conflictLimit"?: number; readonly "cursor"?: string; readonly "timeoutMs"?: number; };

export type CalendarConflictEventReference = { readonly "eventId": string; readonly "calendarId": string; };

export type CalendarConflictRelationship = "overlaps" | "contains" | "contained_by" | "same_interval";

export type CalendarConflict = { readonly "left": CalendarConflictEventReference; readonly "right": CalendarConflictEventReference; readonly "relationship": CalendarConflictRelationship; readonly "overlapStart": string; readonly "overlapEnd": string; };

export type CalendarConflictPage = { readonly "rangeStart": string; readonly "rangeEnd": string; readonly "displayTimeZone": ClientTimeZone; readonly "items": ReadonlyArray<CalendarConflict>; readonly "nextCursor": string | null; readonly "partial": boolean; readonly "warnings": ReadonlyArray<CalendarReadWarning>; readonly "evaluatedAt": string; };

export type VersionedCommand = { readonly "expectedVersion": number; };

export type ResearchMode = "quick" | "auto" | "deep" | "agent_led";

export type ResearchStage = "queued" | "planning" | "searching" | "fetching" | "validating_evidence" | "synthesizing" | "persisting" | "draining" | "terminal";

export type ResearchOutcome = "completed" | "partial" | "budget_exhausted" | "failed" | "canceled" | "interrupted";

export type ResearchFailureClass = "provider_disabled" | "provider_unavailable" | "validation_failed" | "authorization_denied" | "quota_exceeded" | "timeout" | "execution_failed" | "cleanup_failed" | "cleanup_unknown";

export type ContentDeletionState = "active" | "deletion_pending" | "deletion_failed" | "cleanup_unknown" | "deleted";

export type ResearchAdmissionState = "admitted" | "rejected";

export type ResearchBudget = { readonly "wallTimeSeconds": number; readonly "fetchedSources": number; readonly "searchRequests": number; readonly "browserPages": number; readonly "modelCalls": number; };

export type ResearchBudgetConsumption = { readonly "wallTimeSeconds": number; readonly "fetchedSources": number; readonly "searchRequests": number; readonly "browserPages": number; readonly "modelCalls": number; };

export type ResearchModeEnvelope = { readonly "mode": ResearchMode; readonly "maximum": ResearchBudget; readonly "defaults": ResearchBudget; };

export type ResearchSettings = { readonly "version": number; readonly "presets": ReadonlyArray<ResearchModeEnvelope>; readonly "updatedAt": string; };

export type ReplaceResearchSettingsRequest = { readonly "expectedVersion": number; readonly "presets": ReadonlyArray<{ readonly "mode": ResearchMode; readonly "defaults": ResearchBudget; }>; };

export type CreateResearchRequest = { readonly "question": string; readonly "mode": ResearchMode; readonly "budget"?: ResearchBudget; readonly "seedUrls"?: ReadonlyArray<string>; readonly "domains"?: ReadonlyArray<string>; };

export type ResearchAdmission = { readonly "researchId": string; readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "admissionState": ResearchAdmissionState; readonly "admittedBudget": ResearchBudget; readonly "version": number; readonly "createdAt": string; };

export type ResearchCapabilities = { readonly "canCancel": boolean; readonly "canExtend": boolean; readonly "canDelete": boolean; readonly "canRetryCleanup": boolean; readonly "canReconcileCleanup": boolean; };

export type ResearchSummary = { readonly "id": string; readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "stage": ResearchStage; readonly "outcome": ResearchOutcome | null; readonly "contentState": ContentDeletionState; readonly "version": number; readonly "capabilities": ResearchCapabilities; readonly "createdAt": string; readonly "updatedAt": string; readonly "finishedAt": string | null; };

export type ActiveResearchDetail = { readonly "id": string; readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "stage": ResearchStage; readonly "outcome": ResearchOutcome | null; readonly "contentState": "active"; readonly "version": number; readonly "capabilities": ResearchCapabilities; readonly "createdAt": string; readonly "updatedAt": string; readonly "finishedAt": string | null; readonly "question": string; readonly "admittedBudget": ResearchBudget; readonly "consumedBudget": ResearchBudgetConsumption; readonly "extensionAccepted": boolean; readonly "sourceCount": number; readonly "failureClass": ResearchFailureClass | null; readonly "artifactRefs": ReadonlyArray<OpaqueArtifactReference>; readonly "citations": ReadonlyArray<WebCitation>; };

export type DeletedResearchTombstone = { readonly "id": string; readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "stage": ResearchStage; readonly "outcome": ResearchOutcome | null; readonly "contentState": "deletion_pending" | "deletion_failed" | "cleanup_unknown" | "deleted"; readonly "version": number; readonly "capabilities": ResearchCapabilities; readonly "createdAt": string; readonly "updatedAt": string; readonly "finishedAt": string | null; readonly "tombstoneLabel": "Research source deleted"; };

export type ResearchDetail = ActiveResearchDetail | DeletedResearchTombstone;

export type ResearchPage = { readonly "items": ReadonlyArray<ResearchSummary>; readonly "nextCursor": string | null; };

export type ResearchEvidence = { readonly "sourceId": string; readonly "label": string; readonly "url": string; readonly "publisher": string | null; readonly "retrievedAt": string; readonly "mediaType": "text/html" | "application/xhtml+xml" | "text/plain"; readonly "extractionMethod": "static" | "browser"; readonly "freshnessAt": string | null; readonly "locators": ReadonlyArray<string>; };

export type ResearchEvidencePage = { readonly "items": ReadonlyArray<ResearchEvidence>; readonly "nextCursor": string | null; };

export type ResearchEvidencePassages = { readonly "sourceId": string; readonly "label": string; readonly "url": string; readonly "publisher": string | null; readonly "retrievedAt": string; readonly "locator": string | null; readonly "excerpts": ReadonlyArray<string>; readonly "truncated": boolean; };

export type ExtendResearchRequest = { readonly "expectedVersion": number; readonly "cumulativeBudget": ResearchBudget; };

export type DeleteResearchRequest = { readonly "expectedVersion": number; readonly "deleteLinkedArtifacts": boolean; };

export type GeneratedArtifactMediaType = "text/markdown; charset=utf-8" | "text/plain; charset=utf-8" | "application/json";

export type GeneratedArtifactKind = "research_report" | "research_source_manifest" | "generated_text" | "generated_data";

export type GeneratedArtifactCapabilities = { readonly "canPreview": boolean; readonly "canDownload": boolean; readonly "canDelete": boolean; readonly "canRetryCleanup": boolean; readonly "canReconcileCleanup": boolean; };

export type DeletedGeneratedArtifactCapabilities = { readonly "canPreview": false; readonly "canDownload": false; readonly "canDelete": false; readonly "canRetryCleanup": boolean; readonly "canReconcileCleanup": boolean; };

export type GeneratedArtifactLineage = { readonly "taskId": string | null; readonly "runId": string | null; readonly "conversationId": string | null; readonly "workspaceId": string | null; };

export type GeneratedArtifactRevision = { readonly "revision": number; readonly "mediaType": GeneratedArtifactMediaType; readonly "sha256": string; readonly "byteCount": number; readonly "creatorComponent": string; readonly "previousRevision": number | null; readonly "createdAt": string; };

export type GeneratedArtifactIntegrityTruth = { readonly "revision": number; readonly "sha256": string; readonly "byteCount": number; readonly "createdAt": string; };

export type ActiveGeneratedArtifactSummary = { readonly "id": string; readonly "kind": GeneratedArtifactKind; readonly "title": string; readonly "mediaType": GeneratedArtifactMediaType; readonly "contentState": "active"; readonly "currentRevision": number; readonly "version": number; readonly "capabilities": GeneratedArtifactCapabilities; readonly "createdAt": string; readonly "updatedAt": string; };

export type ActiveGeneratedArtifactDetail = { readonly "id": string; readonly "kind": GeneratedArtifactKind; readonly "title": string; readonly "mediaType": GeneratedArtifactMediaType; readonly "contentState": "active"; readonly "currentRevision": number; readonly "version": number; readonly "capabilities": GeneratedArtifactCapabilities; readonly "createdAt": string; readonly "updatedAt": string; readonly "lineage": GeneratedArtifactLineage; readonly "revision": GeneratedArtifactRevision; };

export type DeletedGeneratedArtifactTombstone = { readonly "id": string; readonly "kind": GeneratedArtifactKind; readonly "title": null; readonly "mediaType": null; readonly "contentState": "deletion_pending" | "deletion_failed" | "cleanup_unknown" | "deleted"; readonly "currentRevision": number; readonly "version": number; readonly "capabilities": DeletedGeneratedArtifactCapabilities; readonly "createdAt": string; readonly "updatedAt": string; readonly "lineage": GeneratedArtifactLineage; readonly "integrity": GeneratedArtifactIntegrityTruth; readonly "deletionAuditId": string; };

export type GeneratedArtifactSummary = ActiveGeneratedArtifactSummary | DeletedGeneratedArtifactTombstone;

export type GeneratedArtifactDetail = ActiveGeneratedArtifactDetail | DeletedGeneratedArtifactTombstone;

export type GeneratedArtifactPage = { readonly "items": ReadonlyArray<GeneratedArtifactSummary>; readonly "nextCursor": string | null; };

export type GeneratedArtifactPreview = { readonly "artifactId": string; readonly "revision": number; readonly "mediaType": GeneratedArtifactMediaType; readonly "text": string; readonly "truncated": boolean; };

export type TaskSourceKind = "research" | "workflow_instance" | "briefing_occurrence" | "document_processing" | "memory_reindex";

export type TaskNormalizedStatus = "queued" | "running" | "waiting" | "completed" | "failed" | "canceled" | "unknown";

export type TaskCapabilities = { readonly "canCancel": boolean; readonly "canRetry": boolean; readonly "hasSourceDetail": boolean; };

export type DurableTaskSummary = { readonly "id": string; readonly "sourceKind": TaskSourceKind; readonly "sourceId": string; readonly "sourceVersion": number; readonly "status": TaskNormalizedStatus; readonly "sourceStatus": string; readonly "sourceOutcome": string | null; readonly "stage": string | null; readonly "progress": number | null; readonly "capabilities": TaskCapabilities; readonly "routeKey": "research_detail" | "workflow_instance_detail" | "briefing_occurrence_detail" | "document_detail" | "memory_reindex_detail"; readonly "createdAt": string; readonly "updatedAt": string; };

export type DurableTaskDetail = { readonly "id": string; readonly "sourceKind": TaskSourceKind; readonly "sourceId": string; readonly "sourceVersion": number; readonly "status": TaskNormalizedStatus; readonly "sourceStatus": string; readonly "sourceOutcome": string | null; readonly "stage": string | null; readonly "progress": number | null; readonly "capabilities": TaskCapabilities; readonly "routeKey": "research_detail" | "workflow_instance_detail" | "briefing_occurrence_detail" | "document_detail" | "memory_reindex_detail"; readonly "createdAt": string; readonly "updatedAt": string; readonly "displayLabel": string | null; readonly "failureClass": string | null; readonly "recoveryAction": string | null; readonly "artifactRefs": ReadonlyArray<OpaqueArtifactReference>; };

export type DurableTaskPage = { readonly "items": ReadonlyArray<DurableTaskSummary>; readonly "nextCursor": string | null; };

export type TaskCommand = { readonly "expectedSourceVersion": number; };

export type TaskCommandReceipt = { readonly "taskId": string; readonly "command": "cancel" | "retry"; readonly "state": "accepted" | "rejected" | "unknown"; readonly "sourceVersion": number; };

export type TaskStreamEvent = { readonly "eventId": string; readonly "taskId": string; readonly "sourceKind": TaskSourceKind; readonly "sourceId": string; readonly "sourceVersion": number; readonly "occurredAt": string; };

export type OpaqueTaskReference = { readonly "taskId": string; };

export type OpaqueArtifactReference = { readonly "artifactId": string; };

export type ResearchRunOrigin = { readonly "researchId": string; readonly "taskId": string; };

export type ResearchActivity = { readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "admissionState": ResearchAdmissionState; };

export type WebCitation = { readonly "kind": "web"; readonly "sourceId": string; readonly "label": string; readonly "url": string; readonly "retrievedAt": string; readonly "locator": string | null; };

export type DeletedResearchCitation = { readonly "kind": "deleted_research"; readonly "sourceId": string; readonly "label": "Research source deleted"; };

export type ResearchCitation = WebCitation | DeletedResearchCitation;

export type ResearchToolAdmissionResult = { readonly "taskRef": OpaqueTaskReference; readonly "mode": ResearchMode; readonly "admissionState": ResearchAdmissionState; };

export type ModelVisionRequiredError = { readonly "type": string; readonly "title": string; readonly "status": 409; readonly "code": "model_vision_required"; readonly "detail": string; readonly "retryable": false; readonly "traceId": string; readonly "resource": string | null; };

export type ErrorEnvelope = { readonly "type": string; readonly "title": string; readonly "status": number; readonly "code": string; readonly "detail": string; readonly "retryable": boolean; readonly "traceId": string; readonly "resource": string | null; readonly "fieldErrors"?: ReadonlyArray<FieldError>; };

export type FieldError = { readonly "field": string; readonly "code": string; readonly "message": string; };

export type Liveness = { readonly "status": "alive"; };

export type Readiness = { readonly "status": "ready" | "degraded"; readonly "checks": Readonly<Record<string, DependencyReadiness>>; readonly "checkedAt": string; };

export type DependencyReadiness = { readonly "status": "ready" | "degraded" | "unavailable"; readonly "detail": string | null; };

export interface AuraApiOperations {
  readonly getSession: { readonly response: Session; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly startLogin: { readonly response: void; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "return_to"?: string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly completeLogin: { readonly response: void; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "code"?: string; readonly "state": string; readonly "error"?: string; readonly "error_description"?: string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly logout: { readonly response: void; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly listModels: { readonly response: ModelCatalog; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listTools: { readonly response: ToolCatalog; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listAgents: { readonly response: AgentCollection; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createAgent: { readonly response: AgentDetail; readonly body: CreateAgentRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getAgent: { readonly response: AgentDetail; readonly body: never; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly updateAgentStatus: { readonly response: AgentDetail; readonly body: UpdateAgentStatusRequest; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly createAgentRevision: { readonly response: AgentDetail; readonly body: CreateAgentRevisionRequest; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listPersonas: { readonly response: PersonaCollection; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createPersona: { readonly response: PersonaDetail; readonly body: CreatePersonaRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly previewPersona: { readonly response: PersonaPreviewResponse; readonly body: PersonaPreviewRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly getPersona: { readonly response: PersonaDetail; readonly body: never; readonly path: { readonly "persona_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly updatePersonaStatus: { readonly response: PersonaDetail; readonly body: UpdatePersonaStatusRequest; readonly path: { readonly "persona_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly createPersonaRevision: { readonly response: PersonaDetail; readonly body: CreatePersonaRevisionRequest; readonly path: { readonly "persona_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listConversations: { readonly response: ConversationPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; readonly "q"?: string; readonly "agentProfileId"?: string; readonly "modelId"?: string; readonly "runStatus"?: RunStatus; readonly "archiveState"?: ConversationArchiveState; readonly "activityFrom"?: string; readonly "activityTo"?: string; readonly "pinned"?: boolean; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createConversation: { readonly response: ConversationRunAccepted; readonly body: CreateConversationRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getConversation: { readonly response: ConversationDetail; readonly body: never; readonly path: { readonly "conversation_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly updateConversation: { readonly response: ConversationSummary; readonly body: UpdateConversationRequest; readonly path: { readonly "conversation_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listConversationBranches: { readonly response: ConversationBranchPage; readonly body: never; readonly path: { readonly "conversation_id": string; }; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createConversationBranch: { readonly response: ConversationRunAccepted; readonly body: CreateConversationBranchRequest; readonly path: { readonly "conversation_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getConversationBranch: { readonly response: ConversationBranchDetail; readonly body: never; readonly path: { readonly "conversation_id": string; readonly "branch_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createRun: { readonly response: ConversationRunAccepted; readonly body: CreateRunRequest; readonly path: { readonly "conversation_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly updateConversationMetadata: { readonly response: ConversationSummary; readonly body: UpdateConversationMetadataRequest; readonly path: { readonly "conversation_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly saveConversationMessageToLibrary: { readonly response: SavedLibraryAnswer; readonly body: never; readonly path: { readonly "conversation_id": string; readonly "message_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly cancelRun: { readonly response: Run; readonly body: never; readonly path: { readonly "run_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly retryRun: { readonly response: ConversationRunAccepted; readonly body: never; readonly path: { readonly "run_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly regenerateRun: { readonly response: ConversationRunAccepted; readonly body: RegenerateRunRequest; readonly path: { readonly "run_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly streamRunEvents: { readonly response: RunEvent; readonly body: never; readonly path: { readonly "run_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "Last-Event-ID"?: string; }; };
  readonly getRunMemoryActivity: { readonly response: RunMemoryActivitySnapshot; readonly body: never; readonly path: { readonly "run_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listMemories: { readonly response: MemoryPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; readonly "kind"?: MemoryKind; readonly "scopeType"?: MemoryCollectionScopeType; readonly "agentProfileId"?: string; readonly "status"?: MemoryLifecycleStatus; readonly "provenanceType"?: MemoryProvenanceType; readonly "confidenceMin"?: number; readonly "confidenceMax"?: number; readonly "createdFrom"?: string; readonly "createdTo"?: string; readonly "includeHistorical"?: boolean; readonly "pinned"?: boolean; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createMemory: { readonly response: MemoryDetail; readonly body: CreateMemoryRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly searchMemories: { readonly response: MemoryPage; readonly body: SearchMemoriesRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly getMemory: { readonly response: MemoryDetail; readonly body: never; readonly path: { readonly "memory_id": string; }; readonly query: { readonly "scopeType"?: MemoryScopeType; readonly "agentProfileId"?: string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly correctMemory: { readonly response: MemoryDetail; readonly body: CorrectMemoryRequest; readonly path: { readonly "memory_id": string; }; readonly query: { readonly "scopeType"?: MemoryScopeType; readonly "agentProfileId"?: string; }; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly updateMemoryStatus: { readonly response: MemoryDetail; readonly body: UpdateMemoryStatusRequest; readonly path: { readonly "memory_id": string; }; readonly query: { readonly "scopeType"?: MemoryScopeType; readonly "agentProfileId"?: string; }; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly updateMemoryPin: { readonly response: MemoryDetail; readonly body: UpdateMemoryPinRequest; readonly path: { readonly "memory_id": string; }; readonly query: { readonly "scopeType"?: MemoryScopeType; readonly "agentProfileId"?: string; }; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly purgeMemory: { readonly response: MemoryPurgeReceipt; readonly body: PurgeMemoryRequest; readonly path: { readonly "memory_id": string; }; readonly query: { readonly "scopeType"?: MemoryScopeType; readonly "agentProfileId"?: string; }; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listMemoryCandidates: { readonly response: MemoryCandidatePage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; readonly "state"?: MemoryCandidateState; readonly "action"?: MemoryCandidateAction; readonly "sensitivity"?: MemorySensitivity; readonly "runId"?: string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getMemoryCandidate: { readonly response: MemoryCandidateDetail; readonly body: never; readonly path: { readonly "candidate_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly approveMemoryCandidate: { readonly response: MemoryCandidateDecisionReceipt; readonly body: ApproveMemoryCandidateRequest; readonly path: { readonly "candidate_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly rejectMemoryCandidate: { readonly response: MemoryCandidateDecisionReceipt; readonly body: RejectMemoryCandidateRequest; readonly path: { readonly "candidate_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getMemoryModelInventory: { readonly response: MemoryModelInventory; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getMemoryModelConfiguration: { readonly response: MemoryModelConfiguration; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly updateMemoryModelConfiguration: { readonly response: MemoryModelConfiguration; readonly body: UpdateMemoryModelConfigurationRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getMemoryReindexStatus: { readonly response: MemoryReindexStatus; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly resumeMemoryReindex: { readonly response: MemoryReindexStatus; readonly body: ResumeMemoryReindexRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listAgentMemoryPolicies: { readonly response: AgentMemoryPolicyCollection; readonly body: never; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createAgentMemoryPolicy: { readonly response: AgentMemoryPolicy; readonly body: CreateAgentMemoryPolicyRequest; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly attachAgentMemoryPolicy: { readonly response: AgentDetail; readonly body: AttachAgentMemoryPolicyRequest; readonly path: { readonly "agent_profile_id": string; readonly "policy_revision_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listAgentToolPolicies: { readonly response: AgentToolPolicyCollection; readonly body: never; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createAgentToolPolicy: { readonly response: AgentToolPolicy; readonly body: CreateAgentToolPolicyRequest; readonly path: { readonly "agent_profile_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly attachAgentToolPolicy: { readonly response: AgentDetail; readonly body: AttachAgentToolPolicyRequest; readonly path: { readonly "agent_profile_id": string; readonly "tool_policy_revision_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listReminders: { readonly response: ReminderPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "view"?: ReminderListView; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createReminder: { readonly response: Reminder; readonly body: CreateReminderRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getReminder: { readonly response: Reminder; readonly body: never; readonly path: { readonly "reminder_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly completeReminder: { readonly response: Reminder; readonly body: ReminderTransitionRequest; readonly path: { readonly "reminder_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly cancelReminder: { readonly response: Reminder; readonly body: ReminderTransitionRequest; readonly path: { readonly "reminder_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly updateReminder: { readonly response: Reminder; readonly body: ReminderUpdateRequest; readonly path: { readonly "reminder_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listReminderSeries: { readonly response: ReminderSeriesPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createReminderSeries: { readonly response: ReminderSeries; readonly body: CreateReminderSeriesRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getReminderSeries: { readonly response: ReminderSeries; readonly body: never; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listReminderSeriesOccurrences: { readonly response: ReminderOccurrencePage; readonly body: never; readonly path: { readonly "series_id": string; }; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly updateReminderSeries: { readonly response: ReminderSeries; readonly body: UpdateReminderSeriesRequest; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly pauseReminderSeries: { readonly response: ReminderSeries; readonly body: ReminderSeriesTransitionRequest; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly resumeReminderSeries: { readonly response: ReminderSeries; readonly body: ReminderSeriesTransitionRequest; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly skipNextReminderSeriesOccurrence: { readonly response: ReminderSeries; readonly body: ReminderSeriesTransitionRequest; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly cancelReminderSeries: { readonly response: ReminderSeries; readonly body: ReminderSeriesTransitionRequest; readonly path: { readonly "series_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listApprovals: { readonly response: ApprovalPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "status"?: ApprovalStatus; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getApproval: { readonly response: ApprovalDetail; readonly body: never; readonly path: { readonly "approval_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly approveApproval: { readonly response: Approval; readonly body: ApprovalDecisionRequest; readonly path: { readonly "approval_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly rejectApproval: { readonly response: Approval; readonly body: ApprovalDecisionRequest; readonly path: { readonly "approval_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly streamApprovals: { readonly response: ApprovalStreamEvent; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "Last-Event-ID"?: string; }; };
  readonly listNotifications: { readonly response: NotificationPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "status"?: NotificationStatus; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getNotification: { readonly response: Notification; readonly body: never; readonly path: { readonly "notification_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly acknowledgeNotification: { readonly response: Notification; readonly body: NotificationAcknowledgeRequest; readonly path: { readonly "notification_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly acknowledgeAllNotifications: { readonly response: NotificationBulkAcknowledgement; readonly body: NotificationAcknowledgeAllRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly streamNotificationEvents: { readonly response: NotificationStreamEvent; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "Last-Event-ID"?: string; }; };
  readonly listWorkflows: { readonly response: WorkflowDefinitionPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createWorkflowDraft: { readonly response: WorkflowDraft; readonly body: CreateWorkflowDraftRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly streamWorkflowEvents: { readonly response: WorkflowStreamEvent; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "Last-Event-ID"?: string; }; };
  readonly getWorkflow: { readonly response: WorkflowDefinition; readonly body: never; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly cloneWorkflowDraft: { readonly response: WorkflowDraft; readonly body: CloneWorkflowDraftRequest; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getWorkflowDraft: { readonly response: WorkflowDraft; readonly body: never; readonly path: { readonly "workflow_id": string; readonly "draft_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly updateWorkflowDraft: { readonly response: WorkflowDraft; readonly body: UpdateWorkflowDraftRequest; readonly path: { readonly "workflow_id": string; readonly "draft_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly validateWorkflowDraft: { readonly response: WorkflowValidationResult; readonly body: WorkflowVersionCommand; readonly path: { readonly "workflow_id": string; readonly "draft_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly publishWorkflowDraft: { readonly response: WorkflowRevision; readonly body: WorkflowVersionCommand; readonly path: { readonly "workflow_id": string; readonly "draft_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getWorkflowRevision: { readonly response: WorkflowRevision; readonly body: never; readonly path: { readonly "workflow_id": string; readonly "revision_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly retireWorkflowDefinition: { readonly response: WorkflowDefinition; readonly body: WorkflowVersionCommand; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly retireWorkflowRevision: { readonly response: WorkflowRevision; readonly body: WorkflowVersionCommand; readonly path: { readonly "workflow_id": string; readonly "revision_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listWorkflowInstances: { readonly response: WorkflowInstancePage; readonly body: never; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly startWorkflowInstance: { readonly response: WorkflowInstance; readonly body: StartWorkflowInstanceRequest; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getWorkflowInstance: { readonly response: WorkflowInstance; readonly body: never; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly cancelWorkflowInstance: { readonly response: WorkflowInstance; readonly body: WorkflowVersionCommand; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly resolveWorkflowInstance: { readonly response: WorkflowInstance; readonly body: ResolveWorkflowInstanceRequest; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowDraft: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowDraftRequest; readonly path: { readonly "workflow_id": string; readonly "draft_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowDefinition: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowDefinitionRequest; readonly path: { readonly "workflow_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowRevision: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowRevisionRequest; readonly path: { readonly "workflow_id": string; readonly "revision_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowInstanceState: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowInstanceStateRequest; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowInstanceHistory: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowInstanceHistoryRequest; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowInstanceResult: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowInstanceResultRequest; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteWorkflowInstanceCheckpoints: { readonly response: WorkflowDeletionReceipt; readonly body: DeleteWorkflowInstanceCheckpointsRequest; readonly path: { readonly "workflow_id": string; readonly "instance_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getBriefingCapabilities: { readonly response: BriefingCapabilities; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listBriefingSchedules: { readonly response: BriefingSchedulePage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "status"?: BriefingScheduleStatus; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createBriefingSchedule: { readonly response: BriefingSchedule; readonly body: CreateBriefingScheduleRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getBriefingSchedule: { readonly response: BriefingSchedule; readonly body: never; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly pauseBriefingSchedule: { readonly response: BriefingSchedule; readonly body: BriefingVersionCommand; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly resumeBriefingSchedule: { readonly response: BriefingSchedule; readonly body: BriefingVersionCommand; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteBriefingSchedule: { readonly response: BriefingDeletionReceipt; readonly body: DeleteBriefingScheduleRequest; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listBriefingOccurrences: { readonly response: BriefingOccurrencePage; readonly body: never; readonly path: { readonly "schedule_id": string; }; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getBriefingOccurrence: { readonly response: BriefingOccurrence; readonly body: never; readonly path: { readonly "schedule_id": string; readonly "occurrence_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly requestBriefingNow: { readonly response: BriefingOccurrence; readonly body: BriefingVersionCommand; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteBriefingOccurrenceHistory: { readonly response: BriefingDeletionReceipt; readonly body: DeleteBriefingHistoryRequest; readonly path: { readonly "schedule_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getBriefingResult: { readonly response: BriefingResult; readonly body: never; readonly path: { readonly "result_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly deleteBriefingResult: { readonly response: BriefingDeletionReceipt; readonly body: DeleteBriefingResultRequest; readonly path: { readonly "result_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly createAttachmentUpload: { readonly response: AttachmentUploadSession; readonly body: CreateAttachmentUploadRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly uploadAttachmentContent: { readonly response: AttachmentUploadReceipt; readonly body: AuraBinaryRequestBody; readonly path: { readonly "upload_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; readonly "X-Expected-Version": string; readonly "Content-Length": string; readonly "Content-Type": string; }; };
  readonly listAttachments: { readonly response: AttachmentPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; readonly "status"?: AttachmentStatus; readonly "mediaType"?: AttachmentMediaType; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getAttachment: { readonly response: AttachmentDetail; readonly body: never; readonly path: { readonly "attachment_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly deleteAttachment: { readonly response: AttachmentDeletionReceipt; readonly body: AttachmentTransitionRequest; readonly path: { readonly "attachment_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly downloadAttachment: { readonly response: AuraBinaryResponse; readonly body: never; readonly path: { readonly "attachment_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getAttachmentPreview: { readonly response: AuraBinaryResponse; readonly body: never; readonly path: { readonly "attachment_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createDocumentUpload: { readonly response: DocumentUploadSession; readonly body: CreateDocumentUploadRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly uploadDocumentContent: { readonly response: DocumentUploadReceipt; readonly body: AuraBinaryRequestBody; readonly path: { readonly "upload_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; readonly "X-Expected-Version": string; readonly "Content-Length": string; readonly "Content-Type": string; }; };
  readonly listDocuments: { readonly response: DocumentPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; readonly "status"?: DocumentStatus; readonly "mediaType"?: DocumentMediaType; readonly "collectionId"?: string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly listDocumentCollections: { readonly response: DocumentCollectionList; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly createDocumentCollection: { readonly response: DocumentCollection; readonly body: CreateDocumentCollectionRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly renameDocumentCollection: { readonly response: DocumentCollection; readonly body: RenameDocumentCollectionRequest; readonly path: { readonly "collection_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly deleteDocumentCollection: { readonly response: void; readonly body: never; readonly path: { readonly "collection_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly addDocumentCollectionMembers: { readonly response: DocumentCollection; readonly body: DocumentCollectionMembershipRequest; readonly path: { readonly "collection_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly removeDocumentCollectionMember: { readonly response: DocumentCollection; readonly body: never; readonly path: { readonly "collection_id": string; readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly searchDocuments: { readonly response: DocumentSearchResultPage; readonly body: SearchDocumentsRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; }; };
  readonly getDocument: { readonly response: DocumentDetail; readonly body: never; readonly path: { readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly deleteDocument: { readonly response: DocumentDeletionReceipt; readonly body: DocumentTransitionRequest; readonly path: { readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly downloadDocument: { readonly response: AuraBinaryResponse; readonly body: never; readonly path: { readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getDocumentPreview: { readonly response: DocumentPreview; readonly body: never; readonly path: { readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getDocumentPassage: { readonly response: DocumentPassage; readonly body: never; readonly path: { readonly "document_id": string; }; readonly query: { readonly "locator": string; }; readonly headers: Readonly<Record<string, never>>; };
  readonly retryDocumentProcessing: { readonly response: DocumentDetail; readonly body: DocumentTransitionRequest; readonly path: { readonly "document_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getCalendarConnection: { readonly response: CalendarConnection; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly startCalendarConnection: { readonly response: CalendarAuthorizationStart; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly completeCalendarConnectionCallback: { readonly response: CalendarConnection; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly reauthorizeCalendarConnection: { readonly response: CalendarAuthorizationStart; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly disconnectCalendarConnection: { readonly response: CalendarConnection; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listSelectableCalendars: { readonly response: SelectableCalendarPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly replaceCalendarSelection: { readonly response: CalendarSelection; readonly body: ReplaceCalendarSelectionRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly queryCalendarEvents: { readonly response: CalendarEventPage; readonly body: CalendarEventQuery; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly queryCalendarConflicts: { readonly response: CalendarConflictPage; readonly body: CalendarConflictQuery; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getResearchSettings: { readonly response: ResearchSettings; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly replaceResearchSettings: { readonly response: ResearchSettings; readonly body: ReplaceResearchSettingsRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listResearchTasks: { readonly response: ResearchPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "mode"?: ResearchMode; readonly "outcome"?: ResearchOutcome; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly createResearchTask: { readonly response: ResearchAdmission; readonly body: CreateResearchRequest; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getResearchTask: { readonly response: ResearchDetail; readonly body: never; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listResearchEvidence: { readonly response: ResearchEvidencePage; readonly body: never; readonly path: { readonly "research_id": string; }; readonly query: { readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getResearchEvidencePassages: { readonly response: ResearchEvidencePassages; readonly body: never; readonly path: { readonly "research_id": string; readonly "source_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly cancelResearchTask: { readonly response: ResearchDetail; readonly body: VersionedCommand; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly extendResearchTask: { readonly response: ResearchDetail; readonly body: ExtendResearchRequest; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly deleteResearchContent: { readonly response: ResearchDetail; readonly body: DeleteResearchRequest; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly retryResearchCleanup: { readonly response: ResearchDetail; readonly body: VersionedCommand; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly reconcileResearchCleanup: { readonly response: ResearchDetail; readonly body: VersionedCommand; readonly path: { readonly "research_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listGeneratedArtifacts: { readonly response: GeneratedArtifactPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "mediaType"?: GeneratedArtifactMediaType; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getGeneratedArtifact: { readonly response: GeneratedArtifactDetail; readonly body: never; readonly path: { readonly "artifact_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly listGeneratedArtifactRevisions: { readonly response: ReadonlyArray<GeneratedArtifactRevision>; readonly body: never; readonly path: { readonly "artifact_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly restoreGeneratedArtifactRevision: { readonly response: GeneratedArtifactDetail; readonly body: VersionedCommand; readonly path: { readonly "artifact_id": string; readonly "revision": number; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly previewGeneratedArtifact: { readonly response: GeneratedArtifactPreview; readonly body: never; readonly path: { readonly "artifact_id": string; }; readonly query: { readonly "revision"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly downloadGeneratedArtifact: { readonly response: AuraBinaryResponse; readonly body: never; readonly path: { readonly "artifact_id": string; }; readonly query: { readonly "revision"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly deleteGeneratedArtifact: { readonly response: GeneratedArtifactDetail; readonly body: VersionedCommand; readonly path: { readonly "artifact_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly retryGeneratedArtifactCleanup: { readonly response: GeneratedArtifactDetail; readonly body: VersionedCommand; readonly path: { readonly "artifact_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly reconcileGeneratedArtifactCleanup: { readonly response: GeneratedArtifactDetail; readonly body: VersionedCommand; readonly path: { readonly "artifact_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly listDurableTasks: { readonly response: DurableTaskPage; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: { readonly "sourceKind"?: TaskSourceKind; readonly "status"?: TaskNormalizedStatus; readonly "updatedFrom"?: string; readonly "updatedTo"?: string; readonly "cursor"?: string; readonly "limit"?: number; }; readonly headers: Readonly<Record<string, never>>; };
  readonly getDurableTask: { readonly response: DurableTaskDetail; readonly body: never; readonly path: { readonly "task_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly streamDurableTaskEvents: { readonly response: TaskStreamEvent; readonly body: never; readonly path: { readonly "task_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "Last-Event-ID"?: string; }; };
  readonly cancelDurableTask: { readonly response: TaskCommandReceipt; readonly body: TaskCommand; readonly path: { readonly "task_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly retryDurableTask: { readonly response: TaskCommandReceipt; readonly body: TaskCommand; readonly path: { readonly "task_id": string; }; readonly query: Readonly<Record<string, never>>; readonly headers: { readonly "X-CSRF-Token": string; readonly "Idempotency-Key": string; }; };
  readonly getLiveness: { readonly response: Liveness; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
  readonly getReadiness: { readonly response: Readiness; readonly body: never; readonly path: Readonly<Record<string, never>>; readonly query: Readonly<Record<string, never>>; readonly headers: Readonly<Record<string, never>>; };
}

export type AuraOperationId = keyof AuraApiOperations;
export type AuraOperationInput<K extends AuraOperationId> = Readonly<{
  path: AuraApiOperations[K]['path'];
  query: AuraApiOperations[K]['query'];
  headers: AuraApiOperations[K]['headers'];
  body: AuraApiOperations[K]['body'];
}>;
export type AuraOperationResponse<K extends AuraOperationId> = AuraApiOperations[K]['response'];

export interface AuraOperationDescriptor {
  readonly method: string;
  readonly pathTemplate: string;
  readonly requestMode: 'none' | 'json' | 'binary';
  readonly responseMode: 'json' | 'event-stream' | 'binary';
}

export const AURA_API_OPERATIONS = {
  getSession: { method: 'GET', pathTemplate: '/api/v1/auth/session', requestMode: 'none', responseMode: 'json' },
  startLogin: { method: 'GET', pathTemplate: '/api/v1/auth/login', requestMode: 'none', responseMode: 'json' },
  completeLogin: { method: 'GET', pathTemplate: '/api/v1/auth/callback', requestMode: 'none', responseMode: 'json' },
  logout: { method: 'POST', pathTemplate: '/api/v1/auth/logout', requestMode: 'none', responseMode: 'json' },
  listModels: { method: 'GET', pathTemplate: '/api/v1/models', requestMode: 'none', responseMode: 'json' },
  listTools: { method: 'GET', pathTemplate: '/api/v1/tools', requestMode: 'none', responseMode: 'json' },
  listAgents: { method: 'GET', pathTemplate: '/api/v1/agents', requestMode: 'none', responseMode: 'json' },
  createAgent: { method: 'POST', pathTemplate: '/api/v1/agents', requestMode: 'json', responseMode: 'json' },
  getAgent: { method: 'GET', pathTemplate: '/api/v1/agents/{agent_profile_id}', requestMode: 'none', responseMode: 'json' },
  updateAgentStatus: { method: 'PATCH', pathTemplate: '/api/v1/agents/{agent_profile_id}', requestMode: 'json', responseMode: 'json' },
  createAgentRevision: { method: 'POST', pathTemplate: '/api/v1/agents/{agent_profile_id}/revisions', requestMode: 'json', responseMode: 'json' },
  listPersonas: { method: 'GET', pathTemplate: '/api/v1/personas', requestMode: 'none', responseMode: 'json' },
  createPersona: { method: 'POST', pathTemplate: '/api/v1/personas', requestMode: 'json', responseMode: 'json' },
  previewPersona: { method: 'POST', pathTemplate: '/api/v1/personas/preview', requestMode: 'json', responseMode: 'json' },
  getPersona: { method: 'GET', pathTemplate: '/api/v1/personas/{persona_profile_id}', requestMode: 'none', responseMode: 'json' },
  updatePersonaStatus: { method: 'PATCH', pathTemplate: '/api/v1/personas/{persona_profile_id}', requestMode: 'json', responseMode: 'json' },
  createPersonaRevision: { method: 'POST', pathTemplate: '/api/v1/personas/{persona_profile_id}/revisions', requestMode: 'json', responseMode: 'json' },
  listConversations: { method: 'GET', pathTemplate: '/api/v1/conversations', requestMode: 'none', responseMode: 'json' },
  createConversation: { method: 'POST', pathTemplate: '/api/v1/conversations', requestMode: 'json', responseMode: 'json' },
  getConversation: { method: 'GET', pathTemplate: '/api/v1/conversations/{conversation_id}', requestMode: 'none', responseMode: 'json' },
  updateConversation: { method: 'PATCH', pathTemplate: '/api/v1/conversations/{conversation_id}', requestMode: 'json', responseMode: 'json' },
  listConversationBranches: { method: 'GET', pathTemplate: '/api/v1/conversations/{conversation_id}/branches', requestMode: 'none', responseMode: 'json' },
  createConversationBranch: { method: 'POST', pathTemplate: '/api/v1/conversations/{conversation_id}/branches', requestMode: 'json', responseMode: 'json' },
  getConversationBranch: { method: 'GET', pathTemplate: '/api/v1/conversations/{conversation_id}/branches/{branch_id}', requestMode: 'none', responseMode: 'json' },
  createRun: { method: 'POST', pathTemplate: '/api/v1/conversations/{conversation_id}/runs', requestMode: 'json', responseMode: 'json' },
  updateConversationMetadata: { method: 'PATCH', pathTemplate: '/api/v1/conversations/{conversation_id}/metadata', requestMode: 'json', responseMode: 'json' },
  saveConversationMessageToLibrary: { method: 'POST', pathTemplate: '/api/v1/conversations/{conversation_id}/messages/{message_id}/save-to-library', requestMode: 'none', responseMode: 'json' },
  cancelRun: { method: 'POST', pathTemplate: '/api/v1/runs/{run_id}/cancel', requestMode: 'none', responseMode: 'json' },
  retryRun: { method: 'POST', pathTemplate: '/api/v1/runs/{run_id}/retry', requestMode: 'none', responseMode: 'json' },
  regenerateRun: { method: 'POST', pathTemplate: '/api/v1/runs/{run_id}/regenerate', requestMode: 'json', responseMode: 'json' },
  streamRunEvents: { method: 'GET', pathTemplate: '/api/v1/runs/{run_id}/events', requestMode: 'none', responseMode: 'event-stream' },
  getRunMemoryActivity: { method: 'GET', pathTemplate: '/api/v1/runs/{run_id}/memory-activity', requestMode: 'none', responseMode: 'json' },
  listMemories: { method: 'GET', pathTemplate: '/api/v1/memories', requestMode: 'none', responseMode: 'json' },
  createMemory: { method: 'POST', pathTemplate: '/api/v1/memories', requestMode: 'json', responseMode: 'json' },
  searchMemories: { method: 'POST', pathTemplate: '/api/v1/memories/search', requestMode: 'json', responseMode: 'json' },
  getMemory: { method: 'GET', pathTemplate: '/api/v1/memories/{memory_id}', requestMode: 'none', responseMode: 'json' },
  correctMemory: { method: 'POST', pathTemplate: '/api/v1/memories/{memory_id}/revisions', requestMode: 'json', responseMode: 'json' },
  updateMemoryStatus: { method: 'PATCH', pathTemplate: '/api/v1/memories/{memory_id}/status', requestMode: 'json', responseMode: 'json' },
  updateMemoryPin: { method: 'PATCH', pathTemplate: '/api/v1/memories/{memory_id}/pin', requestMode: 'json', responseMode: 'json' },
  purgeMemory: { method: 'POST', pathTemplate: '/api/v1/memories/{memory_id}/purge', requestMode: 'json', responseMode: 'json' },
  listMemoryCandidates: { method: 'GET', pathTemplate: '/api/v1/memory-candidates', requestMode: 'none', responseMode: 'json' },
  getMemoryCandidate: { method: 'GET', pathTemplate: '/api/v1/memory-candidates/{candidate_id}', requestMode: 'none', responseMode: 'json' },
  approveMemoryCandidate: { method: 'POST', pathTemplate: '/api/v1/memory-candidates/{candidate_id}/approve', requestMode: 'json', responseMode: 'json' },
  rejectMemoryCandidate: { method: 'POST', pathTemplate: '/api/v1/memory-candidates/{candidate_id}/reject', requestMode: 'json', responseMode: 'json' },
  getMemoryModelInventory: { method: 'GET', pathTemplate: '/api/v1/memory-model-inventory', requestMode: 'none', responseMode: 'json' },
  getMemoryModelConfiguration: { method: 'GET', pathTemplate: '/api/v1/memory-model-configuration', requestMode: 'none', responseMode: 'json' },
  updateMemoryModelConfiguration: { method: 'PUT', pathTemplate: '/api/v1/memory-model-configuration', requestMode: 'json', responseMode: 'json' },
  getMemoryReindexStatus: { method: 'GET', pathTemplate: '/api/v1/memory-reindex', requestMode: 'none', responseMode: 'json' },
  resumeMemoryReindex: { method: 'POST', pathTemplate: '/api/v1/memory-reindex/resume', requestMode: 'json', responseMode: 'json' },
  listAgentMemoryPolicies: { method: 'GET', pathTemplate: '/api/v1/agents/{agent_profile_id}/memory-policies', requestMode: 'none', responseMode: 'json' },
  createAgentMemoryPolicy: { method: 'POST', pathTemplate: '/api/v1/agents/{agent_profile_id}/memory-policies', requestMode: 'json', responseMode: 'json' },
  attachAgentMemoryPolicy: { method: 'POST', pathTemplate: '/api/v1/agents/{agent_profile_id}/memory-policies/{policy_revision_id}/attach', requestMode: 'json', responseMode: 'json' },
  listAgentToolPolicies: { method: 'GET', pathTemplate: '/api/v1/agents/{agent_profile_id}/tool-policies', requestMode: 'none', responseMode: 'json' },
  createAgentToolPolicy: { method: 'POST', pathTemplate: '/api/v1/agents/{agent_profile_id}/tool-policies', requestMode: 'json', responseMode: 'json' },
  attachAgentToolPolicy: { method: 'POST', pathTemplate: '/api/v1/agents/{agent_profile_id}/tool-policies/{tool_policy_revision_id}/attach', requestMode: 'json', responseMode: 'json' },
  listReminders: { method: 'GET', pathTemplate: '/api/v1/reminders', requestMode: 'none', responseMode: 'json' },
  createReminder: { method: 'POST', pathTemplate: '/api/v1/reminders', requestMode: 'json', responseMode: 'json' },
  getReminder: { method: 'GET', pathTemplate: '/api/v1/reminders/{reminder_id}', requestMode: 'none', responseMode: 'json' },
  completeReminder: { method: 'POST', pathTemplate: '/api/v1/reminders/{reminder_id}/complete', requestMode: 'json', responseMode: 'json' },
  cancelReminder: { method: 'POST', pathTemplate: '/api/v1/reminders/{reminder_id}/cancel', requestMode: 'json', responseMode: 'json' },
  updateReminder: { method: 'POST', pathTemplate: '/api/v1/reminders/{reminder_id}/update', requestMode: 'json', responseMode: 'json' },
  listReminderSeries: { method: 'GET', pathTemplate: '/api/v1/reminder-series', requestMode: 'none', responseMode: 'json' },
  createReminderSeries: { method: 'POST', pathTemplate: '/api/v1/reminder-series', requestMode: 'json', responseMode: 'json' },
  getReminderSeries: { method: 'GET', pathTemplate: '/api/v1/reminder-series/{series_id}', requestMode: 'none', responseMode: 'json' },
  listReminderSeriesOccurrences: { method: 'GET', pathTemplate: '/api/v1/reminder-series/{series_id}/occurrences', requestMode: 'none', responseMode: 'json' },
  updateReminderSeries: { method: 'POST', pathTemplate: '/api/v1/reminder-series/{series_id}/update', requestMode: 'json', responseMode: 'json' },
  pauseReminderSeries: { method: 'POST', pathTemplate: '/api/v1/reminder-series/{series_id}/pause', requestMode: 'json', responseMode: 'json' },
  resumeReminderSeries: { method: 'POST', pathTemplate: '/api/v1/reminder-series/{series_id}/resume', requestMode: 'json', responseMode: 'json' },
  skipNextReminderSeriesOccurrence: { method: 'POST', pathTemplate: '/api/v1/reminder-series/{series_id}/skip-next', requestMode: 'json', responseMode: 'json' },
  cancelReminderSeries: { method: 'POST', pathTemplate: '/api/v1/reminder-series/{series_id}/cancel', requestMode: 'json', responseMode: 'json' },
  listApprovals: { method: 'GET', pathTemplate: '/api/v1/approvals', requestMode: 'none', responseMode: 'json' },
  getApproval: { method: 'GET', pathTemplate: '/api/v1/approvals/{approval_id}', requestMode: 'none', responseMode: 'json' },
  approveApproval: { method: 'POST', pathTemplate: '/api/v1/approvals/{approval_id}/approve', requestMode: 'json', responseMode: 'json' },
  rejectApproval: { method: 'POST', pathTemplate: '/api/v1/approvals/{approval_id}/reject', requestMode: 'json', responseMode: 'json' },
  streamApprovals: { method: 'GET', pathTemplate: '/api/v1/approvals/stream', requestMode: 'none', responseMode: 'event-stream' },
  listNotifications: { method: 'GET', pathTemplate: '/api/v1/notifications', requestMode: 'none', responseMode: 'json' },
  getNotification: { method: 'GET', pathTemplate: '/api/v1/notifications/{notification_id}', requestMode: 'none', responseMode: 'json' },
  acknowledgeNotification: { method: 'POST', pathTemplate: '/api/v1/notifications/{notification_id}/acknowledge', requestMode: 'json', responseMode: 'json' },
  acknowledgeAllNotifications: { method: 'POST', pathTemplate: '/api/v1/notifications/acknowledge-all', requestMode: 'json', responseMode: 'json' },
  streamNotificationEvents: { method: 'GET', pathTemplate: '/api/v1/notifications/stream', requestMode: 'none', responseMode: 'event-stream' },
  listWorkflows: { method: 'GET', pathTemplate: '/api/v1/workflows', requestMode: 'none', responseMode: 'json' },
  createWorkflowDraft: { method: 'POST', pathTemplate: '/api/v1/workflows', requestMode: 'json', responseMode: 'json' },
  streamWorkflowEvents: { method: 'GET', pathTemplate: '/api/v1/workflows/stream', requestMode: 'none', responseMode: 'event-stream' },
  getWorkflow: { method: 'GET', pathTemplate: '/api/v1/workflows/{workflow_id}', requestMode: 'none', responseMode: 'json' },
  cloneWorkflowDraft: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts', requestMode: 'json', responseMode: 'json' },
  getWorkflowDraft: { method: 'GET', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts/{draft_id}', requestMode: 'none', responseMode: 'json' },
  updateWorkflowDraft: { method: 'PATCH', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts/{draft_id}', requestMode: 'json', responseMode: 'json' },
  validateWorkflowDraft: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts/{draft_id}/validate', requestMode: 'json', responseMode: 'json' },
  publishWorkflowDraft: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts/{draft_id}/publish', requestMode: 'json', responseMode: 'json' },
  getWorkflowRevision: { method: 'GET', pathTemplate: '/api/v1/workflows/{workflow_id}/revisions/{revision_id}', requestMode: 'none', responseMode: 'json' },
  retireWorkflowDefinition: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/retire', requestMode: 'json', responseMode: 'json' },
  retireWorkflowRevision: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/revisions/{revision_id}/retire', requestMode: 'json', responseMode: 'json' },
  listWorkflowInstances: { method: 'GET', pathTemplate: '/api/v1/workflows/{workflow_id}/instances', requestMode: 'none', responseMode: 'json' },
  startWorkflowInstance: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances', requestMode: 'json', responseMode: 'json' },
  getWorkflowInstance: { method: 'GET', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}', requestMode: 'none', responseMode: 'json' },
  cancelWorkflowInstance: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/cancel', requestMode: 'json', responseMode: 'json' },
  resolveWorkflowInstance: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/resolve', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowDraft: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/drafts/{draft_id}/deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowDefinition: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowRevision: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/revisions/{revision_id}/deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowInstanceState: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowInstanceHistory: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/history-deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowInstanceResult: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/result-deletions', requestMode: 'json', responseMode: 'json' },
  deleteWorkflowInstanceCheckpoints: { method: 'POST', pathTemplate: '/api/v1/workflows/{workflow_id}/instances/{instance_id}/checkpoint-deletions', requestMode: 'json', responseMode: 'json' },
  getBriefingCapabilities: { method: 'GET', pathTemplate: '/api/v1/briefing-capabilities', requestMode: 'none', responseMode: 'json' },
  listBriefingSchedules: { method: 'GET', pathTemplate: '/api/v1/briefing-schedules', requestMode: 'none', responseMode: 'json' },
  createBriefingSchedule: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules', requestMode: 'json', responseMode: 'json' },
  getBriefingSchedule: { method: 'GET', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}', requestMode: 'none', responseMode: 'json' },
  pauseBriefingSchedule: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/pause', requestMode: 'json', responseMode: 'json' },
  resumeBriefingSchedule: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/resume', requestMode: 'json', responseMode: 'json' },
  deleteBriefingSchedule: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/deletions', requestMode: 'json', responseMode: 'json' },
  listBriefingOccurrences: { method: 'GET', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/occurrences', requestMode: 'none', responseMode: 'json' },
  getBriefingOccurrence: { method: 'GET', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/occurrences/{occurrence_id}', requestMode: 'none', responseMode: 'json' },
  requestBriefingNow: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/manual-occurrences', requestMode: 'json', responseMode: 'json' },
  deleteBriefingOccurrenceHistory: { method: 'POST', pathTemplate: '/api/v1/briefing-schedules/{schedule_id}/history-deletions', requestMode: 'json', responseMode: 'json' },
  getBriefingResult: { method: 'GET', pathTemplate: '/api/v1/briefing-results/{result_id}', requestMode: 'none', responseMode: 'json' },
  deleteBriefingResult: { method: 'POST', pathTemplate: '/api/v1/briefing-results/{result_id}/deletions', requestMode: 'json', responseMode: 'json' },
  createAttachmentUpload: { method: 'POST', pathTemplate: '/api/v1/attachments/uploads', requestMode: 'json', responseMode: 'json' },
  uploadAttachmentContent: { method: 'PUT', pathTemplate: '/api/v1/attachments/uploads/{upload_id}/content', requestMode: 'binary', responseMode: 'json' },
  listAttachments: { method: 'GET', pathTemplate: '/api/v1/attachments', requestMode: 'none', responseMode: 'json' },
  getAttachment: { method: 'GET', pathTemplate: '/api/v1/attachments/{attachment_id}', requestMode: 'none', responseMode: 'json' },
  deleteAttachment: { method: 'DELETE', pathTemplate: '/api/v1/attachments/{attachment_id}', requestMode: 'json', responseMode: 'json' },
  downloadAttachment: { method: 'GET', pathTemplate: '/api/v1/attachments/{attachment_id}/content', requestMode: 'none', responseMode: 'binary' },
  getAttachmentPreview: { method: 'GET', pathTemplate: '/api/v1/attachments/{attachment_id}/preview', requestMode: 'none', responseMode: 'binary' },
  createDocumentUpload: { method: 'POST', pathTemplate: '/api/v1/documents/uploads', requestMode: 'json', responseMode: 'json' },
  uploadDocumentContent: { method: 'PUT', pathTemplate: '/api/v1/documents/uploads/{upload_id}/content', requestMode: 'binary', responseMode: 'json' },
  listDocuments: { method: 'GET', pathTemplate: '/api/v1/documents', requestMode: 'none', responseMode: 'json' },
  listDocumentCollections: { method: 'GET', pathTemplate: '/api/v1/document-collections', requestMode: 'none', responseMode: 'json' },
  createDocumentCollection: { method: 'POST', pathTemplate: '/api/v1/document-collections', requestMode: 'json', responseMode: 'json' },
  renameDocumentCollection: { method: 'PATCH', pathTemplate: '/api/v1/document-collections/{collection_id}', requestMode: 'json', responseMode: 'json' },
  deleteDocumentCollection: { method: 'DELETE', pathTemplate: '/api/v1/document-collections/{collection_id}', requestMode: 'none', responseMode: 'json' },
  addDocumentCollectionMembers: { method: 'POST', pathTemplate: '/api/v1/document-collections/{collection_id}/documents', requestMode: 'json', responseMode: 'json' },
  removeDocumentCollectionMember: { method: 'DELETE', pathTemplate: '/api/v1/document-collections/{collection_id}/documents/{document_id}', requestMode: 'none', responseMode: 'json' },
  searchDocuments: { method: 'POST', pathTemplate: '/api/v1/documents/search', requestMode: 'json', responseMode: 'json' },
  getDocument: { method: 'GET', pathTemplate: '/api/v1/documents/{document_id}', requestMode: 'none', responseMode: 'json' },
  deleteDocument: { method: 'DELETE', pathTemplate: '/api/v1/documents/{document_id}', requestMode: 'json', responseMode: 'json' },
  downloadDocument: { method: 'GET', pathTemplate: '/api/v1/documents/{document_id}/content', requestMode: 'none', responseMode: 'binary' },
  getDocumentPreview: { method: 'GET', pathTemplate: '/api/v1/documents/{document_id}/preview', requestMode: 'none', responseMode: 'json' },
  getDocumentPassage: { method: 'GET', pathTemplate: '/api/v1/documents/{document_id}/passages', requestMode: 'none', responseMode: 'json' },
  retryDocumentProcessing: { method: 'POST', pathTemplate: '/api/v1/documents/{document_id}/retry', requestMode: 'json', responseMode: 'json' },
  getCalendarConnection: { method: 'GET', pathTemplate: '/api/v1/integrations/calendar/connection', requestMode: 'none', responseMode: 'json' },
  startCalendarConnection: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/connection/start', requestMode: 'none', responseMode: 'json' },
  completeCalendarConnectionCallback: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/connection/complete', requestMode: 'none', responseMode: 'json' },
  reauthorizeCalendarConnection: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/connection/reauthorize', requestMode: 'none', responseMode: 'json' },
  disconnectCalendarConnection: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/connection/disconnect', requestMode: 'none', responseMode: 'json' },
  listSelectableCalendars: { method: 'GET', pathTemplate: '/api/v1/integrations/calendar/calendars', requestMode: 'none', responseMode: 'json' },
  replaceCalendarSelection: { method: 'PUT', pathTemplate: '/api/v1/integrations/calendar/calendars/selection', requestMode: 'json', responseMode: 'json' },
  queryCalendarEvents: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/events/query', requestMode: 'json', responseMode: 'json' },
  queryCalendarConflicts: { method: 'POST', pathTemplate: '/api/v1/integrations/calendar/conflicts/query', requestMode: 'json', responseMode: 'json' },
  getResearchSettings: { method: 'GET', pathTemplate: '/api/v1/research/settings', requestMode: 'none', responseMode: 'json' },
  replaceResearchSettings: { method: 'PUT', pathTemplate: '/api/v1/research/settings', requestMode: 'json', responseMode: 'json' },
  listResearchTasks: { method: 'GET', pathTemplate: '/api/v1/research', requestMode: 'none', responseMode: 'json' },
  createResearchTask: { method: 'POST', pathTemplate: '/api/v1/research', requestMode: 'json', responseMode: 'json' },
  getResearchTask: { method: 'GET', pathTemplate: '/api/v1/research/{research_id}', requestMode: 'none', responseMode: 'json' },
  listResearchEvidence: { method: 'GET', pathTemplate: '/api/v1/research/{research_id}/evidence', requestMode: 'none', responseMode: 'json' },
  getResearchEvidencePassages: { method: 'GET', pathTemplate: '/api/v1/research/{research_id}/evidence/{source_id}', requestMode: 'none', responseMode: 'json' },
  cancelResearchTask: { method: 'POST', pathTemplate: '/api/v1/research/{research_id}/cancel', requestMode: 'json', responseMode: 'json' },
  extendResearchTask: { method: 'POST', pathTemplate: '/api/v1/research/{research_id}/extensions', requestMode: 'json', responseMode: 'json' },
  deleteResearchContent: { method: 'POST', pathTemplate: '/api/v1/research/{research_id}/deletions', requestMode: 'json', responseMode: 'json' },
  retryResearchCleanup: { method: 'POST', pathTemplate: '/api/v1/research/{research_id}/deletions/retry', requestMode: 'json', responseMode: 'json' },
  reconcileResearchCleanup: { method: 'POST', pathTemplate: '/api/v1/research/{research_id}/deletions/reconcile', requestMode: 'json', responseMode: 'json' },
  listGeneratedArtifacts: { method: 'GET', pathTemplate: '/api/v1/artifacts', requestMode: 'none', responseMode: 'json' },
  getGeneratedArtifact: { method: 'GET', pathTemplate: '/api/v1/artifacts/{artifact_id}', requestMode: 'none', responseMode: 'json' },
  listGeneratedArtifactRevisions: { method: 'GET', pathTemplate: '/api/v1/artifacts/{artifact_id}/revisions', requestMode: 'none', responseMode: 'json' },
  restoreGeneratedArtifactRevision: { method: 'POST', pathTemplate: '/api/v1/artifacts/{artifact_id}/revisions/{revision}/restorations', requestMode: 'json', responseMode: 'json' },
  previewGeneratedArtifact: { method: 'GET', pathTemplate: '/api/v1/artifacts/{artifact_id}/preview', requestMode: 'none', responseMode: 'json' },
  downloadGeneratedArtifact: { method: 'GET', pathTemplate: '/api/v1/artifacts/{artifact_id}/content', requestMode: 'none', responseMode: 'binary' },
  deleteGeneratedArtifact: { method: 'POST', pathTemplate: '/api/v1/artifacts/{artifact_id}/deletions', requestMode: 'json', responseMode: 'json' },
  retryGeneratedArtifactCleanup: { method: 'POST', pathTemplate: '/api/v1/artifacts/{artifact_id}/deletions/retry', requestMode: 'json', responseMode: 'json' },
  reconcileGeneratedArtifactCleanup: { method: 'POST', pathTemplate: '/api/v1/artifacts/{artifact_id}/deletions/reconcile', requestMode: 'json', responseMode: 'json' },
  listDurableTasks: { method: 'GET', pathTemplate: '/api/v1/tasks', requestMode: 'none', responseMode: 'json' },
  getDurableTask: { method: 'GET', pathTemplate: '/api/v1/tasks/{task_id}', requestMode: 'none', responseMode: 'json' },
  streamDurableTaskEvents: { method: 'GET', pathTemplate: '/api/v1/tasks/{task_id}/events', requestMode: 'none', responseMode: 'event-stream' },
  cancelDurableTask: { method: 'POST', pathTemplate: '/api/v1/tasks/{task_id}/cancel', requestMode: 'json', responseMode: 'json' },
  retryDurableTask: { method: 'POST', pathTemplate: '/api/v1/tasks/{task_id}/retry', requestMode: 'json', responseMode: 'json' },
  getLiveness: { method: 'GET', pathTemplate: '/health/live', requestMode: 'none', responseMode: 'json' },
  getReadiness: { method: 'GET', pathTemplate: '/health/ready', requestMode: 'none', responseMode: 'json' },
} as const satisfies Readonly<Record<AuraOperationId, AuraOperationDescriptor>>;
