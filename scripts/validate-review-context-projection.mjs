import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { repoRoot } from './utils/repo-root.mjs'

const result = await build({ stdin: { resolveDir: repoRoot, contents: `
  export * from './src/services/promptFormatters/reviewContext'
  export { priorityRuleText, chapterNoveltyPolicyLines } from './src/services/promptFormatters/promptUtils'
  export { reviewEvidenceContext } from './src/services/qualityGate/reviewEvidenceContext'
  export { formatCharacterStateLedgerSlice } from './src/services/promptFormatters/characterFormatters'
` }, bundle: true, write: false, platform: 'node', format: 'esm' })
const { contextForReview, proseOutputFormat, priorityRuleText, chapterNoveltyPolicyLines, reviewEvidenceContext, formatCharacterStateLedgerSlice } =
  await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)

const section = (title, body) => '## ' + title + '\n' + body
for (const chapter of [1, 24]) {
  const opening = chapter === 1
  const authorNote = '作者约定：凌晨之前不能拆掉左腕的夹板。'
  const hard = '封存物需要两人签字。'
  const header = '# 第 ' + chapter + ' 章写作 Prompt'
  const authority = section('0. 上下文冲突优先级规则', priorityRuleText(opening))
  const output = section('14. 输出格式要求', proseOutputFormat(chapter))
  const prose = [header, authority, section('4. 不可违背设定 HardCanonPack', hard),
    section('13. 写作限制与 NoveltyPolicy', [authorNote, ...chapterNoveltyPolicyLines(opening)].join('\n')), output].join('\n\n')
  const compact = contextForReview(prose, 'auto', chapter)
  assert(compact.length < prose.length)
  assert(compact.includes(authorNote) && compact.includes(hard))
  assert(!compact.includes('请直接输出第'))
  assert.equal(contextForReview(prose, 'prompt_snapshot', chapter), prose)
  assert.equal(contextForReview(prose, undefined, chapter), prose)
  assert.equal(contextForReview(prose, 'auto', chapter + 1), prose)
  assert(contextForReview(prose + '\n另按作者要求保留标题。', 'auto', chapter).includes(output + '\n另按作者要求保留标题。'))
  assert(contextForReview(prose + '\n\n' + output, 'auto', chapter).endsWith(output + '\n\n' + output))
  assert.equal(contextForReview(compact, 'auto', chapter), compact)
}
const ledger = formatCharacterStateLedgerSlice([{ id: 'a', name: '沈棠' }, { id: 'b', name: '许澄' }],
  ['a', 'b'].map((characterId, i) => ({ characterId, category: 'resource', trackingLevel: 'hard', label: '余额', value: i ? 17 : 38, unit: '文', sourceChapterOrder: 9 })))
assert.match(ledger, /沈棠[\s\S]*38 文[\s\S]*许澄[\s\S]*17 文/)
assert.equal(ledger.match(/不得让角色使用未持有物品/g)?.length, 2, 'the original writing ledger is unchanged')
const reviewedLedger = reviewEvidenceContext('【角色状态账本切片】\n' + ledger, '正文')
assert.equal(reviewedLedger.match(/不得让角色使用未持有物品/g)?.length, 1)
assert.equal(reviewedLedger.match(/来源：第 9 章/g)?.length, 2)
assert.match(reviewedLedger, /沈棠[\s\S]*38 文[\s\S]*许澄[\s\S]*17 文/)
console.log('PASS review-only projection: custom text, snapshot, opening, authority, and both characters’ state evidence.')
