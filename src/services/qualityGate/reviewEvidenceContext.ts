import type { ChapterPlan } from '../../shared/types'

const bodyReference = '〔同本请求的章节正文全文〕'
const ledgerReference = '写作约束：同本段角色账本首组写作约束。'

function foldLedgerRules(text: string): string {
  if (!text.includes('【角色状态账本切片】')) return text
  return text.split(/(?=^【|^#{1,2} )/m).map(section => {
    if (!/^【角色状态账本切片】\r?\n/.test(section) || section.includes(ledgerReference)) return section
    let first: string | undefined
    return section.replace(/^写作约束：\r?\n- [^\r\n]+(?:\r?\n- [^\r\n]+)*/gm, rules => {
      if (rules === first && rules.length > ledgerReference.length) return ledgerReference
      first ??= rules
      return rules
    })
  }).join('')
}

const issueColumns = ['id', 'type', 'severity', 'title', 'description', 'evidence', 'suggestedFix'] as const

function foldDiagnostics(text: string, body: string, canReferenceBody: boolean): string {
  // QualityGateService emits a pretty JSON array with its closing bracket at column zero.
  // Keep surrounding task instructions, and leave unfamiliar or hand-edited reports verbatim.
  return text.replace(/^(## Consistency Review Diagnostics\n)(\[\n[\s\S]*?^\])(?=\r?$)/gm, (block, heading: string, json: string) => {
    let issues: unknown
    try { issues = JSON.parse(json) } catch { return block }
    if (!Array.isArray(issues) || !issues.length || JSON.stringify(issues, null, 2) !== json) return block
    const rows: string[][] = []
    for (const issue of issues) {
      if (!issue || Object.keys(issue).length !== issueColumns.length ||
        !issueColumns.every(key => typeof issue[key] === 'string')) return block
      rows.push(issueColumns.map(key => key === 'evidence' && canReferenceBody && issue.evidence === body ? bodyReference : issue[key]))
    }
    return heading + JSON.stringify({ columns: issueColumns, rows })
  })
}

const taskPlanFields = new Map<string, keyof ChapterPlan>([
  ['本章目标', 'chapterGoal'], ['本章必须推进的冲突', 'conflictToPush'],
  ['本章允许回收的伏笔', 'foreshadowingToUse'], ['本章禁止回收的伏笔', 'foreshadowingNotToReveal'],
  ['本章结尾钩子', 'endingHook'], ['本章结尾收束', 'endingHook'], ['本章读者应该产生的情绪', 'readerEmotionTarget']
])

/** References are local to one request; the draft and plan themselves are always sent in full. */
export function reviewEvidenceContext(context: string, body: string, plan?: ChapterPlan | null): string {
  if (typeof context !== 'string' || typeof body !== 'string') return context
  const canReferenceBody = body.length >= 128 && !context.includes(bodyReference) && !body.includes(bodyReference)
  let text = foldDiagnostics(context, body, canReferenceBody)
  if (canReferenceBody && text.includes(body)) {
    text = text.replaceAll(body, (copy, offset: number) => {
      const end = offset + copy.length
      return (offset === 0 || text[offset - 1] === '\n') &&
        (end === text.length || text[end] === '\n' || text.startsWith('\r\n', end)) ? bodyReference : copy
    })
  }
  if (plan && !context.includes('〔同 Chapter plan.')) {
    text = text.replace(/^(本章[^：\r\n]+)：([^\r\n]+)$/gm, (line, label: string, value: string) => {
      const key = taskPlanFields.get(label)
      return key && value.length >= 64 && value === plan[key] ? `${label}：〔同 Chapter plan.${key}〕` : line
    })
  }
  return foldLedgerRules(text)
}
