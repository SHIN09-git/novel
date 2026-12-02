import type { ChapterGenerationJob, ChapterGenerationStep, ChapterPlan, ChapterTask } from './types'

export interface ChapterWritingInput {
  mode: 'extend' | 'compose'
  parts: ({ text: string } | { ref: string })[]
  voice?: string
}

export interface JobWritingRequest {
  input: ChapterWritingInput | null
  handoff?: { id: string; inputHash: string; requestHash: string }
}

export function canSetInitialWritingInput(job: ChapterGenerationJob, steps: ChapterGenerationStep[]): boolean {
  const draft = steps.find(s => s.jobId === job.id && s.type === 'generate_chapter_draft')
  return (job.status === 'idle' || job.status === 'paused') && !job.proseMode && !job.writingRequest &&
    draft?.status === 'pending' && !draft.output
}

export interface ChapterProseHandoff {
  kind: 'awaiting_prose_draft'
  handoffId: string
  inputHash: string
  plan: ChapterPlan
  task?: ChapterTask
  messages: readonly { role: string; content: string }[]
  includedHardCanonItemIds: string[]
}

export interface AgentDraftSubmission {
  actorTag?: string
  handoffId: string
  title: string
  body: string
}

export function readChapterProseHandoff(step?: ChapterGenerationStep): ChapterProseHandoff | null {
  if (step?.type !== 'generate_chapter_draft' || !step.output || step.status === 'completed') return null
  try {
    const value = JSON.parse(step.output)
    return value?.kind === 'awaiting_prose_draft' && typeof value.handoffId === 'string' &&
      typeof value.inputHash === 'string' && value.plan && Array.isArray(value.messages) ? value : null
  } catch { return null }
}
