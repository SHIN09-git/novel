#!/usr/bin/env node
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changes, edits, expected, far, first, instruction, keep, left, repeated, reviewerModel, selections,
  source, tail, withRevisionLab } from './fixtures/agent-selected-revision.mjs'

const official = d => [d.chapters, d.chapterVersions, d.chapterCommitBundles, d.revisionCommitBundles]
const stored = (d, v) => d.revisionVersions.find(row => row.id === v.version.id)
const ids = h => h.requests.map(r => r.model)
const domainError = error => error.name === 'Error' && !/Unknown agent tool|Unsupported revision fields/.test(error.message)
const failedGate = report => ({ ...report, pass: false, overallScore: 25, requiredFixes: ['本次校对未通过。'] })

async function refusesWithoutWrite(h, label, action, reason = domainError) {
  const before = await h.snapshot()
  await assert.rejects(action, reason, label)
  assert.deepEqual(await h.snapshot(), before, label + ': must preserve the SQLite snapshot and revision')
}

function checkRevisionWire(request, model) {
  assert.equal(request.model, model)
  assert.match(request.messages.find(m => m.role === 'system')?.content ?? '', /局部修订编辑/)
  const prompt = request.messages.map(m => m.content).join('\n')
  for (const text of [instruction, ...selections.map(s => s.instruction), left, keep, tail, repeated])
    assert(prompt.includes(text), 'Revision request missing: ' + text)
  assert.deepEqual([...new Set(prompt.match(/\bs\d+\.\d+\b/g))].sort(), ['s1.1', 's1.2', 's2.1'], 'Locks get no editable ID')
  for (const text of far) assert(!JSON.stringify(request).includes(text), 'Unrelated prose on revision wire: ' + text)
}

async function pending(h) {
  const before = (await h.snapshot()).data
  const r = await h.request()
  assert.deepEqual(ids(h), [], 'Preparing a request must not call any model')
  const v = await h.generate(r)
  assert.deepEqual(ids(h), [h.revise], 'One revision request, not one request per selection')
  checkRevisionWire(h.requests[0], h.revise)
  const saved = await h.snapshot()
  assert.equal(v.version.status, 'pending')
  assert.equal(saved.data.revisionVersions.length, 1)
  assert.equal(stored(saved.data, v).status, 'pending')
  assert.equal(stored(saved.data, v).body, expected, 'Locks, skipped slots, offsets, CRLF and every exterior character')
  assert.deepEqual(official(saved.data), official(before))
  assert.deepEqual(saved.data.generatedChapterDrafts, before.generatedChapterDrafts)
  assert.equal((await h.generate(r)).replayed, true)
  assert.deepEqual(await h.snapshot(), saved)
  assert.deepEqual(ids(h), [h.revise], 'Replaying generation must not dispatch another request')
  return v
}

async function inspectDiff(h, v) {
  const before = await h.snapshot()
  const diff = await h.diff(v)
  assert(Array.isArray(diff.changes), 'getRevisionSelectionDiff must return changes[]')
  assert.deepEqual(diff.changes.map(({ start, before, after, keep }) => ({ start, before, after, keep })), changes)
  for (const text of far) assert(!JSON.stringify(diff).includes(text), 'Diff should not expose unrelated prose')
  assert.equal(typeof diff.selectionDiffHash, 'string')
  assert(diff.selectionDiffHash.length > 0)
  const unpinned = await h.call('getRevisionSelectionDiff', { versionId: v.version.id })
  assert.deepEqual(unpinned, diff)
  assert.deepEqual(await h.snapshot(), before, 'Reading a diff is not a decision')
  return diff.selectionDiffHash
}

await withRevisionLab(async fixture => {
  const check = (title, body, options = {}) => test(title, () => fixture(options, body))

  await check('read the selected changes, reject unreviewed/failed gates, then commit exactly once', async h => {
    const before = (await h.snapshot()).data
    const v = await pending(h)
    const expectedSelectionDiffHash = await inspectDiff(h, v)
    await refusesWithoutWrite(h, 'unreviewed selection', () => h.preview(v, { expectedSelectionDiffHash }), /审稿|report|review/i)

    const passing = h.model.review
    h.model.review = failedGate(passing)
    const blocked = await h.review(v, '01-blocked')
    assert.equal(blocked.passed, false)
    await refusesWithoutWrite(h, 'failed report', () => h.preview(v, { expectedSelectionDiffHash,
      expectedQualityGateReportId: blocked.reportId }), /门禁|gate/i)

    h.model.review = passing
    const review = await h.review(v, '02-passed')
    assert.equal(review.passed, true, JSON.stringify(review))
    const evidence = await h.call('getRevisionReview', review.read.arguments)
    assert.equal(evidence.qualityGateReport.id, review.reportId)
    assert.equal(evidence.qualityGateReport.revisionReview.revisionVersionId, v.version.id)
    assert.equal(evidence.qualityGateReport.revisionReview.versionHash, v.versionHash)
    assert.equal(evidence.consistencyReviewReport.draftContentHash, evidence.qualityGateReport.draftContentHash)
    const approved = { expectedSelectionDiffHash, expectedQualityGateReportId: review.reportId }
    for (const [label, args] of [
      ['missing diff', { expectedQualityGateReportId: review.reportId }],
      ['wrong diff', { ...approved, expectedSelectionDiffHash: 'unseen-diff' }],
      ['missing report', { expectedSelectionDiffHash }],
      ['old report', { ...approved, expectedQualityGateReportId: blocked.reportId }]
    ]) await refusesWithoutWrite(h, label, () => h.preview(v, args))
    const p = await h.preview(v, approved)
    const ready = (await h.snapshot()).data
    assert.deepEqual(official(ready), official(before))
    assert.equal(stored(ready, v).status, 'pending')
    assert.equal(p.preview.status, 'pending')
    await refusesWithoutWrite(h, 'wrong preview', () => h.apply(p, { expectedPreviewHash: 'stale-preview' }))

    // Fail at the revision stamp, when the receipt and new chapter version are already visible inside this transaction.
    h.sql(db => db.exec(`CREATE TRIGGER fixture_abort BEFORE INSERT ON meta WHEN NEW.key = 'revision'
      AND EXISTS (SELECT 1 FROM entities WHERE collection = 'revisionCommitBundles')
      AND EXISTS (SELECT 1 FROM entities WHERE collection = 'chapterVersions' AND id != 'before')
      BEGIN SELECT RAISE(ABORT, 'selected fixture rollback'); END`))
    try { await assert.rejects(() => h.apply(p), /selected fixture rollback/) }
    finally { h.sql(db => db.exec('DROP TRIGGER fixture_abort')) }
    const rolledBack = (await h.snapshot()).data
    assert.deepEqual(official(rolledBack), official(ready))
    for (const k of ['revisionVersions', 'revisionSessions', 'agentRuns', 'agentActionPreviews'])
      assert.deepEqual(rolledBack[k], ready[k], 'Rollback: ' + k)

    const committed = await h.apply(p)
    assert.equal(committed.formalCommit, true)
    assert.equal(committed.commitSave.storagePath, h.storagePath)
    const saved = await h.snapshot(), d = saved.data
    assert.equal(d.revisionCommitBundles.length, 1)
    const [receipt] = d.revisionCommitBundles
    assert.equal(receipt.revisionCommitId, committed.revisionCommitId)
    assert.equal(receipt.revisionVersionId, v.version.id)
    assert.equal(receipt.qualityGateReportId, review.reportId)
    assert.equal(receipt.consistencyReviewReportId, evidence.consistencyReviewReport.id)
    assert.equal(receipt.actor.authorizationGrantId, h.grant.id)
    assert.equal(receipt.actor.actionPreviewId, p.preview.id)
    assert.equal(receipt.beforeText, source)
    assert.equal(receipt.afterText, expected)
    assert.equal(d.chapters.find(c => c.id === 'chapter').body, expected)
    assert.deepEqual(d.chapters.find(c => c.id === 'other'), before.chapters.find(c => c.id === 'other'))
    assert.equal(stored(d, v).status, 'accepted')
    assert.equal(d.agentActionPreviews.find(row => row.id === p.preview.id).status, 'applied')
    assert.equal(d.chapterVersions.length, 2)
    assert.deepEqual(d.chapterVersions.find(row => row.id === 'before'), before.chapterVersions[0])
    const head = d.chapterVersions.find(row => row.id === receipt.newChapterVersionId)
    assert.equal(head.baseChapterVersionId, 'before')
    assert.equal(head.linkedRevisionCommitId, receipt.revisionCommitId)
    assert.equal(head.source, 'agent_revision')
    assert.equal(head.body, expected)
    const replay = await h.apply(p)
    assert.equal(replay.replayed, true)
    assert.equal(replay.revisionCommitId, committed.revisionCommitId)
    assert.deepEqual(await h.snapshot(), saved, 'Replay must not change any row or storage revision')
    await h.edit(data => { data.chapters.find(c => c.id === 'chapter').body += '作者后来追加的末句。' })
    const later = await h.snapshot()
    assert.equal((await h.apply(p)).replayed, true)
    assert.deepEqual(await h.snapshot(), later, 'Replay must not restore old prose over a later edit')
    assert.equal(h.sql(db => db.pragma('integrity_check', { simple: true })), 'ok')
    assert.deepEqual(ids(h), [h.revise, reviewerModel, reviewerModel])
  })

  await check('invalid selections and stale request hashes write nothing and never reach the model', async h => {
    const r = await h.request() // Positive control: an unsupported selections field cannot pass these negatives.
    const offset = selections[1].start
    for (const [label, bad] of [
      ['empty selections', []], ['missing text', [{ text: '不在底稿中。' }]], ['ambiguous', [{ text: repeated }]],
      ['overlap', [{ text: first }, { text: keep }]], ['wrong offset', [{ text: first, start: offset + 1 }]],
      ['occurrence out of range', [{ text: repeated, occurrence: 3 }]],
      ['wrong lock', [{ text: repeated, occurrence: 2, keep: [keep] }]], ['nothing editable', [{ text: first, keep: [first] }]]
    ]) await refusesWithoutWrite(h, label, () => h.request({ operationId: 'invalid', selections: bad }))
    await refusesWithoutWrite(h, 'two competing scope arguments', () => h.request({ operationId: 'mixed', targetRange: left }))
    await refusesWithoutWrite(h, 'stale request hash', () => h.generate(r, { expectedRequestHash: 'wrong' }))
    await refusesWithoutWrite(h, 'stale source hash', () => h.generate(r, { expectedSourceHash: 'wrong' }))
    await refusesWithoutWrite(h, 'whole-text manual bypass', () => h.call('createManualRevisionVersion', { ...h.bound,
      operationId: 'manual', requestId: r.requestId, expectedRequestHash: r.requestHash, body: '整章替换。' }))
    await h.edit(d => { d.chapters.find(c => c.id === 'chapter').body = source.replace('\r\n', '\n') })
    await refusesWithoutWrite(h, 'original request after CRLF-only source edit', () => h.generate(r))
    assert.deepEqual(ids(h), [])
  })

  await check('bad model replies or HTTP errors cannot leave even a partial candidate', async h => {
    const r = await h.request()
    for (const [label, reply] of [
      ['full prose instead of edits', { revisedText: expected }],
      ['valid edit followed by nonexistent slot', { edits: [edits[0], { id: 's1.3', text: '锁句不占 ID。' }] }],
      ['duplicate id', { edits: [edits[0], edits[0]] }],
      ['duplicate locked prose', { edits: [{ id: 's1.2', text: keep + tail }] }],
      ['no changes', { edits: [] }],
      ['provider failure', new Response('{"error":{"message":"fixture unavailable"}}', { status: 503 })]
    ]) {
      h.model.revision = reply
      const count = h.requests.length
      await refusesWithoutWrite(h, label, () => h.generate(r))
      assert.equal(h.requests.length, count + 1, label + ': exactly one HTTP request')
      checkRevisionWire(h.requests[count], h.revise)
    }
    h.model.revision = { edits }
    const recovered = await h.generate(r)
    const d = (await h.snapshot()).data
    assert.equal(stored(d, recovered).body, expected)
    assert.equal(d.revisionVersions.length, 1, 'A failed operation must not poison a later retry')
  })

  await check('disabled revision model: no HTTP, no fallback candidate and no book changes', async h => {
    const r = await h.request()
    await refusesWithoutWrite(h, 'AI disabled', () => h.generate(r), /fallback|未配置|未启用/i)
    assert.deepEqual(ids(h), [])
    assert.equal((await h.snapshot()).data.revisionVersions.length, 0)
  }, { offline: true })

  await check('a real source edit invalidates the diff and even an already reviewed preview', async h => {
    const v = await pending(h)
    await refusesWithoutWrite(h, 'stale version hash', () => h.diff(v, { expectedVersionHash: 'obsolete' }))
    const { selectionDiffHash } = await h.diff(v)
    const review = await h.review(v, 'passed')
    assert.equal(review.passed, true)
    const approval = { expectedSelectionDiffHash: selectionDiffHash, expectedQualityGateReportId: review.reportId }
    const p = await h.preview(v, approval)
    await h.edit(d => { d.chapters.find(c => c.id === 'chapter').body = source.replace('\r\n', '\n') })
    await refusesWithoutWrite(h, 'source CRLF changed: diff', () => h.diff(v))
    await refusesWithoutWrite(h, 'source CRLF changed: preview', () => h.preview(v, { ...approval, operationId: 'new-preview' }))
    await refusesWithoutWrite(h, 'source CRLF changed: commit', () => h.apply(p))
    assert.deepEqual(ids(h), [h.revise, reviewerModel])
  })

  await check('self-confirmation cannot replace authorization revoked after a reviewed selection preview', async h => {
    const v = await pending(h)
    const { selectionDiffHash } = await h.diff(v)
    const review = await h.review(v, 'passed')
    assert.equal(review.passed, true)
    const p = await h.preview(v, { expectedSelectionDiffHash: selectionDiffHash, expectedQualityGateReportId: review.reportId })
    await h.revoke()
    await refusesWithoutWrite(h, 'revoked selection', () => h.apply(p, { confirm: true }),
      error => error.code === 'AGENT_AUTHORIZATION_REQUIRED')
    assert.deepEqual(ids(h), [h.revise, reviewerModel])
  })

  await check('another candidate\'s real diff hash and a subsequently failed review cannot authorize a commit', async h => {
    const v = await pending(h)
    const { selectionDiffHash } = await h.diff(v)
    h.model.revision = { edits: [edits[0]] }
    const other = await h.generate(await h.request(), { operationId: 'alternative' })
    const otherDiff = await h.diff(other)
    assert.notEqual(otherDiff.selectionDiffHash, selectionDiffHash)
    const review = await h.review(v, '01-passed')
    assert.equal(review.passed, true)
    const preview = diffHash => h.preview(v, { expectedSelectionDiffHash: diffHash, expectedQualityGateReportId: review.reportId })
    await refusesWithoutWrite(h, 'different valid diff', () => preview(otherDiff.selectionDiffHash), /差异|diff/i)
    const p = await preview(selectionDiffHash)
    h.model.review = failedGate(h.model.review)
    assert.equal((await h.review(v, '02-failed')).passed, false)
    await refusesWithoutWrite(h, 'previously approved preview after review failure', () => h.apply(p), /审稿|门禁|report|review|gate/i)
    assert.deepEqual(ids(h), [h.revise, h.revise, reviewerModel, reviewerModel])
  })

  await check('explicit rejection is bound to the seen diff and preserves official history', async h => {
    const before = (await h.snapshot()).data
    const v = await pending(h)
    const expectedSelectionDiffHash = await inspectDiff(h, v)
    const reject = extra => h.call('rejectRevisionVersion', { ...h.bound, ...h.versionArgs(v), operationId: 'decline',
      reason: '读过选区差异，决定保留原句。', ...extra })
    await refusesWithoutWrite(h, 'no diff for rejection', () => reject({}))
    await refusesWithoutWrite(h, 'wrong diff for rejection', () => reject({ expectedSelectionDiffHash: 'wrong' }))
    const decision = await reject({ expectedSelectionDiffHash })
    assert.equal(decision.formalCommit, false)
    const saved = await h.snapshot(), d = saved.data
    assert.equal(stored(d, v).status, 'rejected')
    assert.deepEqual(official(d), official(before))
    assert.equal((await reject({ expectedSelectionDiffHash })).replayed, true)
    assert.deepEqual(await h.snapshot(), saved)
    assert.deepEqual(ids(h), [h.revise])
  })

  await check('pending draft uses its frozen revision model and can change only the draft', async h => {
    const before = (await h.snapshot()).data
    const v = await pending(h)
    const { selectionDiffHash } = await h.diff(v)
    const apply = extra => h.call('applyRevisionToDraft', { ...h.bound, ...h.versionArgs(v), operationId: 'draft-only', ...extra })
    await refusesWithoutWrite(h, 'draft without seen diff', () => apply({}))
    await refusesWithoutWrite(h, 'draft diff cannot be used for direct formal submission',
      () => h.preview(v, { expectedSelectionDiffHash: selectionDiffHash }))
    const approved = { expectedSelectionDiffHash: selectionDiffHash }
    const result = await apply(approved)
    assert.equal(result.appliedToDraft, true)
    assert.equal(result.formalCommit, false)
    const saved = await h.snapshot()
    assert.equal(saved.data.generatedChapterDrafts.find(row => row.id === 'draft').body, expected)
    assert.deepEqual(official(saved.data), official(before))
    assert.equal((await apply(approved)).replayed, true)
    assert.deepEqual(await h.snapshot(), saved)
    assert.deepEqual(ids(h), [h.revise])
  }, { draft: true })

  await check('promoting a locally rewritten draft requires current passing reports even with an unreviewed-draft grant', async h => {
    const v = await pending(h)
    const { selectionDiffHash } = await h.diff(v)
    await h.call('applyRevisionToDraft', { ...h.bound, ...h.versionArgs(v), operationId: 'draft-rewrite', expectedSelectionDiffHash: selectionDiffHash })
    const preview = mode => h.call('previewChapterAcceptance', { agentRunId: 'run', jobId: 'job', draftId: 'draft', mode,
      operationId: 'promote', reason: '采纳当前稿，不允许跳过门禁。' })
    const draft = (await h.snapshot()).data.generatedChapterDrafts.find(row => row.id === 'draft')
    assert.equal(draft.selectedRevisionVersionId, v.version.id)
    await refusesWithoutWrite(h, 'direct unreviewed promotion', () => preview('unreviewed'), /局部修过/)
    await refusesWithoutWrite(h, 'without new evidence', () => preview('reviewed'), /局部修过/)
    const { currentSource } = await h.call('getRevisionSessions', { draftId: 'draft' })
    const binding = { projectId: 'book', chapterId: 'chapter', jobId: 'job', draftId: draft.id,
      draftContentHash: currentSource.sourceContentHash, createdAt: draft.updatedAt, updatedAt: draft.updatedAt }
    await h.edit(d => {
      d.chapterGenerationJobs[0].status = 'completed'
      d.qualityGateReports.push({ ...h.model.review, ...binding, id: 'current-gate' })
      d.editorialVerdicts.push({ ...binding, id: 'current-verdict', status: 'approved', draftRevision: draft.updatedAt, sourceRefs: { qualityGateReportId: 'current-gate' } })
      d.consistencyReviewReports.push({ ...binding, id: 'current-review', draftContentHash: h.bound.expectedSourceHash,
        severitySummary: 'low', issues: [], legacyIssuesText: '', suggestions: '' })
    })
    await refusesWithoutWrite(h, 'stale consistency', () => preview('reviewed'), /局部修过/)
    const work = await h.call('getChapterWorkItem', { agentRunId: 'run' })
    assert.equal(work.acceptance?.state, 'needs_passing_review')
    assert(!work.acceptance.preview)
    await h.edit(d => { d.consistencyReviewReports[0].draftContentHash = binding.draftContentHash; d.qualityGateReports[0].pass = false })
    await refusesWithoutWrite(h, 'failed gate', () => preview('reviewed'), /局部修过/)
    await h.edit(d => { d.qualityGateReports[0].pass = true })
    const p = await preview('reviewed')
    const receipt = await h.call('applyChapterAcceptance', { previewId: p.preview.id, expectedPreviewHash: p.previewHash })
    const data = (await h.snapshot()).data
    assert.equal(receipt.formalCommit, true)
    assert.equal(data.chapters.find(c => c.id === 'chapter').body, expected)
    assert.equal(data.chapterCommitBundles[0].qualityGateReportId, 'current-gate')
    assert(data.chapterVersions.some(item => item.body === expected))
  }, { draft: true })
})
