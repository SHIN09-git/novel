import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { repoRoot } from './utils/repo-root.mjs'

const bundled = await build({ stdin: { resolveDir: repoRoot, loader: 'ts', contents: `
  export { AIClient } from './src/services/ai/AIClient'
  export { RevisionAI, revisionMessages } from './src/services/ai/RevisionAI'
  export { TokenEstimator } from './src/services/TokenEstimator'
  export { expandSparseRevision, nearbyStyleContext } from './src/services/ai/revisionTransport'
` }, bundle: true, platform: 'node', format: 'esm', write: false })
const { RevisionAI, AIClient, revisionMessages, TokenEstimator, expandSparseRevision, nearbyStyleContext } =
  await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)

const target = '她把那张纸卷了起来。'
const chapter = ['最远的舱门仍锁着。', ...Array.from({ length: 85 }, (_, i) =>
  `编号${i + 1}的木盒沿长桌排开。姚青用指甲轻轻一拨，盒盖便滑出去一点，露出里面那层深色的布。`),
  target, '右边的漆已剥落，她没有再去掀那只盒子。', '', '“印还在么？”桌对面的人问。', `她回头看了一眼。${target}纸沿扫过她指节。`,
  '', '门后没有人应声。', '本章末尾的钟响了。'].join('\r\n')
const project = '作者指定：第三人称限知，姚青的右手不可用。'
const local = { type: 'polish_style', revisionScope: 'local', instruction: '只润色选区措辞。', fullChapterText: chapter, targetRange: target }
const offset = chapter.lastIndexOf(target)
const eligible = { ...local, nearbyStyleOffset: offset }
const compact = revisionMessages(eligible, project)
const whole = revisionMessages(local, project)
const window = nearbyStyleContext(eligible)
assert.match(window, /印还在么/)
assert.match(window, /纸沿扫过她指节。/)
assert.match(window, /门后没有人应声。/)
assert(!window.includes('最远的舱门'))
assert(compact[1].content.includes(project))
assert.equal(compact[1].content.split(target).length - 1, 1)
assert(whole[1].content.includes('最远的舱门'))
for (const changed of [{ nearbyStyleOffset: -1 }, { nearbyStyleOffset: offset - 1 }, { type: 'custom' }, { revisionScope: 'full' }]) {
  assert.equal(nearbyStyleContext({ ...eligible, ...changed }), null)
}
assert.equal(nearbyStyleContext({ ...eligible, fullChapterText: target, nearbyStyleOffset: 0 }), null)
const fields = { changedSummary: '按指令微调措辞。', risks: '无', preservedFacts: '事实未改。' }
const response = JSON.stringify({ ...fields, revisedText: '她卷起那张纸。' })
const estimate = msgs => [...msgs.map(m => m.content), response].reduce((n, text) => n + TokenEstimator.estimate(text), 0)
const [original, smaller] = [estimate(whole), estimate(compact)]
assert(smaller * 5 <= original, 'a short wording selection in a long chapter should save at least 80% including the same returned text')

let reply
const remote = new RevisionAI(new AIClient({ hasApiKey: true }, {
  async chatCompletion() { return { ok: true, content: JSON.stringify(reply), finishReason: 'stop' } }
}))
const full = { ...local, revisionScope: 'full', type: 'fix_character_knowledge' }
const cleanRange = async (fullChapterText, targetRange, revisedText) => {
  reply = { ...fields, revisedText }
  return remote.generateRevision({ ...local, type: 'reduce_ai_tone', fullChapterText, targetRange }, project)
}
assert.equal((await cleanRange('他刻下 - 记号。', '- 记号', '一道痕迹')).data?.revisedText, '一道痕迹')
assert.equal((await cleanRange('#旧灯', '旧', ' 新')).ok, false)
const prose = '灯灭了。\r\n\t\r\n船还没来。'
for (const request of [
  { ...full, fullChapterText: prose },
  { ...full, fullChapterText: prose + '\r\n' + chapter },
  { ...local, targetRange: prose, fullChapterText: '清晨。\n' + prose + '\n尾声。' }
]) {
  const original = request.revisionScope === 'local' ? request.targetRange : request.fullChapterText
  const clean = { ...request, type: 'reduce_ai_tone' }
  for (const revisedText of [original.replace('\r\n\t\r\n', ''), original.replace('\t', '新增一段。'), original + '\n旁注。']) {
    reply = { ...fields, revisedText }
    const refused = await remote.generateRevision(clean, project)
    assert(!refused.ok && refused.data === null, 'Tone cleanup must not silently change paragraph structure.')
  }
  const edited = original.replace('没来', '未到')
  reply = { ...fields, revisedText: edited.replace(/\r\n/g, '\n') }
  assert.equal((await remote.generateRevision(clean, project)).data?.revisedText, edited)
}
reply = { ...fields, revisedText: '灯灭了。船还没来。' }
assert.equal((await remote.generateRevision({ ...full, fullChapterText: prose, type: 'compress_pacing' }, project)).data?.revisedText, reply.revisedText)
assert(revisionMessages(full, project)[1].content.includes(chapter))
reply = { ...fields, edits: [{ before: '本章末尾的钟响了。', after: '钟响了。' }, { before: '最远的舱门', after: '远处的舱门' }] }
const revised = await remote.generateRevision(full, project)
assert(revised.ok)
assert.equal(revised.data.revisedText, chapter.replace('最远的舱门', '远处的舱门').replace('本章末尾的钟响了。', '钟响了。'))
reply = { ...fields, edits: [] }
assert.equal((await remote.generateRevision(full, project)).data.revisedText, chapter)
for (const invalid of [
  [{ before: target, after: '重复，不可定位' }], [{ before: '原稿没有它', after: '' }],
  [{ before: '钟响了', after: '第一处' }, { before: '末尾的钟', after: '第二处' }],
  [{ before: '舱门', after: '舱\n门' }], [{ before: '', after: '凭空插入' }]
]) {
  reply = { ...fields, edits: invalid }
  const rejected = await remote.generateRevision(full, project)
  assert(!rejected.ok && rejected.data === null)
}
reply = { ...fields, edits: [], revisedText: '不明确的回包' }
assert(!(await remote.generateRevision(full, project)).ok)
reply = { ...fields, revisedText: chapter + '次日。' }
assert.equal((await remote.generateRevision(full, project)).data.revisedText, reply.revisedText)
assert.throws(() => expandSparseRevision({ edits: [{ before: '咚咚', after: '一声' }] }, '咚咚咚'))
assert.throws(() => expandSparseRevision({ edits: [{ before: target, after: '' }] }, `来路。\r\n${target}\r\n归途。`, true))
for (const [before, after] of [['## 旧桥', '# 旧桥'], ['1. 开门', '2. 开门'], ['> 旧信', '旧信'], ['旧信', '- 旧信']]) {
  const source = '序\r\n' + before
  for (const output of [{ revisedText: '序\n' + after }, { edits: [{ before, after }] }]) {
    assert.throws(() => expandSparseRevision(output, source, true), /标题|列表|引用/)
    assert(expandSparseRevision(output, source).revisedText.endsWith(after))
  }
}
console.log(`PASS revision: exact sparse edits, atomic refusal, full-response compatibility and opt-in neighbourhood. Same-output local estimate: ${original} -> ${smaller} tokens.`)
