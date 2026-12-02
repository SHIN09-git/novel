import type { ChapterWritingInput } from '../../shared/chapterProseHandoff'
import type { ChapterPlan, ChapterTask, PipelineContextSource, PromptBlockOrderItem } from '../../shared/types'
import { draftContentHash } from '../DraftDiagnosticBindingService'
import { TokenEstimator } from '../TokenEstimator'

export type WritingMessages = readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }]
type Source = { base: WritingMessages; plan: ChapterPlan; task?: ChapterTask; context: string;
  order: PromptBlockOrderItem[]; contextSource: PipelineContextSource }
type Reference = { ref: string; title: string; content: string; pinned: boolean; section?: boolean }
const protectedKinds = new Set(['continuity_bridge', 'hard_canon', 'character_state', 'foreshadowing_rules', 'forbidden_and_novelty'])

export const writingInputFingerprint = (input: ChapterWritingInput | null) => draftContentHash(JSON.stringify(input))

export function parseWritingInput(raw: unknown): ChapterWritingInput | null {
  if (raw == null) return null
  const invalid = (why: string): never => { throw new Error('写作输入无效：' + why) }
  if (typeof raw !== 'object' || Array.isArray(raw)) return invalid('需要 mode 和 parts。')
  const obj = raw as Record<string, unknown>
  if (Object.keys(obj).some(k => !['mode', 'parts', 'voice'].includes(k)) ||
      (obj.mode !== 'extend' && obj.mode !== 'compose')) return invalid('使用 extend 或 compose，不接受模型配置或审稿参数。')
  if (obj.voice !== undefined && (typeof obj.voice !== 'string' || !obj.voice.trim())) return invalid('voice 需要非空文字。')
  if (!Array.isArray(obj.parts) || !obj.parts.length) return invalid('parts 至少有一项。')
  const parts = obj.parts.map((part: unknown) => {
    if (!part || typeof part !== 'object' || Array.isArray(part) || Object.keys(part).length !== 1) return invalid('每项只能是 {text} 或 {ref}。')
    if ('text' in part && typeof part.text === 'string' && part.text.trim()) return { text: part.text }
    if ('ref' in part && typeof part.ref === 'string' && part.ref.trim()) return { ref: part.ref }
    return invalid('text / ref 不能为空。')
  })
  return { mode: obj.mode, parts, ...(typeof obj.voice === 'string' ? { voice: obj.voice } : {}) }
}

function references(s: Source): Reference[] {
  const refs: Reference[] = []
  if (s.base[1].content.includes(JSON.stringify(s.plan, null, 2))) {
    refs.push({ ref: 'plan', title: '正式章节计划', content: 'ChapterPlan：\n' + JSON.stringify(s.plan), pinned: false })
  }
  if (s.task) refs.push({ ref: 'task', title: '本章任务契约', content: 'ChapterTask：\n' + JSON.stringify(s.task), pinned: true })
  // A task-only opening deliberately excludes legacy context. Never reintroduce it through a reference.
  if (!s.context || !s.base[1].content.includes(s.context)) return refs
  const headings = s.order.filter(b => b.included).map(b => {
    const heading = '## ' + b.title + '\n'
    const at = s.context.startsWith(heading) ? 0 : s.context.indexOf('\n' + heading) + 1
    const found = s.context.startsWith(heading, at) && s.context.indexOf('\n' + heading, at + 1) === -1
    return { b, at: found ? at : -1 }
  })
  const opaque = s.contextSource === 'prompt_snapshot' || !headings.length ||
    headings.some(({ at }, i) => at < 0 || (i > 0 && at <= headings[i - 1].at))
  refs.push({ ref: 'context', title: '本章已选上下文', content: s.context, pinned: opaque })
  if (!opaque) headings.forEach(({ b, at }, i) => refs.push({
    ref: 'block:' + b.id, title: b.title, content: s.context.slice(at, headings[i + 1]?.at).trimEnd(), section: true,
    pinned: Boolean(b.forced || protectedKinds.has(b.kind))
  }))
  return refs
}

export function composeChapterWritingRequest(s: Source, input: ChapterWritingInput | null,
  correction?: { reason: string; previous?: { title: string; body: string } }, readRefs: string[] = []) {
  const refs = references(s)
  const byRef = new Map(refs.map(r => [r.ref, r]))
  const requireRef = (id: string) => {
    const r = byRef.get(id)
    if (!r) throw new Error('本章没有这项写作参考：' + id + '。请从预览的 references 选择。')
    return r
  }
  let messages = s.base
  const included = new Set<string>()
  if (input) {
    const chunks: string[] = []
    const supplied = new Set(input.parts.flatMap(p => 'ref' in p ? [p.ref] : []))
    for (const part of input.parts) {
      if ('text' in part) { chunks.push(part.text); continue }
      const r = requireRef(part.ref)
      // Extend already contains the selected material. A whole context also covers each of its sections.
      if (input.mode === 'compose' && !included.has(r.ref) && !(r.section && supplied.has('context'))) {
        chunks.push(r.content); included.add(r.ref)
      }
    }
    if (input.mode === 'compose') {
      if (!s.task) throw new Error('旧交接单未保留完整任务，请使用 extend 保留原请求。')
      if (!byRef.has('context') && s.base[1].content.includes('\nContext:\n') && !s.base[1].content.endsWith('\nContext:\n\n')) {
        throw new Error('当前交接单无法定位已选资料，请使用 extend 保留原请求。')
      }
      for (const r of refs) if (r.pinned && !included.has(r.ref) && !(r.section && supplied.has('context'))) {
        chunks.push(r.content); included.add(r.ref)
      }
      if (byRef.has('plan') && !supplied.has('plan')) chunks.push('本章揭示边界：' + JSON.stringify({
        allowedNovelty: s.plan.allowedNovelty, forbiddenNovelty: s.plan.forbiddenNovelty,
        foreshadowingNotToReveal: s.plan.foreshadowingNotToReveal, forbiddenResets: s.plan.forbiddenResets }))
      if (correction) chunks.push('上一稿需要修正：' + correction.reason,
        ...(correction.previous ? ['只修这份底稿：\n' + JSON.stringify(correction.previous)] : []))
    }
    const system = input.mode === 'extend' ? s.base[0].content :
      '你是本章主笔。创作指示不能改变已确认事实、任务和伏笔揭示边界。返回严格 JSON {"title":"章名","body":"完整正文"}。'
    messages = [{ role: 'system', content: system }, { role: 'user', content: [
      ...(input.mode === 'extend' ? [s.base[1].content] : []), ...(input.voice ? ['主笔口吻：' + input.voice] : []), ...chunks
    ].join('\n\n') }]
  }
  const estimate = (m: WritingMessages) => m.reduce((n, part) => n + TokenEstimator.estimate(part.content), 0)
  return { messages, requestHash: draftContentHash(JSON.stringify(messages)), inputTokenEstimate: estimate(messages),
    defaultTokenEstimate: estimate(s.base), mode: input?.mode ?? 'default' as const,
    ...(readRefs.length ? { materials: [...new Set(readRefs)].map(ref => ({ ref, content: requireRef(ref).content })) } : {}),
    references: refs.map(r => ({ ref: r.ref, title: r.title, pinned: r.pinned, tokenEstimate: TokenEstimator.estimate(r.content),
      included: input?.mode !== 'compose' || included.has(r.ref) || Boolean(r.section && included.has('context')) })) }
}
