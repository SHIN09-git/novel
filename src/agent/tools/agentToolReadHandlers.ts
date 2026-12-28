import { AgentDecisionService } from '../AgentDecisionService'
import { currentWritingHandoff, previewAgentWritingRequest } from '../agentWritingRequest'
import { parseWritingInput, writingInputFingerprint } from '../../services/ai/chapterWritingRequest'
import { resolvePipelineRoleSettings } from '../../services/PipelineRunContextService'
import { redactCandidateValue } from './agentCandidateDecisionOutput'
import { AgentExecutionControlService } from '../AgentExecutionControlService'
import type { AgentRuntimeData } from '../AgentRuntime'
import { AgentAuthorizationService } from '../../main/services/AgentAuthorizationService'
import { readAgentChapterWorkItem } from './agentChapterWorkItem'
import { readAgentRevisionReview } from '../revision/agentRevisionReview'
import { listAgentBookCreationSlots, previewAgentBookReferenceEdit } from './agentBookCreativeTools'
import { handleRevisionRead } from '../revision/agentRevisionReads'
import { handleAgentChapterTaskReadTool } from './agentChapterTaskTools'
import { handleAgentWorldReadTool } from './agentWorldTools'
import { getAgentDecisionInbox, previewAgentCandidateDecisions } from './agentCandidateDecisionTools'
import { getAgentCandidateDecisionHistory, previewAgentCandidateDecisionUndo } from './agentCandidateUndoTools'
import { AgentReadableSummaryService } from '../AgentReadableSummaryService'
import { AGENT_DRAFT_REPORT_KINDS, assertAgentDraftContent, readAgentDraftReviewReport } from '../agentDraftReview'
import { compact, redactSensitiveText } from '../agentReadableText'
import type { AppData, ID } from '../../shared/types'
import {
  findProjectId,
  readOptions,
  requiredPositiveInteger,
  handoffJobId,
  requiredString,
  stringArg
} from './agentToolArguments'
import type { AgentToolHandlerResult } from './agentToolTypes'

function getPromptSnapshot(data: AppData, snapshotId: ID, args: Record<string, unknown>): unknown {
  const snapshot = data.promptContextSnapshots.find((item) => item.id === snapshotId)
  if (!snapshot) throw new Error(`Prompt snapshot not found: ${snapshotId}`)
  const options = readOptions(args)
  const includePrompt = options.detail === 'full' || options.includePrompt === true
  const explicitLimit = options.maxChars ?? null
  const excerptLimit = explicitLimit ?? 1600
  const safePrompt = redactSensitiveText(snapshot.finalPrompt)
  return {
    id: snapshot.id,
    projectId: snapshot.projectId,
    targetChapterOrder: snapshot.targetChapterOrder,
    mode: snapshot.mode,
    source: snapshot.source,
    estimatedTokens: snapshot.estimatedTokens,
    selectedCounts: {
      characters: snapshot.selectedCharacterIds.length,
      foreshadowings: snapshot.selectedForeshadowingIds.length,
      chapters: snapshot.contextSelectionResult.selectedChapterIds.length,
      stageSummaries: snapshot.contextSelectionResult.selectedStageSummaryIds.length,
      timelineEvents: snapshot.contextSelectionResult.selectedTimelineEventIds.length
    },
    contextNeedPlanId: snapshot.contextNeedPlan?.id ?? null,
    storyDirectionGuideId: snapshot.storyDirectionGuide?.id ?? null,
    note: snapshot.note,
    promptCharCount: safePrompt.length,
    promptExcerpt: compact(safePrompt, excerptLimit),
    finalPrompt: includePrompt ? (explicitLimit ? safePrompt.slice(0, explicitLimit) : safePrompt) : undefined,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt
  }
}

export function handleAgentReadTool(
  name: string,
  args: Record<string, unknown>,
  data: AppData
): AgentToolHandlerResult {
  const taskRead = handleAgentChapterTaskReadTool(name, args, data)
  if (taskRead.handled) return taskRead
  const worldRead = handleAgentWorldReadTool(name, args, data)
  if (worldRead.handled) return worldRead
  const revisionRead = handleRevisionRead(name, args, data)
  if (revisionRead.handled) return revisionRead
  switch (name) {
    case 'agent.previewChapterWritingRequest': {
      const jobId = handoffJobId(data, args)
      const input = parseWritingInput(args.writingInput)
      const readRefs = args.readRefs ?? []
      if (!Array.isArray(readRefs) || readRefs.some(id => typeof id !== 'string')) throw new Error('readRefs 需要参考 ID 列表。')
      const { messages, materials, ...preview } = previewAgentWritingRequest(data, jobId, input, readRefs)
      const job = data.chapterGenerationJobs.find(j => j.id === jobId)!
      const settings = resolvePipelineRoleSettings(job.aiRunConfig, data.settings, 'prose')
      return { handled: true, payload: { ...preview, projectId: job.projectId, provider: settings.apiProvider, model: settings.modelName,
        ...(args.detail === 'full' ? { messages: redactCandidateValue(messages, data) } : {}),
        ...(materials ? { materials: redactCandidateValue(materials, data) } : {}),
        nextAction: { tool: 'agent.generateChapterDraftFromHandoff', arguments: { agentRunId: preview.agentRunId,
          projectId: job.projectId, jobId, handoffId: preview.handoffId, expectedRequestHash: preview.requestHash }, requiresInput: input ? ['writingInput'] : [] } } }
    }
    case 'agent.getChapterDraftHandoff': {
      const jobId = handoffJobId(data, args)
      const { job, run, handoff } = currentWritingHandoff(data, jobId)
      return { handled: true, payload: { projectId: job.projectId, chapterOrder: job.targetChapterOrder, jobId, agentRunId: run.id,
        kind: handoff.kind, handoffId: handoff.handoffId, inputHash: handoff.inputHash,
        ...redactCandidateValue({ messages: handoff.messages.map(({ role, content }) => ({ role, content: redactSensitiveText(content) })),
          plan: JSON.parse(JSON.stringify(handoff.plan, (_, v) => typeof v === 'string' ? redactSensitiveText(v) : v)),
          includedHardCanonItemIds: handoff.includedHardCanonItemIds }, data),
        nextAction: { tool: 'agent.submitChapterDraft', arguments: { projectId: job.projectId, jobId, agentRunId: run.id, handoffId: handoff.handoffId },
          requiresInput: ['title', 'body'] } } }
    }
    case 'agent.getRevisionReview':
      return { handled: true, payload: readAgentRevisionReview(data, args) }
    case 'agent.getCandidateDecisionHistory':
      return { handled: true, payload: getAgentCandidateDecisionHistory(data, args) }
    case 'agent.previewCandidateDecisionUndo':
      return { handled: true, payload: previewAgentCandidateDecisionUndo(data, args) }
    case 'agent.getDecisionInbox':
      return { handled: true, payload: getAgentDecisionInbox(data, args) }
    case 'agent.previewCandidateDecisions':
      return { handled: true, payload: previewAgentCandidateDecisions(data, args) }
    case 'agent.listProjects':
      return { handled: true, payload: AgentReadableSummaryService.listProjects(data) }
    case 'agent.getProjectDigest':
      return { handled: true, payload: AgentReadableSummaryService.getProjectDigest(data, findProjectId(data, args)) }
    case 'agent.getNextChapterTarget':
      return { handled: true, payload: AgentReadableSummaryService.getNextChapterTarget(data, findProjectId(data, args)) }
    case 'agent.getArchivedChapters':
      return { handled: true, payload: AgentReadableSummaryService.getArchivedChapters(data, findProjectId(data, args)) }
    case 'agent.getChapterProductionState':
      return { handled: true, payload: AgentReadableSummaryService.getChapterProductionState(data, findProjectId(data, args), requiredPositiveInteger(args, 'chapterOrder')) }
    case 'agent.getChapterVersionChain':
      return { handled: true, payload: AgentReadableSummaryService.getChapterVersionChain(data, findProjectId(data, args), requiredPositiveInteger(args, 'chapterOrder')) }
    case 'agent.getChapterText':
      return { handled: true, payload: AgentReadableSummaryService.getChapterText(data, findProjectId(data, args), requiredPositiveInteger(args, 'chapterOrder'), readOptions(args)) }
    case 'agent.getDraftText': {
      const id = requiredString(args, 'draftId')
      if (args.expectedDraftContentHash !== undefined) {
        const draft = data.generatedChapterDrafts.find(item => item.id === id)
        if (!draft) throw new Error(`Draft not found: ${id}`)
        assertAgentDraftContent(draft, requiredString(args, 'expectedDraftContentHash'))
      }
      const payload = AgentReadableSummaryService.getDraftText(data, id, readOptions(args))
      if (args.includeWritingInput !== true) return { handled: true, payload }
      const draft = data.generatedChapterDrafts.find(d => d.id === id)!
      const request = data.chapterGenerationJobs.find(j => j.id === draft.jobId && j.projectId === draft.projectId)?.writingRequest
      const matches = request && draft.writingRequestReceipt?.recipeHash === writingInputFingerprint(request.input)
      return { handled: true, payload: { ...payload, writingInputAvailable: Boolean(matches),
        ...(matches ? { writingInput: redactCandidateValue(request.input, data) } : {}) } }
    }
    case 'agent.getDraftReviewReport': {
      const kind = AGENT_DRAFT_REPORT_KINDS.find(item => item === args.kind)
      if (!kind) throw new Error('Unknown draft review report kind.')
      return { handled: true, payload: readAgentDraftReviewReport(data, {
        projectId: findProjectId(data, args), jobId: requiredString(args, 'jobId'), draftId: requiredString(args, 'draftId'), kind,
        expectedDraftContentHash: args.expectedDraftContentHash === undefined ? undefined : requiredString(args, 'expectedDraftContentHash'),
        reportId: args.reportId === undefined ? undefined : requiredString(args, 'reportId')
      }) }
    }
    case 'agent.getPromptSnapshot':
      return { handled: true, payload: getPromptSnapshot(data, requiredString(args, 'snapshotId'), args) }
    case 'agent.getGenerationPrompt':
      return { handled: true, payload: AgentReadableSummaryService.getGenerationPrompt(data, requiredString(args, 'jobId'), readOptions(args)) }
    case 'agent.getVersionDetail':
      return { handled: true, payload: AgentReadableSummaryService.getVersionDetail(data, findProjectId(data, args), requiredPositiveInteger(args, 'chapterOrder'), requiredString(args, 'versionId'), readOptions(args)) }
    case 'agent.getVersionDiff':
      return { handled: true, payload: AgentReadableSummaryService.getVersionDiff(data, findProjectId(data, args), requiredPositiveInteger(args, 'chapterOrder'), requiredString(args, 'fromVersionId'), requiredString(args, 'toVersionId'), readOptions(args)) }
    case 'agent.getRunDiagnostics':
    case 'agent.inspectPipelineJob':
      return { handled: true, payload: AgentReadableSummaryService.getRunDiagnostics(data, requiredString(args, 'jobId'), readOptions(args)) }
    case 'agent.getFullRunTrace':
      return { handled: true, payload: AgentReadableSummaryService.getFullRunTrace(data, stringArg(args, 'traceId') ?? requiredString(args, 'jobId'), readOptions(args)) }
    case 'agent.getCandidateDetail':
      return { handled: true, payload: AgentReadableSummaryService.getCandidateDetail(data, requiredString(args, 'candidateId'), readOptions(args)) }
    case 'agent.getPendingHumanReviewItems':
      return { handled: true, payload: AgentReadableSummaryService.getProjectDigest(data, findProjectId(data, args)).pendingReview }
    case 'agent.getAcceptanceRecommendation':
      return { handled: true, payload: AgentDecisionService.buildAcceptanceRecommendation(data, requiredString(args, 'jobId'), undefined, readOptions(args).detail) }
    case 'agent.getActionPreviews':
      return { handled: true, payload: data.agentActionPreviews.filter((preview) => preview.agentRunId === requiredString(args, 'agentRunId')) }
    case 'agent.getAgentRunSummary':
      return { handled: true, payload: AgentDecisionService.summarizeAgentRun(data, requiredString(args, 'agentRunId')) }
    default:
      return { handled: false }
  }
}

export async function handleAgentRuntimeReadTool(
  name: string, args: Record<string, unknown>, runtime: AgentRuntimeData
): Promise<AgentToolHandlerResult> {
  const { data, storagePath, userDataPath } = runtime
  switch (name) {
    case 'agent.listBookCreationSlots':
      return { handled: true, payload: await listAgentBookCreationSlots(runtime, args) }
    case 'agent.previewBookReferenceEdit':
      return { handled: true, payload: previewAgentBookReferenceEdit(runtime, args) }
    case 'agent.getChapterWorkItem':
      return { handled: true, payload: await readAgentChapterWorkItem(runtime, args) }
    case 'agent.getProjectAuthorization': {
      const projectId = findProjectId(data, args)
      const authority = new AgentAuthorizationService(userDataPath)
      const grants = storagePath ? await authority.list(storagePath, projectId) : []
      const library = storagePath ? await authority.getLibraryAuthorization(storagePath) : null
      return { handled: true, payload: { projectId, grants, ...(library ? {
        libraryGrant: { id: library.id, purpose: library.purpose, createdAt: library.createdAt }
      } : {}) } }
    }
    case 'agent.getPipelineProgress':
      return { handled: true, payload: await AgentExecutionControlService.getProgress(data, runtime, requiredString(args, 'jobId')) }
    default:
      return handleAgentReadTool(name, args, data)
  }
}
