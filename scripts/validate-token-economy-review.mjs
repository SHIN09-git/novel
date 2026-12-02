// Offline: --baseline <src> --tokens compares inputs; --replay-missing-dir <dir> replays saved old/new post outputs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { repoRoot } from './utils/repo-root.mjs'

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, tokens: { type: 'boolean' }, 'replay-missing-dir': { type: 'string' }
} })
const services = [
  'services/ai/ChapterReviewAI', 'services/ai/QualityGateAI', 'services/QualityGateService',
  'services/ai/AIClient', 'main/services/MainAIJsonClient',
  'services/promptFormatters/characterFormatters', 'renderer/src/views/generation/pipelineSteps/consistencyReview',
  'renderer/src/views/generation/pipelineSteps/postDraftAnalysis'
]
async function load(src) {
  const result = await build({
    stdin: { contents: services.map(file => "export * from './" + file + "'").join('\n'), resolveDir: src },
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    footer: { js: '//# sourceURL=review-token-fixture-bundle.mjs' }
  })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
const current = await load(resolve(repoRoot, 'src'))
const before = values.baseline ? await load(resolve(repoRoot, values.baseline)) : null

const cast = ['许澜', '陆青', '余绍', '康平'].map((name, i) => ({ id: 'c' + i, name, role: ['账房', '旧友', '守仓', '船工'][i] }))
const clues = [{ id: 'seal', title: '封签缺角', status: 'partial', weight: 'high', treatmentMode: 'hint', description: '封签右下角缺了半寸；不是撕痕。' }]
const facts = cast.map(({ id }, i) => ({
  characterId: id, category: 'resource', label: '押银', value: i === 0 ? 0 : 17 + i,
  unit: '两', trackingLevel: 'hard', sourceChapterOrder: 6
}))
const body = Array.from({ length: 28 }, (_, i) => {
  const action = ['许澜将票夹举到油灯下，露出半个被水洇开的“押”字。',
    '陆青没有点头，只把掌心里的木牌翻过来，扣在账册右边。',
    '余绍按住缺角的封签，又沿着折痕轻轻捋了一遍。',
    '康平等到仓外第三声梆响，才把湿透的绳结搁上窗台。'][i % 4]
  return '第' + (i + 1) + '栏。' + action
}).join('\n\n') + '\n许澜说：“我没付钱。”'
const draft = { title: '刻错的封签', body }
const goal = '只核对旧仓封签和票夹上写下的收到日期，不得让不在场者作证。许澜认得印章，却不能认定盖章的人；证据只够她留住木牌，不足以让她对旧友改口。'
const plan = {
  chapterTitle: draft.title, chapterGoal: goal, conflictToPush: '旧友拒绝说出作证人的名字。',
  characterBeats: '许澜不再信任陆青。', foreshadowingToUse: '仅暗示缺角', foreshadowingNotToReveal: '幕后签发人',
  endingHook: '木牌背面朝下', readerEmotionTarget: '迟疑', estimatedWordCount: '1800',
  openingContinuationBeat: '接过窗台上的票夹', carriedPhysicalState: '右指受伤', carriedEmotionalState: '迟疑',
  unresolvedMicroTensions: '还未答复的债务', forbiddenResets: '不可让伤口消失',
  allowedNovelty: { allowedNewCharacters: [], allowedNewRules: [], allowedNewSystemMechanics: [],
    allowedNewOrganizationsOrRanks: [], allowedLoreReveals: [], notes: '保留换行\n和引号"。' }, forbiddenNovelty: '不准凭空添规则'
}
const ledger = current.formatCharacterStateLedgerSlice(cast, facts)
// Stored prompt snapshots can still carry the per-character rules written by the original formatter.
const rules = ['写作约束：', '- 不得让角色花费超过当前余额，除非正文交代收入、借款、赊账、偷取或其他合理来源。',
  '- 不得让角色使用未持有物品。', '- 不得让角色知道尚未记录为已知的信息或秘密。',
  '- 不得让伤势、能力限制、位置和承诺无解释消失。'].join('\n')
const oldLedger = cast.map(({ name }, i) => ['### 角色：' + name, '资源：', current.formatStateFact(facts[i]), rules].join('\n')).join('\n\n')
const context = [
  '# 第 7 章写作 Prompt', '## 2. 上一章结尾衔接 Bridge\n上一章末，带伤的右指还捏着票夹。',
  '## 3. 本章任务契约\n本章目标：' + goal, '## 4. 不可违背设定 HardCanonPack\n只有旧仓印可以放货。',
  '## 5. 当前角色硬状态\n【角色状态账本切片】\n\n' + ledger,
  '【角色卡按需切片】\n陆青与许澜：旧友已失信，不能回到相互信任。许澜不知道签发人。',
  '## 6. 本章伏笔操作规则\n封签缺角：hint，不得提前兑现。', '## 9. 最近章节详细回顾\n前章二人没有付款。',
  '## 12. 风格要求 StyleEnvelope\n样稿：“门响了一声。再一声。”\n只许账房视角。'
].join('\n\n')
const bodyRef = '〔同本请求的章节正文全文〕'
const rulesRef = '写作约束：同本段角色账本首组写作约束。'
const columns = ['id', 'type', 'severity', 'title', 'description', 'evidence', 'suggestedFix']
const issues = Array.from({ length: 16 }, (_, i) => ({
  id: 'issue-' + i, type: 'character', severity: i === 0 ? 'high' : 'medium', title: '核对第' + i + '条签注',
  description: '注意此行不是付款记录。\n另见 "账簿[' + i + ']"。', evidence: i === 0 ? '' : '票夹旁的墨迹：' + i,
  suggestedFix: i % 2 === 0 ? '保留谁未到场的限制。' : '', status: 'open', revisionInstruction: ''
}))
const active = issues.map(issue => Object.fromEntries(columns.map(key => [key, issue[key]])))
const hard = { characterId: 'c0', category: 'resource', key: 'pledge', label: '押银', changeType: 'transaction',
  beforeValue: 3, afterValue: 0, delta: -3, evidence: '最后三两交了押。', confidence: 0.75, riskLevel: 'high',
  suggestedTransactionType: 'decrement', linkedCardFields: ['abilitiesAndResources'] }
const soft = { characterId: 'c1', changeSummary: '拒绝交出印章', newCurrentEmotionalState: '警惕',
  newRelationshipWithProtagonist: '不再信任', newNextActionTendency: '扣住木牌', relatedChapterId: null, confidence: 0.8 }
const bridge = { lastSceneLocation: '窗台', lastPhysicalState: '伤指发颤', lastEmotionalState: '警惕', lastUnresolvedAction: '翻牌',
  lastDialogueOrThought: '我没付钱。', immediateNextBeat: '接住木牌', mustContinueFrom: '末声梆响', mustNotReset: '不能复原伤指', openMicroTensions: '欠款谁还' }
const candidate = { title: '半个押字', description: '票夹下残印只有一半', firstChapterOrder: 7, suggestedWeight: 'high',
  recommendedTreatmentMode: 'hint', expectedPayoff: '将来比对仓印', relatedCharacterIds: ['c0'], notes: '不揭签发人' }
const change = { foreshadowingId: 'seal', suggestedStatus: 'partial', recommendedTreatmentMode: 'hint',
  evidenceText: '缺角的封签', notes: '只能暗示', confidence: 0.7 }
const raw = { chapterReview: { summary: '票夹未交', newInformation: '封签缺角', characterChanges: '陆青扣住木牌',
  newForeshadowing: '半个押字', resolvedForeshadowing: '', endingHook: '木牌翻面', riskWarnings: '',
  continuityBridgeSuggestion: bridge, characterStateChangeSuggestions: [hard] },
  characterSuggestions: [soft], foreshadowingExtraction: { newForeshadowingCandidates: [candidate], advancedForeshadowingIds: ['seal'],
    resolvedForeshadowingIds: [], abandonedForeshadowingCandidates: [{ ...candidate, title: '旧票号' }], statusChanges: [change] } }
const { characterStateChangeSuggestions: hardRows, ...reviewOnly } = raw.chapterReview
const missing = { ...raw, chapterReview: reviewOnly }
const flat = { ...missing, characterStateChangeSuggestions: hardRows }

function capture(h, postDraftReply) {
  const calls = []
  const client = Client => ({ async requestJson(...args) {
    const [system, user, normalize, fallback, , validate, options] = args
    const call = { system, user, normalize, fallback, validate, phase: options.phase }
    calls.push(call)
    if (!postDraftReply) return { ok: false, usedAI: false, data: fallback }
    return new Client({ apiProvider: 'local' }, { chatCompletion({ messages }) {
      assert.deepEqual(messages, [{ role: 'system', content: system }, { role: 'user', content: user }])
      call.wire = messages.map(m => m.content)
      const reply = options.phase === 'extraction' ? postDraftReply : !('dimensions' in fallback) ? {
        ...raw.chapterReview, characterStateChangeSuggestions: []
      } : {
        ...fallback, overallScore: 88, pass: true, issues: [], requiredFixes: [], optionalSuggestions: [],
        dimensions: Object.fromEntries(Object.keys(fallback.dimensions).map(key => [key, 88]))
      }
      return { ok: true, content: JSON.stringify(reply) }
    } }).requestJson(...args)
  } })
  return {
    calls, analysis: new h.ChapterReviewAI(client(h.AIClient)), gate: new h.QualityGateAI(client(h.MainAIJsonClient))
  }
}
function restore(text) {
  return text.replaceAll(rulesRef, () => rules).replaceAll('〔同 Chapter plan.chapterGoal〕', () => goal)
    .replaceAll(bodyRef, () => body)
}
function gateContext(call) { return call.user.split('\nContext:\n').at(-1) }
function analysisContext(call) { return call.user.split('\n上下文：\n')[1].split('\n\n章节正文：\n')[0] }
const scenarios = [
  ['plain', '只许账房视角；硬状态押银为零。', false],
  ['standard-current-ledger', context, false],
  ['standard-archived-ledger', context.replace(ledger, () => oldLedger), false],
  ['standard-copy', context + '\n\n核对用正文副本：\n' + body, false],
  ['strict-diagnostics', context, true]
]

async function measure(h, isCurrent) {
  const samples = []
  for (const [name, ctx, strict] of scenarios) {
    const { calls, analysis, gate } = capture(h, isCurrent ? flat : raw)
    const working = { generationRunTraces: [], consistencyReviewReports: [], chapters: [], characterStateFacts: [],
      memoryUpdateCandidates: [], characterStateChangeCandidates: [] }
    const state = { draftResult: draft, working, context: ctx }
    let extracted
    await h.runChapterReviewStep({ state, options: { targetChapterOrder: 7 }, job: { id: 'job' }, step: { id: 'review' },
      snapshot: { selectedCharacterIds: cast.map(c => c.id), selectedForeshadowingIds: clues.map(c => c.id) },
      env: { project: { id: 'p' }, scoped: { characters: cast, foreshadowings: clues }, getAiService: () => analysis,
        updateStepInData(data, _id, update) { extracted = JSON.parse(update.output); return data } } })
    let independent = 0
    await h.runConsistencyReviewStep({ state, options: {}, step: { id: 'step' },
      job: { id: 'job', projectId: 'p', pipelineRecipeId: strict ? 'strict' : 'standard', targetChapterOrder: 7 },
      env: { project: { id: 'p' }, updateStepInData: data => data, getAiService: () => ({
        generateConsistencyReview(received, evidence) {
          independent++
          assert.deepEqual(received, draft); assert.equal(evidence, ctx)
          return { ok: true, data: { issues: [...issues, { ...issues[0], id: 'obsolete', status: 'ignored' }], suggestions: [], severitySummary: 'high' } }
        }
      }) } })
    const report = await h.QualityGateService.evaluateChapterDraft({ projectId: 'p', jobId: 'job', chapterId: null, draftId: null,
      chapterDraft: draft, chapterPlan: plan, context: ctx, consistencyReports: state.working.consistencyReviewReports, aiService: gate })
    assert.equal(independent, Number(strict)); assert.deepEqual(calls.map(c => c.phase), ['extraction', 'review'])
    assert(calls[0].user.endsWith('章节正文：\n' + body)); assert(calls[1].user.includes('Draft body:\n' + body + '\n\nContext:'))
    assert.deepEqual(JSON.parse(calls[1].user.split('Chapter plan:\n')[1].split('\n\nDraft title:')[0]), plan)
    assert.equal(extracted.analysisMode, 'unified')
    assert(!Object.hasOwn(extracted, 'characterStateChangeSuggestions'), 'wire-only field must not enter the stored step output')
    const valid = calls[0].validate(raw)
    assert(valid.ok, JSON.stringify(valid.issues)); assert(!calls[0].validate({}).ok)
    assert.deepEqual(extracted.chapterReview.continuityBridgeSuggestion, bridge)
    assert.deepEqual(extracted.chapterReview.characterStateChangeSuggestions, [hard])
    assert.deepEqual(extracted.characterSuggestions, [soft]); assert.deepEqual(extracted.foreshadowingExtraction, raw.foreshadowingExtraction)
    assert.deepEqual(calls[0].normalize({ ...raw, characterSuggestions: [{ ...soft, characterId: 'outside' }] }).characterSuggestions, [])
    if (isCurrent) {
      for (const obj of [hard, soft, bridge, candidate, change, raw, raw.chapterReview, raw.foreshadowingExtraction]) {
        for (const key of Object.keys(obj)) assert(calls[0].user.includes(key), 'missing extraction field: ' + key)
      }
      for (const item of [...cast, ...clues]) for (const value of Object.values(item)) assert(calls[0].user.includes(value))
      assert.equal(restore(analysisContext(calls[0])), ctx)
      const [base, diagnostic] = gateContext(calls[1]).split('\n\n## Consistency Review Diagnostics\n')
      assert.equal(restore(base), ctx)
      if (strict) {
        const table = JSON.parse(diagnostic)
        assert.deepEqual(table.columns, columns)
        assert.deepEqual(table.rows.map(row => Object.fromEntries(columns.map((key, i) => [key, row[i]]))), active)
        assert(!report.pass); assert(report.issues.some(i => i.linkedConsistencyIssueId === 'issue-0'))
      }
      if (name === 'standard-copy') for (const call of calls) assert.equal(call.user.split(body).length - 1, 1)
    }
    samples.push({ name, independent, calls, extracted, report })
  }
  return samples
}

const after = await measure(current, true)
const original = before ? await measure(before, false) : null
if (original) for (const [i, sample] of after.entries()) {
  const old = original[i]
  assert.deepEqual(sample.extracted, old.extracted)
  const stable = ({ id, createdAt, ...report }) => report
  assert.deepEqual(stable(sample.report), stable(old.report))
  for (const [j, call] of sample.calls.entries()) {
    assert.equal(call.system, old.calls[j].system); assert.deepEqual(call.fallback, old.calls[j].fallback)
  }
}

const unified = after[0].calls[0]
for (const { calls: [analysis, gate] } of after) {
  assert.equal(analysis.wire[1].split('\n', 1)[0], '请一次完成章节生成后的结构化分析，输出严格 JSON，不要写审稿散文。')
  assert.equal(gate.wire[1].split('\n', 1)[0], 'You are a quality gate reviewer for a long-form novel generation pipeline.')
}
assert(unified.user.includes('四个顶层字段必须全部返回'))
assert(unified.user.includes('无硬状态变化也必须在顶层返回 "characterStateChangeSuggestions":[]'))
const shape = JSON.parse(unified.user.split('\n', 2)[1])
assert.deepEqual(Object.keys(shape), ['chapterReview', 'characterStateChangeSuggestions', 'characterSuggestions', 'foreshadowingExtraction'])
assert.deepEqual(shape.characterStateChangeSuggestions, []); assert(!Object.hasOwn(shape.chapterReview, 'characterStateChangeSuggestions'))
const field = 'characterStateChangeSuggestions'
const both = (top, nested) => ({ ...missing, [field]: top, chapterReview: { ...reviewOnly, [field]: nested } })
const legacyEmpty = { ...raw, chapterReview: { ...reviewOnly, [field]: [] } }
const reorderedKeys = Object.fromEntries(Object.entries(hard).reverse())
for (const [reply, expected] of [
  [raw, raw], [flat, raw], [both([reorderedKeys], hardRows), raw],
  [legacyEmpty, legacyEmpty], [{ ...missing, [field]: [] }, legacyEmpty], [both([], []), legacyEmpty]
]) {
  const untouched = structuredClone(reply)
  const replay = capture(current, reply)
  const result = await replay.analysis.generatePostDraftAnalysis(body, context, cast, clues)
  assert(result.ok && result.usedAI && !result.parseError)
  assert.deepEqual(result.data, unified.normalize(expected)); assert.deepEqual(reply, untouched)
  assert.deepEqual(replay.calls.map(c => c.phase), ['extraction'])
}
async function rejectStateLayout(reply, path, chapterBody = body) {
  const validation = unified.validate(reply)
  assert.deepEqual(current.validatePostDraftAnalysisWireSchema(reply), validation)
  assert(!validation.ok && validation.issues.some(i => i.path === path), 'expected rejection at ' + path)
  assert.throws(() => unified.normalize(reply), e => e.message.includes(path))
  const replay = capture(current, reply)
  const result = await replay.analysis.generatePostDraftAnalysis(chapterBody, context, cast, clues)
  assert(!result.ok && result.usedAI && result.data === null && result.parseError?.includes(path))
  assert.deepEqual(replay.calls.map(c => c.phase), ['extraction'])
  assert(replay.calls[0].wire[1].endsWith('章节正文：\n' + chapterBody.trim()))
}
const topPath = '$.' + field, nestedPath = '$.chapterReview.' + field
await rejectStateLayout(missing, topPath)
for (const wrong of [null, false, '[]', {}, 0]) {
  await rejectStateLayout({ ...missing, [field]: wrong }, topPath)
  await rejectStateLayout({ ...missing, chapterReview: { ...reviewOnly, [field]: wrong } }, nestedPath)
  await rejectStateLayout(both(wrong, []), topPath)
  await rejectStateLayout(both([], wrong), nestedPath)
}
const other = { ...hard, key: 'second-pledge' }
for (const [top, nested] of [[[], hardRows], [hardRows, []], [[{ ...hard, afterValue: '0' }], hardRows],
  [[{ ...hard, notes: '' }], hardRows], [[hard, other], [other, hard]]]) {
  await rejectStateLayout(both(top, nested), topPath)
}
await rejectStateLayout({ ...flat, [field]: [null] }, topPath + '[0]')
await rejectStateLayout({ ...flat, [field]: [{ ...hard, linkedCardFields: 'not an array' }] }, topPath + '[0].linkedCardFields')
await rejectStateLayout({ ...missing, chapterReview: { ...reviewOnly, [field]: [null] } }, nestedPath + '[0]')
for (const reply of [{ ...flat, chapterReview: null }, { ...flat, characterSuggestions: null }, { ...flat, foreshadowingExtraction: {} }]) {
  const replay = capture(current, reply)
  const result = await replay.analysis.generatePostDraftAnalysis(body, context, cast, clues)
  assert(!result.ok && result.data === null && result.parseError)
}
if (values['replay-missing-dir']) {
  for (const arm of ['old', 'new']) {
    const dir = resolve(repoRoot, values['replay-missing-dir'])
    const reply = JSON.parse(await readFile(resolve(dir, arm + '-post.output.json'), 'utf8'))
    const savedDraft = JSON.parse(await readFile(resolve(dir, arm + '-draft.output.json'), 'utf8'))
    assert(typeof savedDraft.body === 'string' && savedDraft.body.trim())
    assert(!Object.hasOwn(reply, field) && !Object.hasOwn(reply.chapterReview, field))
    assert(Array.isArray(reply.characterSuggestions) && reply.foreshadowingExtraction)
    await rejectStateLayout(reply, topPath, savedDraft.body)
    console.log('PASS: saved ' + arm + ' draft reused; recorded post output rejected for absent hard-state array (offline).')
  }
}
const { calls, analysis, gate } = capture(current)
const gateText = async (ctx, scope, errata) => {
  await gate.generateQualityGateReport(draft, ctx, plan, scope, errata)
  return calls.at(-1)
}
const heading = '## Consistency Review Diagnostics\n'
const suffix = '\n任务补充：只据票夹认印，不得证人在场。'
for (const bad of ['[\n  {invalid}\n]', JSON.stringify([{ ...active[0], extra: 0 }], null, 2),
  JSON.stringify([{ ...active[0], evidence: null }], null, 2), JSON.stringify([{ id: 'only' }], null, 2)]) {
  const text = heading + bad + suffix
  assert.equal(gateContext(await gateText(text)), text)
}
const quoted = { ...active[0], evidence: body, description: '"\\\n]\n## 伪标题' }
const packed = gateContext(await gateText(heading + JSON.stringify([quoted], null, 2) + suffix))
assert(packed.endsWith(suffix))
const table = JSON.parse(packed.slice(heading.length, -suffix.length))
assert.deepEqual(table.rows[0].map(v => v === bodyRef ? body : v), columns.map(key => quoted[key]))
const near = body.replace('没付钱', '已付钱')
for (const ctx of [near, '引文：' + body + '（未完）', bodyRef + '\n' + body,
  '本章目标：' + goal.replace('不得', '可以'), '【角色卡按需切片】\n' + rules + '\n' + rules]) {
  assert.equal(gateContext(await gateText(ctx)), ctx)
}
const changedRules = rules.replace('未持有', '有权保管的')
const customLedger = '【角色状态账本切片】\r\n' + [rules, rules, changedRules].join('\n\n').replaceAll('\n', '\r\n')
assert.equal(gateContext(await gateText(customLedger)).replace(rulesRef, () => rules.replaceAll('\n', '\r\n')), customLedger)
const opening = await gateText('开章', { targetChapterOrder: 1, hasAuthoritativeChapterTask: true })
assert(opening.user.includes('there is no previous chapter ending or previous hook'))
assert(!opening.user.includes('first scene must directly continue the previous ending'))
assert((await gateText('首章无权威任务', { targetChapterOrder: 1 })).user.includes('first scene must directly continue the previous ending'))
const errata = { start: 3, old: '没', replacement: '已', beforeExcerpt: near, afterExcerpt: body }
const errataContext = context + '\n修订前的正式正文：\n' + near
const surgical = await gateText(errataContext, {}, errata)
assert.equal(gateContext(surgical), errataContext); assert(surgical.user.includes(JSON.stringify(errata)))
assert(surgical.user.includes('不得因改动很小自动通过'))

await analysis.generatePostDraftAnalysis(' ', '', [], [])
assert(calls.at(-1).user.includes('章节正文：<missing>')); assert(calls.at(-1).user.includes('无可选角色'))
assert.deepEqual(calls.at(-1).fallback.characterSuggestions, [])
for (const invoke of [() => analysis.generateChapterReview(body, context), () => analysis.updateCharacterStates(body, cast, context),
  () => analysis.extractForeshadowing(body, clues, context, cast)]) {
  await invoke()
  assert.equal(restore(analysisContext(calls.at(-1))), context); assert(calls.at(-1).user.endsWith(body))
}
let fallbackOutput
const replay = capture(current, missing)
await current.runChapterReviewStep({ state: { draftResult: draft, context, working: { memoryUpdateCandidates: [], characterStateChangeCandidates: [] } },
  job: { id: 'j' }, step: { id: 's' }, options: { targetChapterOrder: 7 },
  env: { project: { id: 'p' }, scoped: { characters: cast, foreshadowings: clues }, getAiService: () => replay.analysis,
    updateStepInData(data, _id, update) { fallbackOutput = JSON.parse(update.output); return data } } })
assert.deepEqual(replay.calls.map(c => c.phase), ['extraction', 'review'])
assert.equal(fallbackOutput.chapterReview.summary, raw.chapterReview.summary)
assert.equal(fallbackOutput.analysisMode, 'legacy_review_fallback'); assert.deepEqual(fallbackOutput.characterSuggestions, [])
assert.deepEqual(fallbackOutput.foreshadowingExtraction, rawEmptyClues())
function rawEmptyClues() { return Object.fromEntries(Object.keys(raw.foreshadowingExtraction).map(key => [key, []])) }

if (values.tokens) {
  assert(original, '--tokens requires --baseline <src>')
  const messages = [...original, ...after].flatMap(sample => sample.calls.map(call => call.wire))
  // Only a locally cached vocabulary may be loaded. No prompt or library data goes to a provider.
  const python = ['import json,sys,tiktoken,tiktoken.load', 'def offline(*args): raise RuntimeError("o200k_base vocabulary not cached")',
    'tiktoken.load.read_file=offline', 'enc=tiktoken.get_encoding("o200k_base")',
    'print(json.dumps([sum(len(enc.encode_ordinary(s)) for s in pair) for pair in json.load(sys.stdin)]))'].join('\n')
  const r = spawnSync('python', ['-X', 'utf8', '-c', python], { input: JSON.stringify(messages), encoding: 'utf8' })
  assert.equal(r.status, 0, String(r.error ?? r.stderr))
  const counts = JSON.parse(r.stdout)
  console.log('o200k_base, system + user input only (independent strict review excluded from both totals):')
  for (const [i, sample] of after.entries()) {
    const old = counts.slice(i * 2, i * 2 + 2), next = counts.slice((i + after.length) * 2, (i + after.length) * 2 + 2)
    const sum = ([a, b]) => a + b
    assert(sum(next) < sum(old), sample.name + ': expected net input savings')
    console.log(sample.name + ': ' + old.join(' + ') + ' -> ' + next.join(' + ') + '; saved ' + (sum(old) - sum(next)))
  }
}
console.log('PASS: evidence round trips, field contracts, standard/strict dispatch, diagnostics, opening/errata and fallback' +
  (original ? '; snapshot outputs and local gate results match.' : '.'))
