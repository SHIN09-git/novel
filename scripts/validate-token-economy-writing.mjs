import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { repoRoot } from './utils/repo-root.mjs'
import { loadDomainModules } from './utils/load-domain-modules.mjs'

// The pinned hashes also run in a clean checkout. --before independently verifies their snapshot origin.
const [flag, beforeDir] = process.argv.slice(2)
if (flag && (flag !== '--before' || !beforeDir)) throw new Error('Usage: validate-token-economy-writing.mjs [--before <src>]')
const entries = ['services/ai/GenerationPipelineAI', 'services/ai/AIClient']
const current = await loadDomainModules(...entries, 'services/TokenEstimator')
let before
if (beforeDir) {
  const bundle = await build({ stdin: { resolveDir: resolve(repoRoot, beforeDir), contents: entries.map(e => `export * from './${e}'`).join('\n') },
    absWorkingDir: repoRoot, bundle: true, platform: 'node', format: 'esm', target: 'node22', write: false })
  before = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
}

const task = {
  goal: '让修表师认出修理单上的压痕，但不让她知道是谁改过取件时间。',
  conflict: '柜台关门前，她得在交回原单和保住客人的寄存凭证之间做选择。',
  suspenseToKeep: '第二张复写联究竟到了谁手里，留到后章。', allowedPayoffs: '允许她认出纸角的双道压痕。',
  forbiddenPayoffs: '不得揭示改动取件时间者的身份。', endingHook: '收束在她把收据翻到背面，没有签名。',
  readerEmotion: '先以为误会可以解开，最后仍对那张收据放心不下。', targetWordCount: '1900-2500',
  styleRequirement: '对白中不要直说猜疑，用两个人拿纸的不同手势表现。', mustOpenWithBeat: '接住柜台将落未落的木闩。',
  povPolicy: { mode: '限知', povCharacterId: 'repairer-7', perceptionChannels: ['柜台前的视线', '隔板后传来的报时声'] },
  storyTimeWindow: { date: '2026-11-27', weekday: '周五', range: '17:00–17:15' }
}
const plan = {
  chapterTitle: '收据背面', chapterGoal: task.goal, conflictToPush: task.conflict, characterBeats: '递纸时换左手，右手没有离开木闩。',
  foreshadowingToUse: task.allowedPayoffs, foreshadowingNotToReveal: task.forbiddenPayoffs, endingHook: task.endingHook,
  readerEmotionTarget: task.readerEmotion, estimatedWordCount: task.targetWordCount, openingContinuationBeat: task.mustOpenWithBeat,
  carriedPhysicalState: '右腕仍包着夹板。', carriedEmotionalState: '暂时信任对方，不等于谅解。',
  unresolvedMicroTensions: '客人一直没有脱下另一只手套。', forbiddenResets: '不能再写一次进门或卸下夹板。',
  allowedNovelty: { allowedNewRules: ['旧表可作临时抵押，但必须先注销单号。'], notes: '只可在柜台执行。' },
  forbiddenNovelty: { forbiddenLoreReveals: ['不得解释表盖内侧的字母。'], notes: '不许把猜测写成事实。' }
}
const opts = { chapterTask: task, targetChapterOrder: 8, mode: 'conservative', estimatedWordCount: '9999', readerEmotionTarget: 'STALE_EMOTION' }
// Fixed input, not a live PromptBuilder output: this test freezes the inner request only.
const context = [
  '## 3. 本章任务契约', '本章目标：' + task.goal, '本章必须推进的冲突：' + task.conflict,
  '本章必须保留的悬念：' + task.suspenseToKeep, '本章允许回收的伏笔：' + task.allowedPayoffs,
  '本章禁止回收的伏笔：' + task.forbiddenPayoffs, '本章结尾钩子：' + task.endingHook,
  '本章读者应该产生的情绪：' + task.readerEmotion, '本章预计字数：' + task.targetWordCount,
  '文风要求：' + task.styleRequirement, '章首动作锚点：' + task.mustOpenWithBeat,
  '视角边界：限知；视角角色 ID：repairer-7；只经以下渠道感知：柜台前的视线、隔板后传来的报时声。不得直接描写渠道外的现场或内心。',
  '故事时间窗：2026-11-27 周五 17:00–17:15。本章当下的行动不得跳出此窗。',
  '章首动作锚点：' + task.mustOpenWithBeat, '正文前 200 字接住上一章末句定格的动作；不要求逐字复述。'
].join('\n')
const custom = '手存快照：保留断行、空格和重复。  \r\n旧批注引用过「' + task.goal + '」，并不是授权。\r\n副本\n副本'
const draft = { title: '木闩', body: Array.from({ length: 46 }, (_, i) =>
  `第${i + 1}个刻度。她把纸放在玻璃台面上，看着那个人伸出左手，先按住纸角，才把收据慢慢转向自己。`).join('\r\n') }
const review = { timelineProblems: [], settingConflicts: [], characterOOC: [], foreshadowingMisuse: [], pacingProblems: [],
  emotionPayoffProblems: [], suggestions: [], severitySummary: 'low', issues: [] }
const project = 'fixture-project', run = 'fixture-run'
const phases = { planning: ['planner', plan], writing: ['prose', draft], review: ['reviewer', review] }

async function capture(api, phase, invoke, answer = phases[phase][1]) {
  const calls = [], settings = { apiProvider: 'local', modelName: phases[phase][0], maxTokens: 8192 }
  const client = new api.AIClient(settings, { async chatCompletion(request) {
    calls.push(request)
    return { ok: true, content: JSON.stringify(answer), finishReason: 'stop' }
  } }, run, project)
  const result = await invoke(new api.GenerationPipelineAI(client))
  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call.settings, settings)
  assert.equal(call.settings.maxTokens, 8192)
  assert.equal(call.runId, run)
  assert.deepEqual(call.usageContext, { projectId: project, phase })
  assert.deepEqual(call.messages.map(m => m.role), ['system', 'user'])
  return { result, messages: call.messages, user: call.messages[1].content }
}

const opening = { ...opts, targetChapterOrder: 1 }
const isolated = { ...opening, authoritativeChapterTask: true }
const fallback = { ...opts, chapterTask: { ...task, targetWordCount: '', readerEmotion: '' }, readerEmotionTarget: '' }
const savedPlan = custom + '\r\n【批准的计划】\r\n' + JSON.stringify(plan, null, 2)
const embedded = custom + '\r\n【原稿】\r\n' + draft.body + '\r\n【作者手记】\r\n结尾保留。'
const retry = { retryReason: '正文超过作者上限。', previousDraft: draft }
const cases = [
  ['continue-plan', 'planning', context, opts],
  ['continue-draft', 'writing', context, opts],
  ['custom-plan-fallback', 'planning', custom, fallback],
  ['custom-draft-fallback', 'writing', savedPlan, fallback],
  ['opening-plan', 'planning', custom, opening],
  ['opening-draft', 'writing', custom, opening],
  ['isolated-opening-draft', 'writing', custom, isolated],
  ['continue-revise', 'writing', embedded, { ...opts, ...retry }],
  ['continue-regenerate', 'writing', custom, { ...opts, retryReason: retry.retryReason }],
  ['opening-manual-revise', 'writing', custom, { ...opening, ...retry }],
  ['isolated-opening-overflow', 'writing', custom, { ...isolated, ...retry, retryIssueTypes: ['chapter_task_length'] }],
  ['isolated-opening-underflow', 'writing', custom, { ...isolated, retryReason: '正文低于下限。', previousDraft: draft }],
  ['isolated-opening-ending', 'writing', custom, { ...isolated, ...retry, retryReason: '结尾位置与次数不符。',
    retryIssueTypes: ['chapter_task_post_phrase_tail', 'chapter_task_phrase_count', 'chapter_task_forbidden_source_inquiry'] }],
  ['isolated-opening-regenerate', 'writing', custom, { ...isolated, retryReason: '正文不完整。' }]
]

// SHA-256 of the UTF-8 JSON message array captured from tmp/api-token-before-20261202/src.
const frozen = {
  'continue-plan': 'a2de9e3b454f9a9a4e4fe2532e93665f7325b677e9571be91a29dc739c313910',
  'continue-draft': 'a295bbb4eb436c831252736b90763ab90179f13930fcd09fcbf88a08858dbb6c',
  'custom-plan-fallback': 'c949fb604d804efc54df6774cfaf006a8180a35eac14ed08675cd2fcbde79368',
  'custom-draft-fallback': '97b326317d96ea7e7a761259630fdbc24a76045b8a38d284cef250341561608f',
  'opening-plan': '5e5d22c0551dc3ec6cfe09d94f6babda0954d3d90978304021f400476f5f6e06',
  'opening-draft': '1f216fb85181e2104bca586b3d21b8b1723375dbcc05ba699656fb1c1c067dfd',
  'isolated-opening-draft': '37b71a467aa0da7accfe9bbbf096750cf5e1d0020b2c315390b2773cf7ca4b07',
  'continue-revise': 'bbc20c8f4454bf874b71edaa6986e6210fd8ea41e2a016ab99d17389a79774b2',
  'continue-regenerate': '90195d5e612758d142754c0d0c6d99b006acfc24eb49b76cb43224a5b82a8ba9',
  'opening-manual-revise': '59a746f93dd285737662a159e4e7742a6da1628559bd8d7917f3c42f1c4ccc9c',
  'isolated-opening-overflow': '0dcb5d197149f0c0c3350e5335bd946504b1b5c95d69695d0bed340c5628812a',
  'isolated-opening-underflow': 'e3fcb7fbc0efbc2bd3f367d7d242a2ef8d2bbd7c5cbd1f6c2787f87d625d6c07',
  'isolated-opening-ending': '6a5df214de0f0ab4df4c6de1dc47957daff1b0b60b8425e5eb4d3227bf69e83d',
  'isolated-opening-regenerate': '40e9f5239227e6bea2fe9f2950c97eb60a6c424fd69efba3996aa167e017a3b0'
}

async function wireHashes(api) {
  const hashes = {}
  for (const [name, phase, ctx, options] of cases) {
    const planning = phase === 'planning'
    const { result, messages } = await capture(api, phase, ai => planning
      ? ai.generateChapterPlan(ctx, options) : ai.generateChapterDraft(plan, ctx, options))
    assert.equal(result.ok && result.usedAI, true, name)
    if (!planning) assert.equal(result.data.body, draft.body, name)
    const preview = planning ? api.chapterPlanMessages(ctx, options) : api.chapterDraftMessages(plan, ctx, options)
    assert.deepEqual(preview, messages, name + ': exported builder and transport differ')
    hashes[name] = createHash('sha256').update(JSON.stringify(messages), 'utf8').digest('hex')
  }
  return hashes
}
if (before) assert.deepEqual(await wireHashes(before), frozen, 'frozen source does not match the pinned messages')
assert.deepEqual(await wireHashes(current), frozen, 'default planning/writing transport differs from the frozen messages')
console.log('PASS ' + cases.length + ' frozen planning/writing message hashes (continuation, opening and retries)')

// Independent consistency review still uses a verbatim reference only for an unambiguous complete copy.
const count = (text, value) => text.split(value).length - 1
const reviewing = ctx => ai => ai.generateConsistencyReview(draft, ctx)
async function reviewPrompt(ctx) {
  const actual = await capture(current, 'review', reviewing(ctx))
  assert.equal(actual.result.ok && actual.result.usedAI, true)
  if (before) {
    const old = await capture(before, 'review', reviewing(ctx))
    assert.deepEqual(actual.messages[0], old.messages[0])
    assert.deepEqual(actual.result.data, old.result.data)
    const size = messages => messages.reduce((n, m) => n + current.TokenEstimator.estimate(m.content), 0)
    assert.ok(size(actual.messages) < size(old.messages), 'independent review input should still be smaller')
  }
  return actual.user
}
function checkRange(text, ctx, expected) {
  assert.ok(text.includes(ctx))
  assert.equal(count(text, expected), 1)
  const [, first, last] = /Use Context lines (\d+)-(\d+) verbatim/.exec(text)
  assert.equal(ctx.split('\n').slice(Number(first) - 1, Number(last)).join('\n').replace(/\r$/, ''), expected)
}
const independent = await reviewPrompt(context)
assert.ok(independent.includes(context) && independent.includes(draft.body) && independent.includes(draft.title))
for (const type of ['timeline_conflict', 'worldbuilding_conflict', 'character_knowledge_leak', 'character_motivation_gap', 'character_ooc',
  'foreshadowing_misuse', 'foreshadowing_leak', 'geography_or_physics_conflict', 'previous_chapter_contradiction', 'continuity_gap', 'other']) assert.ok(independent.includes(type))
checkRange(await reviewPrompt(embedded), embedded, draft.body)
for (const ctx of [draft.body.slice(0, -4), '引语：' + draft.body + '（未完）', draft.body + '\n' + draft.body]) {
  const { user } = await capture(current, 'review', reviewing(ctx))
  assert.ok(user.includes('Draft body:\n' + draft.body + '\n\nContext:\n' + ctx))
}
const tiny = (await capture(current, 'review', ai => ai.generateConsistencyReview({ title: '短章', body: '停。' }, '停。'))).user
assert.ok(tiny.includes('Draft body:\n停。\n\nContext:\n停。'))
const finding = { id: 'i1', type: 'previous_chapter_contradiction', severity: 'high', title: '夹板去向',
  description: '上一章没有拆夹板。', evidence: '她弯起右腕。', relatedChapterIds: ['ch-7'], relatedCharacterIds: ['repairer-7'],
  relatedForeshadowingIds: [], suggestedFix: '让她换左手。', revisionInstruction: '保留夹板，改成用左手递纸。', status: 'open' }
const reviewed = await capture(current, 'review', reviewing(draft.body), { ...review, severitySummary: 'high', issues: [finding] })
assert.equal(count(reviewed.user, draft.body), 1)
assert.equal(reviewed.result.data.severitySummary, 'high')
for (const [key, value] of Object.entries(finding)) assert.deepEqual(reviewed.result.data.issues[0][key], value)
assert.equal((await capture(current, 'review', reviewing(context), { issues: [] })).result.ok, false)
console.log('PASS independent consistency review: full evidence, body references and response contract')
