// Only explicit line markers are structural. Quotes and names in prose are not.
const marker = (line: string) =>
  line.trimStart().match(/^(?:>+|(?:#{1,6}|[-+*]|\d{1,9}[.)])(?=\s|$))/u)?.[0]

export function assertSlotBreaks(before: string, after: string): void {
  const breaks = (s: string) => s.match(/\r\n?|\n/gu)?.join('|')
  if (breaks(before) !== breaks(after)) throw new Error('去 AI 味不能移动选区内的换行。未应用任何修改。')
}

export function preserveToneLayout(source: string, text: string, chapter = source): string {
  // Legacy single selections have no offsets. Never guess which occurrence was selected.
  if (chapter !== source && source) {
    const start = chapter.indexOf(source)
    if (start >= 0 && chapter.indexOf(source, start + 1) === -1) {
      const tail = chapter.slice(start + source.length)
      const result = preserveToneLayout(chapter, chapter.slice(0, start) + text + tail)
      return result.slice(start, result.length - tail.length)
    }
  }
  const original = source.split(/(\r\n?|\n)/u)
  const revised = text.split(/(\r\n?|\n)/u)
  const invalid = () => { throw new Error('去 AI 味不能增删段落或改变换行。未应用任何修改。') }
  if (original.length !== revised.length) invalid()
  for (let i = 0; i < original.length; i += 2) {
    if (Boolean(original[i].trim()) !== Boolean(revised[i].trim())) invalid()
    if (marker(original[i]) !== marker(revised[i])) {
      throw new Error('去 AI 味不能改变标题层级、列表或引用标记。未应用任何修改。')
    }
    // Full-text responses may normalize CRLF to LF. Restore the source separators.
    if (revised[i].trim()) original[i] = revised[i]
  }
  return original.join('')
}
