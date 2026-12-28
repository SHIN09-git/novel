import assert from 'node:assert/strict'
import { loadDomainModules } from './utils/load-domain-modules.mjs'

const { buildSelectedRevisionPlan: plan, applySelectedEdits: apply, inspectSelectedRevision: inspect, revisionMessages } =
  await loadDomainModules('services/revision/selectedRevision', 'services/ai/RevisionAI')
const first = '她抬眼。先别点灯。风从门下进来。', last = '她抬眼。', lock = '先别点灯。'
const untouched = '中间的纸页完整保留。'
const src = ['  开头🕯', first, untouched, last, '末尾。\t'].join('\r\n')
const p = plan(src, [{ text: last, occurrence: 2 }, { text: first, keep: [lock], instruction: '写出风声。' }])
const out = apply(p, src, { edits: [{ id: 's2.1', text: '' }, { id: 's1.2', text: '门缝响了一声。' }] })
const expected = src.replace('风从门下进来。', '门缝响了一声。').replace(last + '\r\n末尾', '\r\n末尾')
assert.equal(out.revisedText, expected)
assert.deepEqual(inspect(p, src, expected, out.selectionEditLengths), [
  { start: src.indexOf(first), before: first, after: '她抬眼。先别点灯。门缝响了一声。', keep: [lock] },
  { start: src.lastIndexOf(last), before: last, after: '', keep: [] }
])
const request = { type: 'custom', instruction: '减字，留住原来的口气。', fullChapterText: src, revisionScope: 'local', selectionPlan: p }
const messages = revisionMessages(request, '不可违背：屋内没有电。')
assert.match(messages[0].content, /局部修订编辑/)
assert.match(messages[1].content, /写出风声。/)
assert.match(messages[1].content, /屋内没有电/)
assert(!messages[1].content.includes(untouched))
assert(revisionMessages({ ...request, selectionReferenceScope: 'full_chapter' }, '')[1].content.includes(src))
assert(revisionMessages({ ...request, selectionReferenceScope: 'nearby_paragraphs' }, '')[1].content.includes(untouched))

for (const ranges of [[], [{ text: last }], [{ text: last, occurrence: 3 }], [{ text: last, start: 0 }],
  [{ text: last, start: src.indexOf(last), occurrence: 1 }], [{ text: first, keep: [first] }],
  [{ text: first, keep: [untouched] }], [{ text: first, keep: [lock, '点灯。'] }],
  [{ text: first }, { text: lock }], [{ text: first, keep: [lock, lock] }]]) assert.throws(() => plan(src, ranges))
assert.throws(() => plan('前\r\n后', [{ text: '前\r' }]))
assert.throws(() => plan('🕯火', [{ text: '\udd6f火' }]))
assert.throws(() => plan('叮。叮。她走了。', [{ text: '叮。叮。她走了。', keep: ['叮。'] }]))
assert.equal(plan(src, [{ text: last, start: src.lastIndexOf(last) }]).ranges[0].start, src.lastIndexOf(last))

for (const payload of [{ revisedText: '另写整章' }, { edits: [], revisedText: src }, { edits: [] },
  { edits: [{ id: 's9.3', text: '越界' }] }, { edits: [{ id: 's1.1', text: src }] },
  { edits: [{ id: 's1.1', text: '重。' }, { id: 's1.1', text: '复。' }] },
  { edits: [{ id: 's1.2', text: lock }] }, { edits: [{ id: 's1.1', text: '乱。', start: 0 }] }]) {
  assert.throws(() => apply(p, src, payload))
}
assert.throws(() => inspect(p, src.replaceAll('\r\n', '\n'), expected, out.selectionEditLengths))
for (const bad of [expected + '尾注', expected.replace(lock, '已经点灯。'), expected.replace(untouched, '私自修改。')]) {
  assert.throws(() => inspect(p, src, bad, out.selectionEditLengths))
}
for (const bad of [undefined, [], [-1], [2.5], [...out.selectionEditLengths, 0]]) assert.throws(() => inspect(p, src, expected, bad))
assert.throws(() => apply(p, src, { edits: [{ id: 's1.1', text: '她\n走。' }] }, true))
const quoted = '> 她没回答。\r\n> 灯还亮着。'
const block = plan(quoted, [{ text: quoted }])
const replace = text => apply(block, quoted, { edits: [{ id: 's1.1', text }] }, true)
assert.throws(() => replace(quoted.replace('> 灯', '灯')), /引用/)
assert.throws(() => replace(quoted.replace('\r\n', '\n')), /换行/)
assert.equal(replace(quoted.replace('没', '没有')).revisedText, quoted.replace('没', '没有'))
const cleanRange = (body, text, replacement) =>
  apply(plan(body, [{ text }]), body, { edits: [{ id: 's1.1', text: replacement }] }, true).revisedText
assert.equal(cleanRange('刻着 - 线条。', '- 线条', '一道划痕'), '刻着 一道划痕。')
assert.throws(() => cleanRange('#旧灯', '旧', ' 新'), /标题/)
const offsetBreaks = '甲\n乙丙丁'
assert.throws(() => apply(plan(offsetBreaks, [{ text: '甲\n乙' }, { text: '丙丁' }]), offsetBreaks,
  { edits: [{ id: 's1.1', text: '甲乙' }, { id: 's2.1', text: '丙\n丁' }] }, true), /换行/)
assert.doesNotThrow(() => apply(p, src, { edits: [{ id: 's1.1', text: '她抬头。' }] }, true))
console.log('PASS selected revision: ordered excerpts, literal locks, read-only references, unchanged CRLF/Unicode, stale and malformed patches refused.')
