import assert from 'node:assert/strict'
import { loadDomainModules } from './utils/load-domain-modules.mjs'

const { composeChapterWritingRequest: compose, parseWritingInput: parse, chapterDraftMessages } =
  await loadDomainModules('services/ai/chapterWritingRequest', 'services/ai/GenerationPipelineAI')
const fields = [
  ['bridge', 'continuity_bridge', '上一章结尾', '门闩没有落下。'],
  ['canon', 'hard_canon', '硬设定', '抄件不能代替原件。'],
  ['cast', 'character_state', '角色状态', '林澄右手不能使力。'],
  ['seeds', 'foreshadowing_rules', '伏笔规则', '信封只准暗示。'],
  ['recap', 'remote_summary', '远期回顾', '旧抄本在窗下。'],
  ['essential', 'timeline', '手选锚点', '亥时渡口落闸。'],
  ['novelty', 'forbidden_and_novelty', '禁止事项', '不得新造一名渡吏。']
]
const order = fields.map(([id, kind, title]) => ({ id, kind, title, included: true, forced: id === 'essential' }))
const task = { goal: '核对印章。', targetWordCount: '2200', forbiddenPayoffs: '不能拆信。' }
const plan = { chapterTitle: '渡口', chapterGoal: '等到末班船。', forbiddenNovelty: { notes: '不发明临时通行证。' } }
const context = fields.map(([, , title, text]) => '## ' + title + '\n' + text).join('\n\n')
const opts = { chapterTask: task, targetChapterOrder: 6, mode: 'standard', estimatedWordCount: '2200', readerEmotionTarget: '' }
const s = { context, order, task, plan, contextSource: 'pipeline', base: chapterDraftMessages(plan, context, opts) }
const from = (mode, parts) => parse({ mode, parts })
const once = (text, sub) => assert.equal(text.split(sub).length - 1, 1, sub)
assert.deepEqual(compose(s, null).messages, s.base, 'The default model input is byte-for-byte unchanged.')
const extended = compose(s, from('extend', [{ ref: 'context' }, { ref: 'block:cast' }, { text: '慢一点写。' }]))
assert(extended.messages[1].content.startsWith(s.base[1].content))
once(extended.messages[1].content, fields[2][3])
const recipe = parse({ mode: 'compose', voice: '只写可见的动作。', parts: [{ text: '先听。' }, { ref: 'block:bridge' }, { text: '再写抵达。' }] })
const result = compose(s, recipe)
const user = result.messages[1].content
assert(user.indexOf('先听。') < user.indexOf(fields[0][3]) && user.indexOf(fields[0][3]) < user.indexOf('再写抵达。'))
assert(result.messages[0].content.includes('JSON') && !result.messages[0].content.includes(recipe.voice))
for (const [id, , , text] of fields) {
  const ref = result.references.find(r => r.ref === 'block:' + id)
  assert(ref.title && ref.tokenEstimate > 0)
  assert.equal(ref.included, id !== 'recap')
  if (id !== 'recap') once(user, text)
  else assert(!user.includes(text))
}
assert(user.includes(task.goal) && user.includes(plan.forbiddenNovelty.notes) && !user.includes(plan.chapterGoal))
assert(result.inputTokenEstimate < result.defaultTokenEstimate)
assert.equal(result.materials, undefined)
const peek = compose(s, recipe, undefined, ['block:recap', 'block:recap'])
assert.equal(peek.requestHash, result.requestHash)
assert.deepEqual(peek.materials.map(m => m.ref), ['block:recap'])
assert(peek.materials[0].content.includes(fields[4][3]) && !peek.materials[0].content.includes(fields[2][3]))
const withContext = compose(s, from('compose', [{ ref: 'block:cast' }, { ref: 'context' }, { ref: 'plan' }]))
once(withContext.messages[1].content, fields[2][3])
once(withContext.messages[1].content, plan.forbiddenNovelty.notes)
for (const opaque of [{ ...s, contextSource: 'prompt_snapshot' }, { ...s, order: [] }, { ...s, order: [...order].reverse() }]) {
  const fixed = compose(opaque, from('compose', [{ text: '从对白开始。' }]))
  assert(fixed.messages[1].content.includes(context))
  assert(!fixed.references.some(r => r.ref.startsWith('block:')))
}
const opening = { ...s, base: chapterDraftMessages(plan, context, { ...opts, targetChapterOrder: 1, authoritativeChapterTask: true }) }
const first = compose(opening, from('compose', [{ text: '从头开始。' }]))
assert.deepEqual(first.references.map(r => r.ref), ['task'])
assert(!first.messages[1].content.includes(fields[2][3]) && !first.messages[1].content.includes(plan.forbiddenNovelty.notes))
assert.throws(() => compose({ ...s, context: '' }, recipe), /参考|交接单/)
assert.throws(() => compose({ ...s, task: undefined }, recipe), /extend/)
assert.throws(() => compose(s, from('compose', [{ ref: 'other-project' }])), /本章没有/)
assert.throws(() => compose(s, null, undefined, ['other-project']), /本章没有/)
for (const invalid of [{}, { mode: 'compose', parts: [] }, { ...recipe, endpoint: 'arbitrary' },
  { ...recipe, parts: [{ ref: 'plan', text: '重复' }] }, { ...recipe, parts: [{ text: '  ' }] }]) {
  assert.throws(() => parse(invalid), /无效/)
}
const repair = compose(s, recipe, { reason: '末句不完整', previous: { title: '渡口', body: '上次的正文。' } })
assert.notEqual(repair.requestHash, result.requestHash)
assert(repair.messages[1].content.includes('末句不完整') && repair.messages[1].content.includes('上次的正文。'))
console.log('通过：默认请求、输入顺序、硬约束、引用去重、按需读、快照、首章隔离、错误输入和修复请求。')
