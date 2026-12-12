/** Persist decisions and receipts, never the book text or the raw model reply. */
export interface ChapterContextSelection {
  mode: 'select' | 'all' | 'fallback'
  binding: string
  entries: { ref: string; fingerprint: string; selected: boolean }[]
  planningChars: number
  originalChars: number
  draft?: {
    status: 'applied' | 'full' | 'changed'
    omitted: string[]
    originalChars: number
    sentChars: number
  }
}

const refPattern = /^(recent-chapters|remote-compressed-summary|timeline-events):[1-9]\d*$/
const stamp = (s: unknown) => typeof s === 'string' && /^draft-v1-[0-9a-f]{16}-\d+$/.test(s)
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** Malformed or legacy state must never authorize removal. */
export function readContextSelection(value: unknown): ChapterContextSelection | undefined {
  const s = value as ChapterContextSelection | undefined
  if (!s || !['select', 'all', 'fallback'].includes(s.mode) || !stamp(s.binding) ||
      !count(s.originalChars) || !count(s.planningChars) || !Array.isArray(s.entries) || !s.entries.length) return
  const seen = new Set<string>()
  for (const item of s.entries) {
    if (!item || typeof item.ref !== 'string' || !refPattern.test(item.ref) || seen.has(item.ref) ||
        !stamp(item.fingerprint) || typeof item.selected !== 'boolean' || (s.mode !== 'select' && !item.selected)) return
    seen.add(item.ref)
  }
  const d = s.draft
  if (d && (!['applied', 'full', 'changed'].includes(d.status) || !count(d.originalChars) || !count(d.sentChars) ||
      !Array.isArray(d.omitted) || !d.omitted.every(id => seen.has(id)))) return
  return {
    mode: s.mode, binding: s.binding, originalChars: s.originalChars, planningChars: s.planningChars,
    entries: s.entries.map(({ ref, fingerprint, selected }) => ({ ref, fingerprint, selected })),
    ...(d && { draft: { status: d.status, originalChars: d.originalChars, sentChars: d.sentChars, omitted: [...d.omitted] } })
  }
}
