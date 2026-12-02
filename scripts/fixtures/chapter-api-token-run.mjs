import { createHash, createHmac } from 'node:crypto'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import { anchors, at, body, contextProbes, dimensions, fixture, profiles, replies, task } from './chapter-api-tokens.mjs'
import { bodyMessage, estimate } from './chapter-api-token-accounting.mjs'

// This worker runs one version and one profile. Do not change the host clock or read credentials.
const RealDate = Date
const time = RealDate.parse(at)
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [time])) }
  static now() { return time }
}
let seq = 0
function uuid() {
  const hex = createHmac('sha256', 'chapter-api-tokens-v1').update(String(++seq)).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), '4' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-')
}
crypto.randomUUID = uuid
syncBuiltinESMExports()
Object.defineProperty(globalThis.crypto, 'randomUUID', { value: uuid })
globalThis.fetch = () => { throw new Error('Network disabled in chapter token benchmark') }

const hash = s => createHash('sha256').update(s).digest('hex')

async function run({ bundle, profile }) {
  const h = await import(pathToFileURL(bundle).href)
  const raw = fixture(profile)
  const { projectId, ...profileData } = raw
  const data = h.normalizeAppData(profileData)
  const order = profiles[profile] + 1
  const prepared = h.AgentRunService.prepareSingleChapterRun({
    appData: data, projectId, targetChapterOrder: order, chapterTaskSnapshot: structuredClone(task)
  })
  const { job } = prepared
  if (job.pipelineRecipe?.id !== 'standard' || data.chapters.some(c => c.order === order)) throw Error('Expected an unstarted standard new chapter')
  const options = { targetChapterOrder: order, pipelineMode: 'standard', estimatedWordCount: task.targetWordCount,
    readerEmotionTarget: task.readerEmotion, budgetMode: 'standard', budgetMaxTokens: 16000 }
  const calls = []
  const evidenceText = { ...anchors, actorId: raw.characters[0].id, clueId: raw.foreshadowings[0].id }
  let step = null
  function transport(role) {
    return { async chatCompletion(request) {
      const messages = structuredClone(request.messages)
      if (!Array.isArray(messages) || !messages.length || messages.some(m => typeof m.role !== 'string' || typeof m.content !== 'string')) {
        throw Error('Unsupported chat message shape; do not silently undercount.')
      }
      const content = Object.hasOwn(replies, step) ? JSON.stringify(replies[step]) : null
      const input = messages.reduce((n, m) => n + estimate(m.content), 0)
      const output = content === null ? 0 : estimate(content)
      const text = messages.map(m => m.content).join('\n')
      const escapedBody = JSON.stringify(body).slice(1, -1)
      const outsideDraft = text.replaceAll(body, '').replaceAll(escapedBody, '')
      calls.push({ index: calls.length + 1, step, role, phase: request.usageContext?.phase ?? null,
        messages, messageEstimates: messages.map(m => estimate(m.content)), completion: content,
        finishReason: content === null ? null : 'stop', input, output, total: input + output,
        evidence: { ...Object.fromEntries(Object.entries(evidenceText).map(([k, v]) => [k, outsideDraft.includes(v)])),
          fullBody: bodyMessage(messages, body) !== null } })
      if (content === null) throw Error('Unexpected production request in step ' + step + '; no synthetic reply defined')
      return { ok: true, content, finishReason: 'stop' }
    } }
  }
  const settings = data.settings
  const ai = new Map()
  const diagnostics = new h.DiagnosticsService(transport('reviewer'))
  const diagnosticInputs = []
  const result = await h.runPipelineFromStepEngine(prepared.appData, job.id, 'context_need_planning', options, {
    ...options, project: data.projects[0], data: prepared.appData, scoped: h.projectData(data, projectId),
    runId: job.id, aiSettings: settings, getAiSettings: () => settings,
    getAiService: async role => {
      if (!ai.has(role)) ai.set(role, new h.AIService(settings, { projectId, runId: job.id, transport: transport(role) }))
      return ai.get(role)
    },
    diagnostics: Object.fromEntries(['auditNovelty', 'analyzeRedundancy', 'evaluateQualityGate']
      .map(k => [k, request => {
        const text = request.chapterDraft?.body ?? request.generatedText ?? request.body
        diagnosticInputs.push({ step, method: k, bodySha256: typeof text === 'string' ? hash(text) : null })
        return diagnostics[k](request)
      }])),
    persistWorking: async next => next,
    updateStepInData: (current, id, patch, jobPatch = {}) => {
      const record = current.chapterGenerationSteps.find(s => s.id === id)
      if (patch.status === 'running') step = record.type
      return { ...current,
        chapterGenerationSteps: current.chapterGenerationSteps.map(s => s.id === id ? { ...s, ...patch, updatedAt: at } : s),
        chapterGenerationJobs: current.chapterGenerationJobs.map(j => j.id === record.jobId ? { ...j, ...jobPatch, updatedAt: at } : j) }
    }
  })
  const steps = result.chapterGenerationSteps.filter(s => s.jobId === job.id)
  const draft = result.generatedChapterDrafts.find(d => d.jobId === job.id)
  const trace = result.generationRunTraces.find(t => t.jobId === job.id)
  const quality = result.qualityGateReports.find(r => r.id === trace?.qualityGateReportId)
  const consistency = result.consistencyReviewReports.find(r => r.id === trace?.consistencyReviewReportId)
  const redundancy = result.redundancyReports.find(r => r.id === trace?.redundancyReportId)
  const verdict = result.editorialVerdicts.find(r => r.id === trace?.editorialVerdictId)
  const novelty = trace?.noveltyAuditResult
  const candidates = result.memoryUpdateCandidates.filter(c => c.jobId === job.id)
  const bodyHash = draft && h.draftContentHash(draft.body)
  const bound = r => Boolean(r && draft && r.draftId === draft.id && r.draftContentHash === bodyHash)
  const stepOutput = type => {
    try { return JSON.parse(steps.find(s => s.type === type)?.output ?? '') } catch { return null }
  }
  const checks = {
    standardCompleted: result.chapterGenerationJobs.find(j => j.id === job.id)?.status === 'completed' &&
      job.pipelineRecipe.steps.every(s => steps.some(x => x.type === s.type && x.status === 'completed')),
    newUnacceptedDraft: draft?.status === 'draft' && !result.chapters.some(c => c.projectId === projectId && c.order === order),
    exactNonemptyBody: Boolean(body.trim() && draft?.body === body),
    planUsed: stepOutput('generate_chapter_plan')?.chapterTitle === replies.generate_chapter_plan.chapterTitle,
    unifiedAnalysis: stepOutput('generate_chapter_review')?.analysisMode === 'unified',
    extractionReadWholeBody: calls.some(c => c.step === 'generate_chapter_review' && c.evidence.fullBody),
    reviewerReadWholeBody: calls.some(c => c.step === 'quality_gate' && c.evidence.fullBody),
    boundQuality: bound(quality) && dimensions.every(d => Number.isFinite(quality.dimensions[d])) &&
      quality.issues.some(i => i.evidence === anchors.review),
    boundCombinedConsistency: bound(consistency) && consistency.issues.some(i =>
      i.evidence === anchors.review && quality?.issues.some(q => q.linkedConsistencyIssueId === i.id)),
    boundRedundancy: bound(redundancy),
    boundNovelty: Boolean(draft && novelty?.sourceDraftId === draft.id && novelty.sourceContentHash === bodyHash),
    hardCanonChecked: quality?.hardCanonAudit?.checkedRuleIds.includes('two-signatures') === true &&
      quality.hardCanonAudit.draftContentHash === bodyHash && quality.hardCanonAudit.findings.some(f =>
        f.ruleId === 'two-signatures' && f.excerpt && body.slice(f.start, f.end) === f.excerpt),
    boundCandidates: ['chapter_review', 'character', 'foreshadowing'].every(type => candidates.some(c =>
      c.type === type && c.status === 'pending' && c.sourceDraftId === draft?.id && c.sourceDraftContentHash === bodyHash)),
    localDiagnosticsReadSameDraft: ['auditNovelty', 'analyzeRedundancy', 'evaluateQualityGate'].every(k =>
      diagnosticInputs.some(i => i.method === k && i.bodySha256 === hash(body))),
    editorialCoverage: bound(verdict) && verdict.coverage.quality === 'current' && verdict.coverage.consistency === 'current'
  }
  const byStep = steps.map(s => {
    const hits = calls.filter(c => c.step === s.type)
    const input = hits.reduce((a, c) => a + c.input, 0), output = hits.reduce((a, c) => a + c.output, 0)
    return { step: s.type, status: s.status, error: s.errorMessage, calls: hits.length, input, output, total: input + output }
  })
  const input = calls.reduce((a, c) => a + c.input, 0), output = calls.reduce((a, c) => a + c.output, 0)
  return { profile, fixtureSha256: hash(JSON.stringify(raw)), historyChapters: data.chapters.length,
    targetChapter: order, characters: data.characters.length, foreshadowings: data.foreshadowings.length,
    draftChars: [...(draft?.body ?? '')].length, draftSha256: draft && hash(draft.body),
    calls, byStep, totals: { calls: calls.length, input, output, total: input + output }, checks, diagnosticInputs,
    missingContextProbes: Object.entries(contextProbes).flatMap(([stage, keys]) =>
      keys.filter(key => !calls.some(c => c.step === stage && c.evidence[key])).map(key => ({ step: stage, key, text: evidenceText[key] }))),
    artifacts: { steps, draft, quality, consistency, novelty, redundancy, verdict, candidates, trace } }
}

run(workerData).then(value => parentPort.postMessage(value))
