import { readChapterProseHandoff, type ChapterWritingInput, type JobWritingRequest } from '../shared/chapterProseHandoff'
import type { AppData, ChapterGenerationJob } from '../shared/types'
import { composeChapterWritingRequest, type WritingMessages } from '../services/ai/chapterWritingRequest'
import { firstPendingRunTarget } from './agentBatchWriteback'
import { resolveAgentPipelineResumeStep } from './agentPipelineResume'
import { safeParseJson, extractPromptFromParsed } from './agentReadableText'

const stale = (text: string) => Object.assign(new Error(text + ' 请刷新章节工作单。'), { code: 'WRITING_HANDOFF_CHANGED' })

export function currentWritingHandoff(data: AppData, jobId: string) {
  const job = data.chapterGenerationJobs.find(j => j.id === jobId)
  const run = data.agentRuns.find(r => r.projectId === job?.projectId && r.createdJobIds.includes(jobId))
  const handoff = readChapterProseHandoff(data.chapterGenerationSteps.find(s => s.jobId === jobId && s.type === 'generate_chapter_draft'))
  if (!run || job?.proseMode !== 'agent_handoff' || job.currentStep !== 'generate_chapter_draft' || !handoff ||
      firstPendingRunTarget(data, run)?.jobId !== jobId || resolveAgentPipelineResumeStep(data, jobId) !== 'generate_chapter_draft')
    throw stale('本章没有有效的主笔交接单。')
  return { job, run, handoff }
}

export function previewAgentWritingRequest(data: AppData, jobId: string, input: ChapterWritingInput | null, readRefs: string[] = []) {
  const { job, run, handoff } = currentWritingHandoff(data, jobId)
  const steps = data.chapterGenerationSteps.filter(s => s.jobId === jobId && s.status === 'completed')
  const contextOutput = (steps.find(s => s.type === 'rebuild_context_with_plan') ?? steps.find(s => s.type === 'build_context'))?.output ?? ''
  const context = extractPromptFromParsed(safeParseJson(contextOutput)) || contextOutput
  const [system, user] = handoff.messages
  if (system?.role !== 'system' || user?.role !== 'user') throw stale('交接单缺少完整写作消息。')
  const base: WritingMessages = [{ role: 'system', content: system.content }, { role: 'user', content: user.content }]
  const preview = composeChapterWritingRequest({ base, plan: handoff.plan, task: handoff.task ?? job.chapterTaskSnapshot ?? undefined,
    context, order: data.generationRunTraces.find(t => t.jobId === jobId)?.promptBlockOrder ?? [],
    contextSource: job.contextSource }, input, undefined, readRefs)
  return { jobId, agentRunId: run.id, handoffId: handoff.handoffId, inputHash: handoff.inputHash, ...preview }
}

export interface DispatchWritingRequest {
  handoffId: string
  expectedRequestHash?: string
  input: ChapterWritingInput | null
}

/** Called after acquiring the existing job execution lock, against a fresh storage read. */
export function bindWritingRequest(data: AppData, job: ChapterGenerationJob, dispatch: DispatchWritingRequest): JobWritingRequest | 'replay' {
  const existing = job.writingRequest
  if (existing?.handoff?.id === dispatch.handoffId) {
    if (JSON.stringify(existing.input) !== JSON.stringify(dispatch.input) ||
        (dispatch.expectedRequestHash !== undefined && existing.handoff.requestHash !== dispatch.expectedRequestHash))
      throw stale('这张交接单已用于不同的写作请求，未再次调用模型。')
    return 'replay'
  }
  const preview = previewAgentWritingRequest(data, job.id, dispatch.input)
  if (preview.handoffId !== dispatch.handoffId || (dispatch.expectedRequestHash !== undefined && preview.requestHash !== dispatch.expectedRequestHash))
    throw stale('写作请求或交接单已改变，未调用模型。')
  return { input: dispatch.input, handoff: { id: preview.handoffId, inputHash: preview.inputHash, requestHash: preview.requestHash } }
}
