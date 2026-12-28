import type { RevisionSelection, RevisionSelectionPlan } from '../../shared/types'
import { draftContentHash } from '../DraftDiagnosticBindingService'
import { assertSlotBreaks, preserveToneLayout } from './toneLayout'

type Part = { text: string; id?: string }
const exactHash = (body: string) => draftContentHash(JSON.stringify(body))
const fail = (reason: string): never => { throw new Error('局部修订：' + reason) }
const record = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v))
const nonblank = (v: unknown): v is string => typeof v === 'string' && Boolean(v.trim())

function boundary(text: string, at: number) {
  return !(text[at - 1] === '\r' && text[at] === '\n') &&
    !(text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff &&
      text.charCodeAt(at) >= 0xdc00 && text.charCodeAt(at) <= 0xdfff)
}

function locate(body: string, quote: string, start: unknown, occurrence: unknown): number {
  if (start !== undefined) {
    if (occurrence !== undefined || typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 ||
      start + quote.length > body.length || !body.startsWith(quote, start)) return fail('start 与原文不符，或同时指定了 occurrence。')
    return start
  }
  if (occurrence !== undefined && (typeof occurrence !== 'number' || !Number.isSafeInteger(occurrence) || occurrence < 1))
    return fail('occurrence 从 1 开始。')
  let at = body.indexOf(quote)
  if (occurrence === undefined && at !== -1 && body.indexOf(quote, at + 1) !== -1)
    return fail('引文出现多次，请用 occurrence 或 start 定位选区；保留句请引用足够长的唯一原句。')
  for (let i = 1; typeof occurrence === 'number' && i < occurrence && at !== -1; i++) at = body.indexOf(quote, at + 1)
  if (at === -1) return fail('找不到逐字匹配的引文，请重新读取原文（保留空白和标点）。')
  return at
}

function partsFor(range: RevisionSelection, index: number): Part[] {
  const parts: Part[] = []
  let cursor = 0, slot = 0
  function gap(text: string) {
    if (text) parts.push(nonblank(text) ? { id: 's' + (index + 1) + '.' + (++slot), text } : { text })
  }
  const locks = range.keep.map(text => ({ text, at: locate(range.text, text, undefined, undefined) })).sort((a, b) => a.at - b.at)
  for (const lock of locks) {
    if (lock.at < cursor || !boundary(range.text, lock.at) || !boundary(range.text, lock.at + lock.text.length))
      return fail('保留句重叠或截断了换行或 Unicode 字符。')
    gap(range.text.slice(cursor, lock.at))
    parts.push({ text: lock.text })
    cursor = lock.at + lock.text.length
  }
  gap(range.text.slice(cursor))
  return parts
}

export function buildSelectedRevisionPlan(source: string, raw: unknown): RevisionSelectionPlan {
  if (!Array.isArray(raw) || !raw.length) return fail('selections 至少需要一段原文。')
  const ranges = raw.map((v): RevisionSelection => {
    if (!record(v) || !nonblank(v.text) || Object.keys(v).some(k => !['text', 'start', 'occurrence', 'instruction', 'keep'].includes(k)))
      return fail('每个选区需要精确的 text，可附带 start 或 occurrence、keep 和 instruction。')
    if (v.instruction !== undefined && !nonblank(v.instruction)) return fail('选区指令不能为空。')
    if (v.keep !== undefined && (!Array.isArray(v.keep) || !v.keep.every(nonblank))) return fail('keep 必须是原句列表。')
    const start = locate(source, v.text, v.start, v.occurrence)
    if (!boundary(source, start) || !boundary(source, start + v.text.length)) return fail('选区截断了换行或 Unicode 字符。')
    return { start, text: v.text, keep: (v.keep as string[] | undefined) ?? [],
      ...(typeof v.instruction === 'string' ? { instruction: v.instruction } : {}) }
  }).sort((a, b) => a.start - b.start)
  for (let i = 1; i < ranges.length; i++) if (ranges[i].start < ranges[i - 1].start + ranges[i - 1].text.length)
    return fail('选区互相重叠，请合并或缩小选区。')
  if (!ranges.map(partsFor).some(parts => parts.some(p => p.id))) return fail('所有文字都已锁定，没有可改的片段。')
  return { sourceHash: exactHash(source), ranges }
}

export function selectionLayout(plan: RevisionSelectionPlan, source: string) {
  if (plan.sourceHash !== exactHash(source)) return fail('原稿已变化，请重新选取；未将改动套到新稿上。')
  let end = 0
  return plan.ranges.map((range, index) => {
    if (!Number.isSafeInteger(range.start) || range.start < end || !nonblank(range.text) ||
      !source.startsWith(range.text, range.start)) return fail('选区与原稿不匹配。')
    end = range.start + range.text.length
    return { range, parts: partsFor(range, index) }
  })
}

/** The model supplies editable slot values, never source offsets, locked sentences, or a chapter body. */
export function applySelectedEdits(plan: RevisionSelectionPlan, source: string, value: unknown, preserveParagraphs = false) {
  if (!record(value) || !Array.isArray(value.edits) || Object.keys(value).some(k => !['edits', 'changedSummary', 'risks', 'preservedFacts'].includes(k)))
    return fail('模型必须返回 edits，不能返回整章或自行指定替换范围。未保存候选。')
  const rows = selectionLayout(plan, source)
  const slots = new Map(rows.flatMap(r => r.parts.flatMap(p => p.id ? [[p.id, p.text] as const] : [])))
  const edits = new Map<string, string>()
  for (const e of value.edits) {
    if (!record(e) || typeof e.id !== 'string' || typeof e.text !== 'string' ||
      Object.keys(e).some(k => k !== 'id' && k !== 'text') || !slots.has(e.id) || edits.has(e.id))
      return fail('模型返回了未知、重复或不可编辑的片段 ID。未保存候选。')
    if (source.length > slots.get(e.id)!.length && e.text.includes(source)) return fail('模型把完整原稿塞进了选区。')
    if (preserveParagraphs) assertSlotBreaks(slots.get(e.id)!, e.text)
    edits.set(e.id, e.text)
  }
  const chunks: string[] = [], lengths: number[] = []
  let end = 0
  for (const { range, parts } of rows) {
    chunks.push(source.slice(end, range.start))
    const replacement = parts.map(p => {
      const text = p.id ? edits.get(p.id) ?? p.text : p.text
      if (p.id) lengths.push(text.length)
      return text
    }).join('')
    chunks.push(replacement)
    end = range.start + range.text.length
  }
  const revisedText = chunks.join('') + source.slice(end)
  // A slot may start mid-line or just after an unselected Markdown marker.
  if (preserveParagraphs) preserveToneLayout(source, revisedText)
  inspectSelectedRevision(plan, source, revisedText, lengths)
  return { revisedText, selectionEditLengths: lengths, changedSummary: typeof value.changedSummary === 'string' ? value.changedSummary : '',
    risks: typeof value.risks === 'string' ? value.risks : '', preservedFacts: typeof value.preservedFacts === 'string' ? value.preservedFacts : '' }
}

/** Recheck the persisted candidate before displaying a diff or writing it back, including whitespace and CRLF. */
export function inspectSelectedRevision(plan: RevisionSelectionPlan, source: string, body: string, lengths: number[] | undefined) {
  if (!lengths || !body.trim() || body === source) return fail('没有可采纳的局部改动。')
  let at = 0, end = 0, slot = 0
  function literal(text: string) {
    if (!body.startsWith(text, at)) return fail('候选改动了保留句或选区外原文。')
    at += text.length
  }
  const changes = selectionLayout(plan, source).map(({ range, parts }) => {
    literal(source.slice(end, range.start))
    const start = at
    for (const p of parts) {
      if (!p.id) { literal(p.text); continue }
      const size = lengths[slot++]
      if (!Number.isSafeInteger(size) || size < 0 || size > body.length - at) return fail('候选的片段长度无效。')
      at += size
    }
    const after = body.slice(start, at)
    for (const lock of range.keep) if (after.indexOf(lock, after.indexOf(lock) + 1) !== -1)
      return fail('候选重复了指定保留的原句。')
    end = range.start + range.text.length
    return { start: range.start, before: range.text, after, keep: range.keep }
  })
  literal(source.slice(end))
  if (at !== body.length || slot !== lengths.length) return fail('候选在选区外附加了正文或多余片段。')
  return changes
}
