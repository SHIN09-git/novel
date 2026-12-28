import type { AgentToolDefinition, JsonSchema } from './agentToolTypes'
import { actorTagSchema } from '../../shared/agentActorTag'
import { AGENT_DRAFT_REPORT_KINDS } from '../agentDraftReview'
import { workItemResponseSchema } from './agentChapterWorkItem'
import { AGENT_REVISION_TOOL_DEFINITIONS } from './agentRevisionToolDefinitions'
import { AGENT_CANDIDATE_UNDO_DEFINITIONS } from './agentCandidateUndoDefinitions'
import { AGENT_CHAPTER_ACCEPTANCE_DEFINITIONS } from './agentChapterAcceptanceTools'
import { AGENT_CHAPTER_TASK_TOOL_DEFINITIONS } from './agentChapterTaskDefinitions'
import { chapterTitleDefinitions } from './agentChapterTitleTools'
import { AGENT_WORLD_TOOL_DEFINITIONS } from './agentWorldDefinitions'
import { AGENT_BOOK_REFERENCE_DEFINITIONS } from './agentBookReferenceRead'
import { AGENT_BOOK_CREATIVE_TOOL_DEFINITIONS } from './agentBookCreativeTools'
import { AGENT_LIBRARY_TOOL_DEFINITIONS } from './agentLibraryTools'
import { timelineSeasons, timelineShifts } from '../../shared/normalizers/timeline'
import { bookContinuityProperties } from './agentBookContinuityRead'

const writingInputSchema = { type: 'object', additionalProperties: false, required: ['mode', 'parts'],
  description: 'Creative direction for the prose model only. extend adds to the normal brief; compose orders your own text and saved references. Task, canon, and independent review stay authoritative.',
  properties: { mode: { type: 'string', enum: ['extend', 'compose'] }, voice: { type: 'string', minLength: 1 },
    parts: { type: 'array', minItems: 1, items: { oneOf: ['text', 'ref'].map(k => ({
      type: 'object', additionalProperties: false, required: [k], properties: { [k]: { type: 'string', minLength: 1 } }
    })) } } } }

const handoffTarget = { jobId: { type: 'string', minLength: 1 }, projectId: { type: 'string', minLength: 1 } }

const storageProperties = {
  storagePath: { type: 'string' },
  userDataPath: { type: 'string' }
}

function schema(properties: JsonSchema, required: string[] = []): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: { ...storageProperties, ...properties },
    required
  }
}

function readInputProperties(extra: JsonSchema): JsonSchema {
  return {
    ...extra,
    detail: { type: 'string', enum: ['summary', 'compact', 'full'] },
    includeProse: { type: 'boolean' },
    includePrompt: { type: 'boolean' },
    includeDiagnostics: { type: 'boolean' },
    maxChars: { type: 'number', minimum: 1 }
  }
}

import { chapterTaskProperties } from './chapterTaskProperties'
const chapterTaskSchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  description: 'Immutable chapter-level creative contract. This is separate from the AgentRun audit goal and is reused by retries.',
  properties: chapterTaskProperties,
  required: ['goal']
}

function candidateDecisionsSchema(apply: boolean): JsonSchema {
  const amendmentStringProperties = (fields: string[]): JsonSchema =>
    Object.fromEntries(fields.map((field) => [field, { type: 'string' }]))
  const amendmentStringObject = (fields: string[], required: string[] = []): JsonSchema => ({
    type: 'object', additionalProperties: false,
    properties: amendmentStringProperties(fields), required
  })
  const continuityBridgeSchema: JsonSchema = {
    type: 'object', additionalProperties: false,
    properties: amendmentStringProperties([
      'lastSceneLocation', 'lastPhysicalState', 'lastEmotionalState', 'lastUnresolvedAction',
      'lastDialogueOrThought', 'immediateNextBeat', 'mustContinueFrom', 'mustNotReset', 'openMicroTensions'
    ]),
    required: [
      'lastSceneLocation', 'lastPhysicalState', 'lastEmotionalState', 'lastUnresolvedAction',
      'lastDialogueOrThought', 'immediateNextBeat', 'mustContinueFrom', 'mustNotReset', 'openMicroTensions'
    ]
  }
  const memoryAmendmentPatchSchemas: JsonSchema[] = [
    {
      ...amendmentStringObject(['summary']),
      properties: {
        kind: { type: 'string', enum: ['chapter_review_update'] },
        summary: { type: 'string' },
        review: amendmentStringObject([
          'summary', 'newInformation', 'characterChanges', 'newForeshadowing',
          'resolvedForeshadowing', 'endingHook', 'riskWarnings'
        ]),
        continuityBridgeSuggestion: { oneOf: [{ type: 'null' }, continuityBridgeSchema] }
      }, required: ['kind']
    },
    {
      ...amendmentStringObject([]),
      properties: {
        kind: { type: 'string', enum: ['character_state_update'] },
        ...amendmentStringProperties([
          'summary', 'changeSummary', 'newCurrentEmotionalState',
          'newRelationshipWithProtagonist', 'newNextActionTendency'
        ])
      }, required: ['kind']
    },
    {
      ...amendmentStringObject(['summary']),
      properties: {
        kind: { type: 'string', enum: ['foreshadowing_create'] },
        summary: { type: 'string' },
        candidate: {
          type: 'object', additionalProperties: false,
          properties: {
            title: { type: 'string' }, description: { type: 'string' },
            suggestedWeight: { type: 'string', enum: ['low', 'medium', 'high', 'payoff'] },
            recommendedTreatmentMode: { type: 'string', enum: ['hidden', 'hint', 'advance', 'mislead', 'pause', 'payoff'] },
            expectedPayoff: { type: 'string' },
            relatedCharacterIds: { type: 'array', items: { type: 'string' } },
            notes: { type: 'string' }
          }, required: []
        }
      }, required: ['kind']
    },
    {
      ...amendmentStringObject(['summary', 'evidenceText', 'notes']),
      properties: {
        kind: { type: 'string', enum: ['foreshadowing_status_update'] },
        summary: { type: 'string' },
        suggestedStatus: { type: 'string', enum: ['unresolved', 'partial', 'resolved', 'abandoned'] },
        recommendedTreatmentMode: { type: 'string', enum: ['hidden', 'hint', 'advance', 'mislead', 'pause', 'payoff'] },
        evidenceText: { type: 'string' }, notes: { type: 'string' }
      }, required: ['kind']
    },
    {
      ...amendmentStringObject(['summary']),
      properties: {
        kind: { type: 'string', enum: ['stage_summary_create'] },
        summary: { type: 'string' },
        stageSummary: amendmentStringObject([
          'compressedPlotSummary', 'irreversibleChanges', 'endingCarryoverState',
          'emotionalAftertaste', 'pacingState'
        ])
      }, required: ['kind']
    },
    {
      ...amendmentStringObject(['summary']),
      properties: {
        kind: { type: 'string', enum: ['timeline_event_create'] },
        summary: { type: 'string' },
        event: {
          type: 'object', additionalProperties: false,
          properties: {
            title: { type: 'string' }, storyTime: { type: 'string' },
            ...amendmentStringProperties(['timelineKey', 'location', 'timeAnchor', 'deadlineKey', 'sourceExcerpt']),
            season: { type: 'string', enum: timelineSeasons }, timeShift: { type: 'string', enum: timelineShifts },
            elapsedDays: { type: 'integer', minimum: 0 }, remainingDays: { type: 'integer', minimum: 0 },
            participantCharacterIds: { type: 'array', items: { type: 'string' } },
            result: { type: 'string' }, downstreamImpact: { type: 'string' }
          }, required: []
        }
      }, required: ['kind']
    }
  ]
  const amendmentSchema: JsonSchema = {
    oneOf: [
      { type: 'object', additionalProperties: false, properties: { kind: { type: 'string', enum: ['memory'] }, patch: { oneOf: memoryAmendmentPatchSchemas } }, required: ['kind', 'patch'] },
      {
        type: 'object', additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['character_state'] },
          label: { type: 'string' },
          category: { type: 'string', enum: ['resource', 'inventory', 'location', 'physical', 'mental', 'knowledge', 'relationship', 'goal', 'promise', 'secret', 'ability', 'status', 'custom'] },
          targetValue: {
            oneOf: [
              { type: 'null' }, { type: 'string' }, { type: 'number' }, { type: 'boolean' },
              { type: 'array', items: { type: 'string' } }
            ]
          },
          linkedCardFields: {
            type: 'array', items: {
              type: 'string', enum: [
                'roleFunction', 'surfaceGoal', 'deepNeed', 'coreFear', 'decisionLogic',
                'abilitiesAndResources', 'weaknessAndCost', 'relationshipTension', 'futureHooks'
              ]
            }
          }
        }, required: ['kind']
      }
    ]
  }
  return {
    type: 'array', minItems: 1, maxItems: 100,
    items: {
      type: 'object', additionalProperties: false,
      properties: {
          kind: { type: 'string', enum: ['memory', 'character_state', 'memory_update', 'character_state_change'] },
        candidateId: { type: 'string', minLength: 1 },
        decision: { type: 'string', enum: ['accept', 'reject'] },
        amendment: amendmentSchema,
        ...(apply ? { expectedFingerprint: { type: 'string', minLength: 1 } } : {})
      },
      required: ['kind', 'candidateId', 'decision', ...(apply ? ['expectedFingerprint'] : [])]
    }
  }
}

const candidateReadProperties = {
  projectId: { type: 'string' }, project: { type: 'string' },
  detail: { type: 'string', enum: ['summary', 'compact', 'full'], default: 'compact' },
  maxChars: { type: 'integer', minimum: 1 }
}

const runDiagnosticsSchema = schema({
  jobId: { type: 'string' },
  detail: { type: 'string', enum: ['summary', 'compact', 'full'], default: 'compact' },
  maxChars: { type: 'integer', minimum: 1 }
}, ['jobId'])

const definitions: AgentToolDefinition[] = [
  { name: 'agent.listAvailableChannels', riskLevel: 'read',
    description: 'List registered chat channels and the local Codex CLI option for a failed model step. No library read, credential disclosure, balance check or model call.',
    inputSchema: schema({}) },
  ...AGENT_CHAPTER_ACCEPTANCE_DEFINITIONS,
  { name: 'agent.previewChapterSettlement', riskLevel: 'write_preview',
    description: 'Preview one reviewed chapter commit, optional final title and explicit decisions for candidates from this exact draft. Empty decisions leave all pending.',
    inputSchema: schema({ projectId: { type: 'string' }, agentRunId: { type: 'string' }, jobId: { type: 'string' }, draftId: { type: 'string' },
      operationId: { type: 'string' }, reason: { type: 'string' }, finalTitle: { type: 'string' },
      mode: { type: 'string', enum: ['reviewed'] },
      expectedDraftContentHash: { type: 'string' }, expectedQualityGateReportId: { type: ['string', 'null'] },
      expectedEditorialVerdictId: { type: ['string', 'null'] }, decisions: { ...candidateDecisionsSchema(false), minItems: 0 } },
    ['projectId', 'agentRunId', 'jobId', 'draftId', 'operationId', 'reason', 'decisions']) },
  { name: 'agent.applyChapterSettlement', riskLevel: 'write_commit',
    description: 'Apply the exact preview under the current grant as a single atomic write. Returns chapter and candidate receipts; retry does not reapply.',
    inputSchema: schema({ projectId: { type: 'string' }, previewId: { type: 'string' }, expectedPreviewHash: { type: 'string' },
      responseMode: workItemResponseSchema },
      ['projectId', 'previewId', 'expectedPreviewHash']) },
  ...AGENT_CHAPTER_TASK_TOOL_DEFINITIONS,
  ...chapterTitleDefinitions(schema),
  ...AGENT_WORLD_TOOL_DEFINITIONS,
  ...AGENT_BOOK_REFERENCE_DEFINITIONS,
  ...AGENT_BOOK_CREATIVE_TOOL_DEFINITIONS,
  ...AGENT_LIBRARY_TOOL_DEFINITIONS,
  {
    name: 'agent.preflightDraftText', riskLevel: 'read',
    description: 'Locally check unsaved prose for format, visible character count and applicable mechanical HardCanon findings. No model, persistence or acceptance. Use nextOffset for more evidence.',
    inputSchema: schema({ projectId: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 },
      body: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, ['projectId', 'chapterOrder', 'body'])
  },
  {
    name: 'agent.getProjectAuthorization', riskLevel: 'read',
    description: 'Read author-issued grants for this project and database. Only the desktop author UI can grant or revoke; imported AppData and confirm flags cannot grant authority.',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' } })
  },
  ...AGENT_REVISION_TOOL_DEFINITIONS,
  ...AGENT_CANDIDATE_UNDO_DEFINITIONS,
  {
    name: 'agent.getDecisionInbox',
    description: 'Read pending candidate event groups using the shared inbox grouping. Compact by default; no candidate is accepted.',
    riskLevel: 'read',
    inputSchema: schema({
      ...candidateReadProperties,
      chapterOrder: { type: 'integer', minimum: 1 },
      staleOnly: { type: 'boolean', description: 'Only return pending candidates whose source draft was replaced. They cannot be accepted.' },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      offset: { type: 'integer', minimum: 0, default: 0 }
    })
  },
  {
    name: 'agent.previewCandidateDecisions',
    description: 'Preview memory and character-state decisions with shared-kernel fingerprints and risk warnings. Read-only; compact by default.',
    riskLevel: 'read',
    inputSchema: schema({ ...candidateReadProperties, decisions: candidateDecisionsSchema(false) }, ['decisions'])
  },
  {
    name: 'agent.applyCandidateDecisions',
    description: 'Apply previewed candidate decisions atomically as an agent. High-risk acceptance requires an active author-issued accept_high_risk_candidates project grant; client flags do not grant permission. Keep operationId and command fields stable for retries.',
    riskLevel: 'write_commit',
    inputSchema: schema({
      projectId: { type: 'string' }, project: { type: 'string' },
      operationId: { type: 'string', minLength: 1 },
      decisions: candidateDecisionsSchema(true),
      reason: { type: 'string', minLength: 1 },
      agentRunId: { type: 'string' },
      decidedAt: { type: 'string', description: 'Optional fixed ISO timestamp. When omitted, an existing receipt timestamp is reused on retry.' },
      expectedRevision: { type: 'string', minLength: 1, description: 'Revision returned by the preview read. Defaults to the loaded runtime revision.' },
      confirmedHighRisk: { type: 'boolean', description: 'Legacy acknowledgement retained for exact receipt replay; cannot authorize new high-risk acceptance.' },
      confirm: { type: 'boolean' },
      approvalToken: { type: 'string', description: 'Existing orchestrator acknowledgement (at least 8 characters), not an authentication secret.' }
    }, ['operationId', 'decisions', 'reason'])
  },
  {
    name: 'agent.listProjects',
    description: 'List projects using compact metadata. The default lists active projects; use status archived or all to include archived books.',
    riskLevel: 'read',
    inputSchema: schema({ status: { enum: ['active', 'archived', 'all'] } })
  },
  {
    name: 'agent.getProjectDigest',
    description: 'Read a compact project digest, latest chapters, active direction, and pending review counts.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' } })
  },
  {
    name: 'agent.getNextChapterTarget',
    description: 'Find the next assignable chapter order, not evidence that earlier chapters were written back. Use agent.getBookProgress for manuscript coverage and gaps.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' } })
  },
  {
    name: 'agent.getProjectUsage',
    description: 'Read known project-wide provider token counts, dispatches, gaps and user-priced estimates by phase and currency. Includes unaccepted work. No balance lookup or model call.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type:'string' }, project: { type:'string' } })
  },
  {
    name: 'agent.estimateProjectUsage',
    description: 'Estimate one planned request locally against the project rate card. Use a counted input or a saved snapshot, not both. A snapshot excludes later prompt wrapping. Unknowns and subscription costs stay unknown.',
    riskLevel: 'read',
    inputSchema: schema({ projectId:{type:'string'}, project:{type:'string'}, provider:{type:'string',enum:['openai','compatible','local','codex_cli']},
      endpoint:{type:'string'}, model:{type:'string'}, inputTokens:{type:'integer',minimum:0}, snapshotId:{type:'string'},
      maxOutputTokens:{type:'integer',minimum:1} }, ['provider','model'])
  },
  {
    name: 'agent.getBookProgress',
    description: 'Read the current manuscript word count, goal, missing chapter ranges and paged writeback evidence. Historical text counts; drafts, archives and previous versions do not. No prose or model call.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' },
      fromChapter: { type: 'integer', minimum: 1 }, toChapter: { type: 'integer', minimum: 1 },
      issuesOnly: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 } })
  },
  {
    name: 'agent.getBookContinuityReport',
    description: 'Read project-scoped continuity findings in the current manuscript: conflicts, evidence to verify, and open threads. Returns counts and a page of chapter IDs, current versions, content hashes and short quotes. No writes, full chapters, or model calls.',
    riskLevel: 'read',
    inputSchema: { ...schema(bookContinuityProperties), anyOf: [{ required: ['projectId'] }, { required: ['project'] }] }
  },
  {
    name: 'agent.getArchivedChapters',
    description: 'List archived chapters and retained version counts for a project.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' } })
  },
  {
    name: 'agent.getChapterWorkItem',
    description: 'Resume directing a project from its persisted run. Returns the first unfinished chapter, task/draft/report read references, last verified commit, and next action. The task goal is included when preparing a new chapter; use task.read for the complete contract. Supply agentRunId when several runs are open. No writes or model calls.',
    riskLevel: 'read',
    inputSchema: { ...schema({ projectId: { type: 'string' }, project: { type: 'string' }, agentRunId: { type: 'string' } }),
      anyOf: [{ required: ['projectId'] }, { required: ['project'] }] }
  },
  {
    name: 'agent.getChapterProductionState',
    description: 'Read current chapter, latest job, drafts, diagnostics, version count, and pending review counts.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 } }, ['chapterOrder'])
  },
  {
    name: 'agent.getChapterVersionChain',
    description: 'Read the version chain for a chapter.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 } }, ['chapterOrder'])
  },
  {
    name: 'agent.getChapterText',
    description: 'Read chapter text with compact defaults. Full prose requires detail=full or includeProse=true.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ chapterOrder: { type: 'integer', minimum: 1 }, projectId: { type: 'string' }, project: { type: 'string' } }), ['chapterOrder'])
  },
  {
    name: 'agent.exportManuscriptRange',
    description: 'Return current nonblank manuscript bodies in chapter order, with missingChapters for every gap. Supply an exact projectId and an inclusive window of at most 10 chapter numbers; split longer ranges into adjacent windows. Credentials are redacted. No drafts, archived chapters, or file output.',
    riskLevel: 'read',
    inputSchema: schema({
      projectId: { type: 'string', minLength: 1 },
      fromChapter: { type: 'integer', minimum: 1 }, toChapter: { type: 'integer', minimum: 1 }
    }, ['projectId', 'fromChapter', 'toChapter'])
  },
  {
    name: 'agent.getDraftText',
    description: 'Read draft text with compact defaults. Full prose requires detail=full or includeProse=true.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ draftId: { type: 'string' },
      includeWritingInput: { type: 'boolean', description: 'Also retrieve the saved creative recipe for reuse, if bound to this draft. Does not require full prose.' },
      expectedDraftContentHash: { type: 'string', description: 'Reject a changed body instead of reading a different draft revision.' } }), ['draftId'])
  },
  {
    name: 'agent.getDraftReviewReport',
    description: 'Read a full report for this exact draft: quality, consistency, novelty, redundancy, editorial verdict, or current HardCanon. Use the work item hash and report ID to reject replaced evidence. Does not call a model.',
    riskLevel: 'read',
    inputSchema: { ...schema({
      projectId: { type: 'string' }, project: { type: 'string' }, jobId: { type: 'string' }, draftId: { type: 'string' },
      kind: { type: 'string', enum: [...AGENT_DRAFT_REPORT_KINDS] }, reportId: { type: 'string' }, expectedDraftContentHash: { type: 'string' }
    }, ['jobId', 'draftId', 'kind']), anyOf: [{ required: ['projectId'] }, { required: ['project'] }] }
  },
  {
    name: 'agent.getPromptSnapshot',
    description: 'Read a prompt context snapshot summary or full prompt when explicitly requested.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ snapshotId: { type: 'string' } }), ['snapshotId'])
  },
  {
    name: 'agent.getGenerationPrompt',
    description: 'Read the generation prompt for a job with compact defaults. Full prompt requires detail=full or includePrompt=true.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ jobId: { type: 'string' } }), ['jobId'])
  },
  {
    name: 'agent.getVersionDetail',
    description: 'Read a chapter version body with compact defaults.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ projectId: { type: 'string' }, project: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 }, versionId: { type: 'string' } }), ['chapterOrder', 'versionId'])
  },
  {
    name: 'agent.getVersionDiff',
    description: 'Read a compact diff between two chapter versions.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 }, fromVersionId: { type: 'string' }, toVersionId: { type: 'string' }, maxChars: { type: 'integer', minimum: 1 } }, ['chapterOrder', 'fromVersionId', 'toVersionId'])
  },
  {
    name: 'agent.getRunDiagnostics',
    description: 'Read job steps, trace counters, and author summary. Incomplete prose is only a step fragment, not a draft. Use detail=full to read its body.',
    riskLevel: 'read',
    inputSchema: runDiagnosticsSchema
  },
  {
    name: 'agent.inspectPipelineJob',
    description: 'Alias of agent.getRunDiagnostics for CLI/MCP parity.',
    riskLevel: 'read',
    inputSchema: runDiagnosticsSchema
  },
  {
    name: 'agent.getFullRunTrace',
    description: 'Read run trace with compact defaults. Full diagnostics require detail=full or includeDiagnostics=true.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ traceId: { type: 'string' }, jobId: { type: 'string' } }))
  },
  {
    name: 'agent.getCandidateDetail',
    description: 'Read memory or character-state candidate details.',
    riskLevel: 'read',
    inputSchema: schema(readInputProperties({ candidateId: { type: 'string' } }), ['candidateId'])
  },
  {
    name: 'agent.getPendingHumanReviewItems',
    description: 'Read pending review counts for a project.',
    riskLevel: 'read',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' } })
  },
  {
    name: 'agent.getAcceptanceRecommendation',
    description: 'Assess the current draft against its reports and active HardCanon rules. Use detail=full for every matched passage and count.',
    riskLevel: 'read',
    inputSchema: schema({ jobId: { type: 'string' }, detail: { type: 'string', enum: ['summary', 'compact', 'full'] } }, ['jobId'])
  },
  {
    name: 'agent.startAgentRun',
    description: 'Create a single-chapter AgentRun and matching pipeline job/steps. Does not execute the AI provider.',
    riskLevel: 'write_preview',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterOrder: { type: 'integer', minimum: 1 }, goal: { type: 'string', description: 'Run-level audit/operations goal; not the prose instruction.' }, chapterTask: chapterTaskSchema, temperature: { type: 'number', minimum: 0, maximum: 2 }, safetyMode: { type: 'string' }, responseMode: workItemResponseSchema }, ['chapterOrder'])
  },
  {
    name: 'agent.runChapterPipeline',
    description: 'Execute one complete standard chapter workflow through context planning, generation, review, diagnostics, and quality gate. It stops before acceptance.',
    riskLevel: 'write_preview',
    inputSchema: schema({
      projectId: { type: 'string' },
      project: { type: 'string' },
      chapterOrder: { type: 'integer', minimum: 1 },
      goal: { type: 'string', description: 'Run-level audit/operations goal; not the prose instruction.' },
      chapterTask: chapterTaskSchema,
      stopAfterStep: { type: 'string', enum: ['build_prompt'], description: 'Pause after planning to inspect or compose the provider request, or submit your own prose.' },
      writingInput: writingInputSchema,
      safetyMode: { type: 'string' },
      pipelineMode: { type: 'string', enum: ['conservative', 'standard', 'aggressive'] },
      estimatedWordCount: { type: 'string' },
      readerEmotionTarget: { type: 'string' },
      temperature: { type: 'number', minimum: 0, maximum: 2 },
      budgetMaxTokens: { type: 'integer', minimum: 1000 },
      responseMode: workItemResponseSchema
    }, ['chapterOrder'])
  },
  {
    name: 'agent.retryChapterPipeline',
    description: 'Resume an existing Agent chapter job from its first failed or unfinished step. Completed earlier steps are restored, not rerun.',
    riskLevel: 'write_preview',
    inputSchema: schema({
      agentRunId: { type: 'string' },
      stopAfterStep: { type: 'string', enum: ['build_prompt'], description: 'Pause to preview the messages, direct the prose model, or submit your own prose.' },
      writingInput: writingInputSchema,
      jobId: { type: 'string' },
      refreshModelConfigFromSettings: { type: 'boolean', description: 'On a failed model step only: reload that role from the saved desktop settings for this job. Other frozen roles and previous steps stay unchanged.' },
      registryServiceId: { type: 'string', minLength: 1, description: 'Choose one channel from agent.listAvailableChannels for this failed job role only. Requires expectedFailedStep; do not also request a settings refresh.' },
      expectedFailedStep: { type: 'string', description: 'Exact failed step from the current work item, required with registryServiceId.' },
      pipelineMode: { type: 'string', enum: ['conservative', 'standard', 'aggressive'] },
      estimatedWordCount: { type: 'string' },
      readerEmotionTarget: { type: 'string' },
      budgetMaxTokens: { type: 'integer', minimum: 1000 },
      responseMode: workItemResponseSchema
    }, ['agentRunId', 'jobId'])
  },
  {
    name: 'agent.previewChapterWritingRequest',
    description: 'Free, read-only preview for a prepared handoff. Returns available reference IDs, estimated input tokens, model and a dispatch fingerprint. detail=full includes the two messages (secrets redacted).',
    riskLevel: 'read',
    inputSchema: schema({ ...handoffTarget, writingInput: writingInputSchema, detail: { type: 'string', enum: ['compact', 'full'] },
      readRefs: { type: 'array', items: { type: 'string' }, description: 'Return just these reference contents; does not change the model request.' } }, ['jobId'])
  },
  {
    name: 'agent.generateChapterDraftFromHandoff',
    description: 'Ask the configured prose model to draft with your input on an existing handoff. Omit writingInput for the default. Reusing the same handoff/input returns its work item without another model call. Review and acceptance are separate.',
    riskLevel: 'write_preview',
    inputSchema: schema({ ...handoffTarget, agentRunId: { type: 'string' }, handoffId: { type: 'string' },
      expectedRequestHash: { type: 'string' }, writingInput: writingInputSchema }, ['jobId', 'agentRunId', 'handoffId'])
  },
  {
    name: 'agent.getChapterDraftHandoff',
    description: 'Read the current writing messages, formal plan, and included HardCanon IDs for an Agent-written draft.',
    riskLevel: 'read',
    inputSchema: schema(handoffTarget, ['jobId'])
  },
  {
    name: 'agent.submitChapterDraft',
    description: 'Submit prose for the current handoff on the same job, then run the usual diagnostics and review. Does not accept the chapter.',
    riskLevel: 'write_preview',
    inputSchema: schema({ ...handoffTarget, agentRunId: { type: 'string' }, handoffId: { type: 'string' },
      title: { type: 'string' }, body: { type: 'string' }, actorTag: actorTagSchema }, ['agentRunId', 'jobId', 'handoffId', 'title', 'body'])
  },
  {
    name: 'agent.getPipelineProgress',
    description: 'Read structured progress, elapsed time, cancellation state, and the recoverable step for an existing pipeline job.',
    riskLevel: 'read',
    inputSchema: schema({ jobId: { type: 'string' } }, ['jobId'])
  },
  {
    name: 'agent.cancelChapterPipeline',
    description: 'Request cancellation of a running Agent pipeline without concurrently rewriting AppData. Completed steps remain recoverable.',
    riskLevel: 'write_preview',
    inputSchema: schema({ jobId: { type: 'string' }, reason: { type: 'string' } }, ['jobId'])
  },
  {
    name: 'agent.continueAgentRun',
    description: 'Create a multi-chapter AgentRun queue while preparing only the current chapter job.',
    riskLevel: 'write_preview',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, startChapterOrder: { type: 'integer', minimum: 1 }, chapterCount: { type: 'integer', minimum: 1, maximum: 1000 }, goal: { type: 'string' }, safetyMode: { type: 'string' }, responseMode: workItemResponseSchema }, ['startChapterOrder', 'chapterCount'])
  },
  {
    name: 'agent.recordDraftDecision',
    description: 'Record the director\'s explicit decision and reason for the pinned current draft: reject it or defer the decision. Does not accept a chapter, change canon, or call a model.',
    riskLevel: 'write_preview',
    inputSchema: { ...schema({
      projectId: { type: 'string' }, project: { type: 'string' }, agentRunId: { type: 'string' }, draftId: { type: 'string' },
      operationId: { type: 'string' }, reason: { type: 'string' }, decision: { type: 'string', enum: ['reject', 'defer'] },
      expectedDraftContentHash: { type: 'string' }
    }, ['agentRunId', 'draftId', 'operationId', 'reason', 'decision', 'expectedDraftContentHash']),
    anyOf: [{ required: ['projectId'] }, { required: ['project'] }] }
  },
  {
    name: 'agent.recordAcceptanceDecision',
    description: 'Create an AgentDecision and AgentActionPreview for a job. This does not apply the commit.',
    riskLevel: 'write_preview',
    inputSchema: schema({ agentRunId: { type: 'string' }, jobId: { type: 'string' } }, ['agentRunId', 'jobId'])
  },
  {
    name: 'agent.getActionPreviews',
    description: 'List action previews for an AgentRun.',
    riskLevel: 'read',
    inputSchema: schema({ agentRunId: { type: 'string' } }, ['agentRunId'])
  },
  {
    name: 'agent.archiveChapter',
    description: 'Archive a chapter without deleting its prose, versions, commits, or diagnostics. Accepts explicit Agent acknowledgement or an active manage_chapters grant covering this chapter.',
    riskLevel: 'write_commit',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterId: { type: 'string' }, confirm: { type: 'boolean' }, approvalToken: { type: 'string' } }, ['chapterId'])
  },
  {
    name: 'agent.restoreArchivedChapter',
    description: 'Restore an archived chapter. If its former order is occupied, it moves to the current end. Accepts explicit Agent acknowledgement or a manage_chapters grant covering both old and new orders.',
    riskLevel: 'write_commit',
    inputSchema: schema({ projectId: { type: 'string' }, project: { type: 'string' }, chapterId: { type: 'string' }, confirm: { type: 'boolean' }, approvalToken: { type: 'string' } }, ['chapterId'])
  },
  {
    name: 'agent.applyApprovedChapterCommit',
    description: 'Apply an approved chapter commit preview through the same transaction-backed commit path as the desktop app.',
    riskLevel: 'write_commit',
    inputSchema: schema({ previewId: { type: 'string' }, confirm: { type: 'boolean' }, approvalToken: { type: 'string' } }, ['previewId'])
  },
  {
    name: 'agent.getAgentRunSummary',
    description: 'Read a compact AgentRun summary.',
    riskLevel: 'read',
    inputSchema: schema({ agentRunId: { type: 'string' } }, ['agentRunId'])
  }
]

// Some previews persist a decision, others only compute a diff. Only reads are
// read-only by definition; side-effect-free previews opt in individually.
export const AGENT_TOOL_DEFINITIONS: AgentToolDefinition[] = definitions.map(tool =>
  tool.riskLevel === 'read' ? { ...tool, annotations: { readOnlyHint: true } } : tool
)
