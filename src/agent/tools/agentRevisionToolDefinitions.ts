import { revisionTypeOptions } from '../../renderer/src/views/revision/revisionTypeCatalog'
import { actorTagSchema } from '../../shared/agentActorTag'
import type { AgentToolDefinition, JsonSchema } from './agentToolTypes'

const string = { type: 'string', minLength: 1 }
const common = { storagePath: string, userDataPath: string, projectId: string, project: string }
const reading = { detail: { type: 'string', enum: ['summary', 'compact', 'full'] }, maxChars: { type: 'integer', minimum: 1 } }
const write = { agentRunId: string, operationId: { ...string, description: 'Stable ID for this exact command; reuse on retry.' }, reason: string }
const hashes = { expectedSourceHash: string, expectedChapterHash: { type: ['string', 'null'], description: 'Current chapter hash, or null for an unlinked draft.' } }
const expectedSelectionDiffHash = { ...string, description: 'Required for strict selections: selectionDiffHash from agent.getRevisionSelectionDiff for this exact source and candidate.' }
const selections = { type: 'array', minItems: 1, description: 'Strict, non-overlapping verbatim selections, instead of legacy targetRange.',
  items: { type: 'object', additionalProperties: false, required: ['text'], properties: {
    text: { ...string, description: 'Exact source text, including spaces and line breaks.' },
    start: { type: 'integer', minimum: 0, description: 'Zero-based UTF-16 offset in the source. Use start or occurrence, not both.' },
    occurrence: { type: 'integer', minimum: 1, description: 'One-based occurrence of text in the source.' },
    keep: { type: 'array', items: string, description: 'Unique verbatim passages within this selection that must remain unchanged.' },
    instruction: string
  }, not: { required: ['start', 'occurrence'] } } }
const writeRequired = ['agentRunId', 'operationId', 'reason']
const hashRequired = ['expectedSourceHash', 'expectedChapterHash']
const schema = (properties: JsonSchema, required: string[]): JsonSchema => ({
  type: 'object', additionalProperties: false, properties: { ...common, ...properties }, required
})

export const AGENT_REVISION_TOOL_DEFINITIONS: AgentToolDefinition[] = [
  {
    name: 'agent.startBookRevisionBatch', riskLevel: 'write_preview',
    description: 'Register an ordered batch of existing chapters. Pass stable chapter IDs; it opens the first revision work item and does not run AI. Each chapter must be reviewed and committed before reviewing the next.',
    inputSchema: schema({ operationId: string, goal: string, stageNeighbors: { type: 'boolean',
      description: 'Prepare later candidates before reviewing. Review uses the opening of the latest valid next-chapter candidate from this batch. Reviews and commits remain ordered.' },
      chapterIds: { type: 'array', items: string, minItems: 1, uniqueItems: true } },
      ['operationId', 'goal', 'chapterIds'])
  },
  {
    name: 'agent.reviewRevisionVersion', riskLevel: 'write_preview',
    description: 'Review this exact formal-chapter revision using the configured reviewer model and existing quality gate; save combined continuity evidence. Does not write chapter prose. Reuse operationId to avoid repeated review.',
    inputSchema: schema({ ...write, ...hashes, versionId: string, expectedVersionHash: string,
      mode: { type: 'string', enum: ['full', 'surgical_errata'], description: 'Default full; multiple strict selections require full. Use surgical_errata for one short interior correction only.' } },
      [...writeRequired, ...hashRequired, 'versionId', 'expectedVersionHash'])
  },
  {
    name: 'agent.getRevisionReview', riskLevel: 'read', annotations: { readOnlyHint: true },
    description: 'Read a revision candidate review bound to the run and version. detail=full returns the saved quality and consistency reports.',
    inputSchema: schema({ agentRunId: string, versionId: string, reportId: string, detail: reading.detail }, ['agentRunId', 'versionId'])
  },
  {
    name: 'agent.getRevisionSessions', riskLevel: 'read',
    description: 'Read project-scoped revision sessions, requests and candidates. Supply chapterId or draftId to obtain current source hashes even before creating a session. Full text requires detail=full.',
    inputSchema: schema({ ...reading, chapterId: string, draftId: string }, [])
  },
  {
    name: 'agent.getRevisionVersion', riskLevel: 'read',
    description: 'Read a revision candidate, source binding and hashes. Strict selections expose readDiff; compact output omits the chapter body. A saved candidate is not a formal commit.',
    inputSchema: schema({ ...reading, versionId: string }, ['versionId'])
  },
  {
    name: 'agent.getRevisionSelectionDiff', riskLevel: 'read', annotations: { readOnlyHint: true },
    description: 'Read changes for each strict selection: exact start, before, after and keep passages (secrets redacted). Returns selectionDiffHash for a decision; does not expand the surrounding chapter.',
    inputSchema: schema({ versionId: string, expectedVersionHash: string }, ['versionId'])
  },
  {
    name: 'agent.createRevisionRequest', riskLevel: 'write_preview',
    description: 'Create a source-bound revision request in an existing or new revision session. Requires an existing project AgentRun. Does not generate or replace prose.',
    inputSchema: { ...schema({ ...write, ...hashes, chapterId: string, draftId: string, sessionId: string,
      type: { type: 'string', enum: revisionTypeOptions.map((item) => item.value) }, instruction: string, targetRange: string, selections
    }, [...writeRequired, ...hashRequired, 'instruction']), not: { required: ['targetRange', 'selections'] } }
  },
  {
    name: 'agent.generateRevisionVersion', riskLevel: 'write_preview',
    description: 'Generate a pending revision through AIService using the persisted request, rebuilt project context and the same revision-role settings as UI (frozen source job config for drafts, current global role otherwise). Strict candidates return readDiff. Never saves fallback prose or commits a chapter.',
    inputSchema: schema({ ...write, ...hashes, requestId: string, expectedRequestHash: string,
      referenceScope: { type: 'string', enum: ['full_chapter', 'nearby_paragraphs'], description: 'For strict selections omit to use selected text and project references, or add nearby or whole-chapter context. Without selections, default full_chapter; nearby_paragraphs requires polish_style with a unique targetRange.' }
    }, [...writeRequired, ...hashRequired, 'requestId', 'expectedRequestHash'])
  },
  {
    name: 'agent.createManualRevisionVersion', riskLevel: 'write_preview',
    description: 'Save caller-written full text as a draft candidate for a full-text revision request, with the same source and request checks as generation. Makes no model call and does not commit a chapter.',
    inputSchema: schema({ ...write, ...hashes, requestId: string, expectedRequestHash: string, body: string, changedSummary: string, actorTag: actorTagSchema },
      [...writeRequired, ...hashRequired, 'requestId', 'expectedRequestHash', 'body'])
  },
  {
    name: 'agent.editRevisionVersion', riskLevel: 'write_preview',
    description: 'Fork-edit a pending/draft candidate, preserving the previous text as superseded history. Requires current candidate and source hashes. Strict selection candidates cannot be replaced with full text.',
    inputSchema: schema({ ...write, ...hashes, versionId: string, expectedVersionHash: string, body: string }, [...writeRequired, ...hashRequired, 'versionId', 'expectedVersionHash', 'body'])
  },
  {
    name: 'agent.rejectRevisionVersion', riskLevel: 'write_preview',
    description: 'Reject a pending revision candidate without changing the draft or chapter. Strict selections require expectedSelectionDiffHash from agent.getRevisionSelectionDiff.',
    inputSchema: schema({ ...write, ...hashes, versionId: string, expectedVersionHash: string, expectedSelectionDiffHash },
      [...writeRequired, ...hashRequired, 'versionId', 'expectedVersionHash'])
  },
  {
    name: 'agent.applyRevisionToDraft', riskLevel: 'write_preview',
    description: 'Apply a revision only to the current unaccepted draft. Strict selections require expectedSelectionDiffHash. Invalidates old diagnostics and returns a work item for re-review. Never changes the official chapter.',
    inputSchema: schema({ ...write, ...hashes, versionId: string, expectedVersionHash: string, expectedSelectionDiffHash, acceptBroaderResponse: { type: 'boolean' } },
      [...writeRequired, ...hashRequired, 'versionId', 'expectedVersionHash'])
  },
  {
    name: 'agent.previewRevisionCommit', riskLevel: 'write_preview',
    description: 'Preview an exact revision commit. Strict chapter selections require expectedSelectionDiffHash and a current passing quality and consistency review. Supply expectedQualityGateReportId for strict selections, book creative rights and revision batches. For strict draft revisions use agent.applyRevisionToDraft instead.',
    inputSchema: schema({ ...write, ...hashes, versionId: string, expectedVersionHash: string, expectedSelectionDiffHash, expectedQualityGateReportId: string,
      updateSummaryIfAffected: { type: 'boolean', description: 'For a passing surgical_errata review only: preview and atomically mirror a unique verbatim correction in the chapter summary.' } },
      [...writeRequired, ...hashRequired, 'versionId', 'expectedVersionHash'])
  },
  {
    name: 'agent.applyApprovedRevisionCommit', riskLevel: 'write_commit',
    description: 'Apply an exact revision preview through RevisionCommitBundle storage with revisedBy=agent and Agent provenance; chapter version source is agent_revision. Use ordinary confirm=true acknowledgement or an active apply_revision grant. Previews requiring human authorization always need the grant; confirm is not authority. Retries recover the same commit without rolling back later prose. No automatic canon updates.',
    inputSchema: schema({ agentRunId: string, previewId: string, expectedPreviewHash: string,
      confirm: { type: 'boolean' }, acceptBroaderResponse: { type: 'boolean' }
    }, ['agentRunId', 'previewId', 'expectedPreviewHash'])
  }
]
