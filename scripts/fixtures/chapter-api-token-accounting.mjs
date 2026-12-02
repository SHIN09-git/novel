import { replies } from './chapter-api-tokens.mjs'

export function estimate(text) {
  if (!text.trim()) return 0
  let quarterTokens = 0
  for (const char of text) {
    const cp = char.codePointAt(0)
    quarterTokens += cp >= 0x4e00 && cp <= 0x9fff ? 6 : cp <= 0x7f ? 1 : 4
  }
  return Math.ceil(quarterTokens / 4)
}

// JSON-escaping the fixture's line breaks cannot cost less than their literal form.
export function bodyMessage(messages, body) {
  if (!body?.trim()) return null
  const escaped = JSON.stringify(body).slice(1, -1)
  for (const [messageIndex, { content }] of messages.entries()) {
    if (content.includes(body)) return { messageIndex, representation: 'literal' }
    if (content.includes(escaped)) return { messageIndex, representation: 'json-escaped' }
  }
  return null
}

function readWitness(run, step, role, body) {
  for (const call of run.calls) {
    if (call.step !== step || call.role !== role) continue
    const message = bodyMessage(call.messages, body)
    if (message) return { call: call.index, ...message }
  }
  return null
}

export function fixedWorkflowFloor(before, after) {
  const unavailable = reason => ({ applicable: false, reason })
  const body = before.artifacts.draft?.body
  if (!before.checks.standardCompleted || !after.checks.standardCompleted) return unavailable('Incomplete standard workflow.')
  if (before.fixtureSha256 !== after.fixtureSha256 || !body?.trim() || body !== after.artifacts.draft?.body) {
    return unavailable('The same fixture and identical nonempty draft are required.')
  }
  const fixedCompletions = []
  for (const [step, reply] of Object.entries(replies)) {
    const expected = JSON.stringify(reply)
    const find = run => run.calls.find(c => c.step === step && c.finishReason === 'stop' && c.completion === expected)
    const b = find(before), a = find(after)
    if (!b || !a) return unavailable('Missing fixed complete reply: ' + step)
    fixedCompletions.push({ step, beforeCall: b.index, afterCall: a.index, output: estimate(b.completion) })
  }
  const reads = []
  for (const [step, role] of [['generate_chapter_review', 'extraction'], ['quality_gate', 'reviewer']]) {
    const b = readWitness(before, step, role, body), a = readWitness(after, step, role, body)
    if (!b || !a) return unavailable('Missing whole-body request: ' + step + '/' + role)
    reads.push({ step, role, before: b, after: a })
  }
  const fixedOutput = fixedCompletions.reduce((sum, c) => sum + c.output, 0)
  const oneBody = estimate(body), requiredInput = reads.length * oneBody
  const total = fixedOutput + requiredInput
  const baselineTotal = before.totals.total, fivefoldBudget = Math.floor(baselineTotal / 5)
  return { applicable: true, draftSha256: before.draftSha256, fixedCompletions, fixedOutput, oneBody, reads,
    requiredInput, total, baselineTotal, maxReductionFactor: baselineTotal / total,
    fivefold: { maxAfterTotal: fivefoldBudget, ruledOut: total > fivefoldBudget } }
}
