import assert from 'node:assert/strict'
import { loadDomainModules } from './utils/load-domain-modules.mjs'

const { chapterDirectory, draftContext, recordSelection, selectionBinding,
  chapterPlanMessages, chapterDraftMessages, normalizeGenerationRunTrace } =
  await loadDomainModules('services/ai/chapterContextDirectory', 'services/ai/GenerationPipelineAI', 'shared/normalizers/runTrace')

const job = { id: 'job', targetChapterOrder: 7, contextSource: 'auto' }
const task = { goal: '送到旧码头，不揭开封条。' }
const plan = { chapterTitle: '第七章', chapterGoal: task.goal }
const options = { targetChapterOrder: 7, chapterTask: task, mode: 'standard' }
const blocks = [
  ['bridge', 'continuity_bridge', '承接', '船还没有靠岸。'],
  ['hard-canon', 'hard_canon', '硬设定', '船上只有一封信。'],
  ['character-hard-state', 'character_state', '硬状态', '收信人不知寄信人姓名。'],
  ['rules', 'foreshadowing_rules', '伏笔', '不能拆信。'],
  ['recent-chapters', 'recent_chapters', '回顾', '### 第五章\n' + '潮声。'.repeat(50) + '五章末段\n\n### 第六章\n' + '雨声。'.repeat(50) + '六章末段'],
  ['remote-compressed-summary', 'remote_summary', '阶段', '旧港的记录。'.repeat(30) + '封底抄件'],
  ['timeline-events', 'timeline', '时间线', '### 入夜\n' + '码头。'.repeat(50) + '夜半钟声'],
  ['unrecognized', 'timeline', '未知资料', '新类型默认保留。'],
  ['style-envelope', 'style', '风格', '少用比喻。'],
  ['forbidden', 'forbidden_and_novelty', '禁止事项', '不增加新人物。']
]
const context = '固定前缀\n' + blocks.map(([, , title, body]) => '## ' + title + '\n' + body + '\n\n').join('')
const trace = { promptBlockOrder: blocks.map(([id, kind, title]) => ({ id, kind, title, included: true })) }
const directory = chapterDirectory(job, context, trace)
const binding = selectionBinding(job, plan, task)
const withChoice = refs => ({ ...trace, contextSelection: recordSelection(directory, refs, binding) })
const render = (t, j = job, c = context, p = plan, a = task) => draftContext(j, c, t, p, a)
const choice = withChoice(['recent-chapters:2', 'timeline-events:1'])
const projected = render(choice)
const planner = chapterPlanMessages(context, { ...options, directory })[1].content
const prose = chapterDraftMessages(plan, projected.text, options)[1].content
assert.match(planner, /optionalContextRefs/)
assert.doesNotMatch(planner, /五章末段|六章末段|封底抄件|夜半钟声/)
assert.match(prose, /六章末段/)
assert.match(prose, /夜半钟声/)
assert.doesNotMatch(prose, /五章末段|封底抄件|optionalContextRefs/)
assert.deepEqual(projected.receipt.omitted, ['recent-chapters:1', 'remote-compressed-summary:1'])
for (const source of [planner, prose, render(withChoice([])).text]) {
  for (const value of ['固定前缀', ...blocks.filter((_, i) => i < 4 || i > 6).map(b => b[3])]) assert(source.includes(value))
}
assert.equal(render(trace).text, context)
for (const refs of [undefined, null, '*', {}, [12], ['*', 'recent-chapters:1'], ['unknown'],
  ['recent-chapters:2', 'recent-chapters:2'], ['hard-canon:1']]) {
  const result = withChoice(refs)
  assert.equal(result.contextSelection.mode, 'fallback')
  assert.equal(render(result).text, context)
}
for (const refs of [['*'], directory.entries.map(e => e.ref)]) assert.equal(render(withChoice(refs)).text, context)
for (const patch of [{ contextSource: 'prompt_snapshot' }, { targetChapterOrder: 1 },
  { proseMode: 'agent_handoff' }, { writingRequest: { input: {} } }]) {
  const other = { ...job, ...patch }
  assert.equal(chapterDirectory(other, context, trace), undefined)
  assert.equal(render(choice, other).text, context)
}
for (const edit of [context + '## 未知\n额外段落', context.replace('## 风格', '## 回顾')]) {
  assert.equal(chapterDirectory(job, edit, trace), undefined)
  assert.equal(render(choice, job, edit).text, edit)
}
const changed = context.replace('五章末段', '已改动的事实')
assert.equal(render(choice, job, changed).text, changed)
assert.equal(render(choice, job, context, { ...plan, chapterGoal: '另一版' }).text, context)
assert.equal(render(choice, job, context, plan, { goal: '新任务' }).text, context)
const forced = structuredClone(choice)
forced.promptBlockOrder[4].forced = true
assert.equal(render(forced).text, context)
assert(chapterDirectory(job, context, forced).text.includes('五章末段'))
const malformed = structuredClone(choice)
malformed.contextSelection.entries[0].fingerprint = null
assert.equal(render(malformed).text, context)
choice.contextSelection.draft = projected.receipt
assert.deepEqual(render(normalizeGenerationRunTrace(JSON.parse(JSON.stringify(choice)))), projected)
assert(!JSON.stringify(choice.contextSelection).includes('五章末段'))
console.log('Context directory: planner, writer, trace roundtrip, preserved facts and full-context fallbacks passed.')
