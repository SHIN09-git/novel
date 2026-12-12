import type { ChapterGenerationJob, ChapterPlan, ChapterTask, GenerationRunTrace, PromptBlockOrderItem } from '../../shared/types'
import { readContextSelection, type ChapterContextSelection } from '../../shared/chapterContextSelection'
import { draftContentHash } from '../DraftDiagnosticBindingService'

type Trace = Pick<GenerationRunTrace, 'promptBlockOrder' | 'contextSelection'>
type Entry = { ref: string; fingerprint: string; text: string }
type Section = { heading: string; entries: Entry[] } | { fixed: string }
export interface ChapterDirectory {
  text: string
  originalChars: number
  entries: Pick<Entry, 'ref' | 'fingerprint'>[]
}

const optionalKinds = new Map([
  ['recent-chapters', 'recent_chapters'],
  ['remote-compressed-summary', 'remote_summary'],
  ['timeline-events', 'timeline']
])

function eligible(job: ChapterGenerationJob) {
  return job.targetChapterOrder > 1 && job.contextSource === 'auto' && !job.proseMode && !job.writingRequest
}

// Slice the already authorized prompt. No additional project lookup or re-rendering of book facts.
function sections(context: string, order: PromptBlockOrderItem[]): Section[] | undefined {
  const blocks = order.filter(b => b.included)
  const heads = Array.from(context.matchAll(/^## ([^\r\n]+)\r?\n/gm))
  if (!blocks.length || heads.length !== blocks.length ||
      new Set(blocks.map(b => b.id)).size !== blocks.length ||
      new Set(blocks.map(b => b.title)).size !== blocks.length ||
      blocks.some((b, i) => heads[i][1] !== b.title)) return
  const parts: Section[] = [{ fixed: context.slice(0, heads[0].index) }]
  blocks.forEach((b, i) => {
    const raw = context.slice(heads[i].index, heads[i + 1]?.index)
    const heading = heads[i][0]
    const body = raw.slice(heading.length)
    if (b.forced || !optionalKinds.has(b.id) || optionalKinds.get(b.id) !== b.kind || !body.trim()) {
      parts.push({ fixed: raw })
      return
    }
    // A recap usually has one ### heading per chapter. Keep unstructured history as one unit.
    const chunks = body.startsWith('### ') ? body.split(/(?=^### )/m) : [body]
    const entries = chunks.map((text, j) => ({
      ref: b.id + ':' + (j + 1),
      fingerprint: draftContentHash(JSON.stringify([b.id, b.kind, heading, text])),
      text
    }))
    parts.push({ heading, entries })
  })
  return parts
}

export function chapterDirectory(job: ChapterGenerationJob, context: string, trace?: Trace): ChapterDirectory | undefined {
  if (!eligible(job) || !trace) return
  const parts = sections(context, trace.promptBlockOrder)
  if (!parts) return
  const entries: ChapterDirectory['entries'] = []
  const text = parts.map(part => {
    if ('fixed' in part) return part.fixed
    const rows = part.entries.map(({ ref, fingerprint, text }) => {
      entries.push({ ref, fingerprint })
      const hint = Array.from(text.trim().replace(/\s+/g, ' ')).slice(0, 32).join('')
      return ref + ' [' + text.length + '] ' + JSON.stringify(hint)
    })
    return part.heading + rows.join('\n') + '\n\n'
  }).join('')
  if (entries.length) return { text, originalChars: context.length, entries }
}

export const selectionBinding = (job: ChapterGenerationJob, plan: ChapterPlan, task: ChapterTask) =>
  draftContentHash(JSON.stringify([job.id, job.targetChapterOrder, plan, task]))

export function recordSelection(directory: ChapterDirectory, refs: unknown, binding: string): ChapterContextSelection {
  const available = new Set(directory.entries.map(e => e.ref))
  const all = Array.isArray(refs) && refs.length === 1 && refs[0] === '*'
  const valid = Array.isArray(refs) && refs.length <= available.size &&
    new Set(refs).size === refs.length && refs.every(id => available.has(id))
  return {
    binding, mode: all ? 'all' : valid ? 'select' : 'fallback',
    originalChars: directory.originalChars, planningChars: directory.text.length,
    entries: directory.entries.map(e => ({ ...e, selected: !valid || refs.includes(e.ref) }))
  }
}

export function draftContext(job: ChapterGenerationJob, context: string, trace: Trace | undefined,
  plan: ChapterPlan, task: ChapterTask): { text: string; receipt?: ChapterContextSelection['draft'] } {
  const choice = readContextSelection(trace?.contextSelection)
  if (!trace || !choice || !eligible(job)) return { text: context }
  function full(status: 'full' | 'changed') {
    return { text: context, receipt: { status, omitted: [], originalChars: context.length, sentChars: context.length } }
  }
  if (choice.mode !== 'select') return full('full')
  if (selectionBinding(job, plan, task) !== choice.binding) return full('changed')
  const parts = sections(context, trace.promptBlockOrder)
  if (!parts) return full('changed')
  const current = parts.flatMap(p => 'fixed' in p ? [] : p.entries)
  // The gap analysis can rebuild context between planning and drafting. Never apply stale positions.
  if (current.length !== choice.entries.length || current.some((item, i) =>
    item.ref !== choice.entries[i].ref || item.fingerprint !== choice.entries[i].fingerprint)) return full('changed')
  const omitted = choice.entries.filter(e => !e.selected).map(e => e.ref)
  const skip = new Set(omitted)
  const text = parts.map(part => {
    if ('fixed' in part) return part.fixed
    const body = part.entries.filter(e => !skip.has(e.ref)).map(e => e.text).join('')
    return body ? part.heading + body : ''
  }).join('')
  return { text, receipt: { status: 'applied', omitted, originalChars: context.length, sentChars: text.length } }
}
