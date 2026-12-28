import type { RevisionGenerationRequest } from '../../shared/types'
import { preserveToneLayout } from '../revision/toneLayout'
import { validateRevisionResultSchema, type AISchemaValidator } from './AISchemaValidator'
import { asObject } from './responseNormalizers/primitives'

// Standard and custom revisions still see the whole chapter. An exact offset
// distinguishes identical selections in different scenes.
export function nearbyStyleContext(request: RevisionGenerationRequest): string | null {
  const { fullChapterText: body, targetRange: target, nearbyStyleOffset: offset } = request
  if (request.revisionScope !== 'local' || request.type !== 'polish_style' || !target?.trim() ||
      offset === undefined || !Number.isSafeInteger(offset) || offset < 0 || body.slice(offset, offset + target.length) !== target) return null
  const before = body.slice(0, offset).split(/\r\n|[\r\n]/u)
  const after = body.slice(offset + target.length).split(/\r\n|[\r\n]/u)
  // Keep the remainder of the selected paragraph and one nonblank neighbour
  // on each side. Never cut a sentence to meet a character budget.
  let first = before.length - 1
  if (first > 0) first--
  while (first > 0 && !before[first].trim()) first--
  let last = 0
  if (after.length > 1) last++
  while (last < after.length - 1 && !after[last].trim()) last++
  const left = before.slice(first).join('\n')
  const right = after.slice(0, last + 1).join('\n')
  if (body.length - (left.length + target.length + right.length) < 400) return null
  return ['本次仅润色选区措辞。以下为相邻原文，不是整章；不能推断未提供的情节。',
    left.trim() && `选区前（只读）：\n${left}`, right.trim() && `选区后（只读）：\n${right}`].filter(Boolean).join('\n')
}

export function supportsSparseRevision(request: RevisionGenerationRequest): boolean {
  return request.revisionScope === 'full' && request.fullChapterText.length >= 1200 &&
    ['reduce_ai_tone', 'fix_character_knowledge', 'fix_foreshadowing', 'fix_ooc', 'remove_repeated_explanation'].includes(request.type)
}

export const validateSparseRevision: AISchemaValidator = value => {
  const obj = asObject(value)
  if (!('edits' in obj)) return validateRevisionResultSchema(value)
  if (!Array.isArray(obj.edits) || 'revisedText' in obj) {
    return { ok: false, schemaName: '修订结果', issues: [{ path: '$.edits', message: '请返回 edits 数组或 revisedText，不可同时返回两者。' }] }
  }
  return validateRevisionResultSchema({ ...obj, revisedText: '' })
}

/** Apply every anchor against the same source version, never against an earlier replacement. */
export function expandSparseRevision(value: unknown, source: string, preserveParagraphs = false, chapter = source): unknown {
  const obj = asObject(value)
  if (!('edits' in obj)) {
    return preserveParagraphs && typeof obj.revisedText === 'string'
      ? { ...obj, revisedText: preserveToneLayout(source, obj.revisedText, chapter) }
      : value
  }
  const fail = (): never => { throw new Error('AI 返回结构不符合修订合约：替换片段必须在底稿中唯一、互不重叠且不跨行。未应用任何修改。') }
  if (!Array.isArray(obj.edits) || 'revisedText' in obj) return fail()
  const spans = obj.edits.map(edit => {
    const { before, after } = asObject(edit)
    if (typeof before !== 'string' || !before.trim() || typeof after !== 'string' || /[\r\n]/u.test(before) || /[\r\n]/u.test(after)) return fail()
    const start = source.indexOf(before)
    if (start === -1 || source.indexOf(before, start + 1) !== -1) return fail()
    return { start, end: start + before.length, after }
  }).sort((a, b) => a.start - b.start)
  const parts: string[] = []
  let cursor = 0
  for (const span of spans) {
    if (span.start < cursor) return fail()
    parts.push(source.slice(cursor, span.start), span.after)
    cursor = span.end
  }
  const revisedText = parts.join('') + source.slice(cursor)
  if (!revisedText.trim()) return fail()
  return { ...obj, revisedText: preserveParagraphs ? preserveToneLayout(source, revisedText) : revisedText }
}
