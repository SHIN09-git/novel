#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { changes, edits, expected, far, instruction, keep, left, repeated, reviewerModel, revisionFixtureData,
  revisionModel, selections, source, tail } from './fixtures/agent-selected-revision.mjs'
import { replies } from './fixtures/chapter-api-tokens.mjs'
import { sha256 } from './utils/long-novel-ui-driver.mjs'
import { mockAgentEndpoint, openPackagedAgentJourney } from './utils/packaged-agent-journey.mjs'
import { repoRoot } from './utils/repo-root.mjs'

const { values } = parseArgs({ options: { unpacked: { type: 'string' }, 'asar-sha256': { type: 'string' } } })
assert(values.unpacked && /^[0-9a-f]{64}$/i.test(values['asar-sha256'] ?? ''),
  'Usage: node scripts/qa-packaged-selected-revision.mjs --unpacked <win-unpacked> --asar-sha256 <expected SHA256>')
const unpacked = resolve(values.unpacked)
const pinnedHash = values['asar-sha256'].toLowerCase()
const archive = join(unpacked, 'resources', 'app.asar'), executable = join(unpacked, 'Novel Director.exe')
const serverEntry = join('out', 'agent', 'server.mjs')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const same = (actual, wanted, label) => assert(isDeepStrictEqual(actual, wanted), label)
const report = { suite: 'packaged-selected-revision', status: 'failed', transport: 'mcp-stdio', checks: {} }
let stage = 'packageIdentity'
const passed = name => { report.checks[name] = true }

async function packageIdentity() {
  assert.equal(process.platform, 'win32')
  assert.equal(basename(unpacked), 'win-unpacked')
  for (const path of [unpacked, executable, archive]) assert.equal(await realpath(path), path)
  assert.equal(await sha256(archive), pinnedHash, 'Refused: different app.asar')
  const asar = createRequire(import.meta.url)('@electron/asar')
  const version = JSON.parse(asar.extractFile(archive, 'package.json')).version
  assert.equal(version, JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')).version)
  assert(!asar.statFile(archive, serverEntry, false).unpacked, 'MCP entry is not inside app.asar')
  const server = asar.extractFile(archive, serverEntry)
  assert(server.length > 0)
  return { version, asarSha256: pinnedHash, exeSha256: await sha256(executable), serverSha256: hash(server) }
}

// The packaged desktop creates the schema. Seed only its verified, freshly opened SQLite fixture.
function seedEmptyLibrary(path, baseUrl) {
  const db = new DatabaseSync(path)
  try {
    db.exec('BEGIN IMMEDIATE')
    const { settings, ...collections } = revisionFixtureData(baseUrl)
    const insert = db.prepare('INSERT INTO entities (collection,id,project_id,chapter_id,chapter_order,title,updated_at,json) VALUES (?,?,?,?,?,?,?,?)')
    for (const [key, rows] of Object.entries(collections)) {
      assert.equal(db.prepare('SELECT count(*) AS n FROM entities WHERE collection=?').get(key).n, 0)
      for (const row of rows) insert.run(key, row.id, row.projectId ?? null, row.chapterId ?? null, row.order ?? null,
        row.title ?? row.name ?? null, row.updatedAt ?? row.createdAt, JSON.stringify(row))
    }
    assert.equal(db.prepare("UPDATE app_settings SET json=? WHERE id='default'").run(JSON.stringify(settings)).changes, 1)
    assert.equal(db.prepare("UPDATE meta SET value=? WHERE key='revision'").run(randomUUID()).changes, 1)
    db.exec('COMMIT')
  } finally { db.close() }
}

function snapshot(db) {
  db.exec('BEGIN')
  try {
    const rows = db.prepare('SELECT * FROM entities ORDER BY collection,id').all()
    const meta = db.prepare('SELECT * FROM meta ORDER BY key').all()
    const settings = db.prepare('SELECT * FROM app_settings ORDER BY id').all()
    const collections = Object.create(null)
    for (const row of rows) (collections[row.collection] ??= []).push(JSON.parse(row.json))
    return { collections, digest: hash(JSON.stringify([rows, meta, settings])) }
  } finally { db.exec('ROLLBACK') }
}

function canonical(d) {
  return ['chapters', 'chapterVersions', 'chapterCommitBundles', 'revisionCommitBundles'].map(k => d[k] ?? [])
}

function checkSlots(request) {
  assert.match(request.messages.find(m => m.role === 'system')?.content ?? '', /局部修订编辑/)
  const prompt = request.messages.find(m => m.role === 'user')?.content
  assert(prompt?.includes(instruction))
  const line = prompt.split('\n').find(s => s.startsWith('[{') && s.includes('"parts"'))
  same(JSON.parse(line), [
    { instruction: selections[1].instruction, parts: [{ id: 's1.1', text: left + '\r\n\r\n' }, { locked: keep }, { id: 's1.2', text: tail }] },
    { instruction: selections[0].instruction, parts: [{ id: 's2.1', text: repeated }] }
  ], 'Real HTTP request did not carry the two exact selections, editable IDs and unnumbered lock')
  assert(far.every(marker => !JSON.stringify(request).includes(marker)), 'Unrelated prose on revision wire')
}

async function openModel() {
  const gate = replies.quality_gate
  const script = [
    [revisionModel, { edits }], [revisionModel, { edits: [edits[0]] }],
    [reviewerModel, gate], [reviewerModel, { ...gate, pass: false, overallScore: 25, requiredFixes: ['fixture gate failure'] }],
    [reviewerModel, gate]
  ]
  const received = []
  let unexpected = 0
  const endpoint = await mockAgentEndpoint((request, http) => {
    try {
      const [model, reply] = script[received.length] ?? []
      assert(model && request.model === model, 'Unexpected model request')
      assert.equal(http.socket.remoteAddress, '127.0.0.1')
      for (const name of ['authorization', 'proxy-authorization', 'x-api-key', 'cookie']) assert(!Object.hasOwn(http.headers, name))
      if (model === revisionModel) checkSlots(request)
      received.push(model)
      return Response.json({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })
    } catch (error) { unexpected++; throw error }
  })
  return { ...endpoint, received, verify() {
    assert.equal(unexpected, 0)
    same(received, script.map(([model]) => model), 'Unexpected loopback request count or order')
    return { revision: received.filter(id => id === revisionModel).length, review: received.filter(id => id === reviewerModel).length }
  } }
}

async function exercise(journey, db, storagePath, model, grantId) {
  const call = async (name, args) => {
    const result = await journey.call(name, { projectId: 'book', ...args })
    assert.equal(result.ok, true)
    assert.equal(result.storage.storagePath, storagePath, 'MCP switched libraries')
    return result.data
  }
  const snap = () => snapshot(db)
  const data = () => snap().collections
  async function denied(label, action, reason) {
    const before = snap().digest
    await assert.rejects(action, reason, label)
    assert.equal(snap().digest, before, label + ': persisted rows or revision changed')
    passed(label)
  }
  stage = 'createRequest'
  const { currentSource } = await call('getRevisionSessions', { chapterId: 'chapter' })
  const bound = { agentRunId: 'run', expectedSourceHash: currentSource.sourceContentHash,
    expectedChapterHash: currentSource.sourceChapterContentHash, reason: 'Inspect the synthetic selections.' }
  const request = await call('createRevisionRequest', { ...bound, chapterId: 'chapter', operationId: 'request', type: 'custom', instruction, selections })
  assert.equal(request.formalCommit, false)
  assert.equal(model.received.length, 0)
  const original = data(), originalCanon = canonical(original)
  assert(original.chapters.find(c => c.id === 'chapter').body === source && original.chapterVersions.length === 1 &&
    original.chapterVersions[0].id === 'before' && original.chapterVersions[0].body === source)
  assert.equal((original.revisionCommitBundles ?? []).length, 0)
  const generate = operationId => call('generateRevisionVersion', { ...bound, operationId, requestId: request.requestId,
    expectedRequestHash: request.requestHash })
  const diffOf = async (v, wanted) => {
    same(v.readDiff, { tool: 'agent.getRevisionSelectionDiff', arguments: { projectId: 'book', versionId: v.version.id,
      expectedVersionHash: v.versionHash } }, 'Missing candidate-bound diff handoff')
    const before = snap().digest
    const diff = await call('getRevisionSelectionDiff', v.readDiff.arguments)
    same(diff.changes, wanted, 'Diff offsets, before, after or locks differ')
    assert.equal(diff.versionHash, v.versionHash)
    assert.equal(diff.versionId, v.version.id)
    assert(typeof diff.selectionDiffHash === 'string' && diff.selectionDiffHash.length > 0)
    assert(far.every(marker => !JSON.stringify(diff).includes(marker)))
    assert.equal(snap().digest, before, 'Diff read wrote to SQLite')
    return diff.selectionDiffHash
  }
  stage = 'generateAndInspect'
  const v = await generate('primary')
  const candidate = d => d.revisionVersions.find(row => row.id === v.version.id)
  assert.equal(v.version.status, 'pending')
  assert.equal(candidate(data()).status, 'pending')
  assert(candidate(data()).body === expected, 'End-to-end candidate differs, including exterior whitespace/CRLF')
  same(canonical(data()), originalCanon, 'Generation changed official history')
  const afterGeneration = snap().digest
  assert.equal((await generate('primary')).replayed, true)
  assert.equal(snap().digest, afterGeneration)
  assert.deepEqual(model.received, [revisionModel])
  const seen = await diffOf(v, changes)
  passed('twoNonAdjacentSelectionsAndExactWireSlots')
  passed('lockExteriorAndCrlfPreserved')
  passed('candidateBoundReadOnlyDiff')
  passed('generationReplayNoRequestOrWrite')

  stage = 'rejectAlternative'
  const alt = await generate('alternative')
  const altDiff = await diffOf(alt, [{ ...changes[0], after: changes[0].before }, changes[1]])
  assert.notEqual(altDiff, seen)
  const reject = extra => call('rejectRevisionVersion', { ...bound, versionId: alt.version.id, expectedVersionHash: alt.versionHash,
    operationId: 'reject-alternative', ...extra })
  const diffReason = /expectedSelectionDiffHash|选区差异/
  await denied('rejectWithoutDiffRefused', () => reject({}), diffReason)
  assert.equal((await reject({ expectedSelectionDiffHash: altDiff })).formalCommit, false)
  const afterReject = snap()
  assert.equal(afterReject.collections.revisionVersions.find(row => row.id === alt.version.id).status, 'rejected')
  same(canonical(afterReject.collections), originalCanon, 'Rejection changed the chapter or its history')
  assert.equal((await reject({ expectedSelectionDiffHash: altDiff })).replayed, true)
  assert.equal(snap().digest, afterReject.digest)
  passed('rejectionAndReplayPreserveOriginal')

  stage = 'reviewAndGate'
  const target = { ...bound, versionId: v.version.id, expectedVersionHash: v.versionHash }
  const preview = (operationId, args) => call('previewRevisionCommit', { ...target, operationId, ...args })
  const apply = (p, expectedPreviewHash = p.previewHash) => call('applyApprovedRevisionCommit', {
    agentRunId: 'run', previewId: p.preview.id, expectedPreviewHash })
  const review = operationId => call('reviewRevisionVersion', { ...target, operationId })
  const reportReason = /审稿报告|reviewRevisionVersion/
  await denied('unreviewedCommitPreviewRefused', () => preview('unreviewed', { expectedSelectionDiffHash: seen }), reportReason)
  const firstPass = await review('first-pass')
  assert.equal(firstPass.passed, true)
  const firstReport = { expectedQualityGateReportId: firstPass.reportId }
  await denied('missingDiffRefused', () => preview('missing-diff', firstReport), diffReason)
  await denied('otherCandidatesDiffRefused', () => preview('wrong-diff', { ...firstReport, expectedSelectionDiffHash: altDiff }), diffReason)
  const firstPreview = await preview('first-preview', { ...firstReport, expectedSelectionDiffHash: seen })
  assert.equal(firstPreview.preview.status, 'pending')
  await journey.authority.revokeLibrary()
  await denied('revokedGrantCannotBeReplacedWithSelfConfirmation', () => call('applyApprovedRevisionCommit', {
    agentRunId: 'run', previewId: firstPreview.preview.id, expectedPreviewHash: firstPreview.previewHash, confirm: true
  }), error => error.code === 'AGENT_AUTHORIZATION_REQUIRED')
  const renewed = await journey.authority.grantLibrary()
  assert(renewed.id && renewed.id !== grantId)
  const failed = await review('gate-failed')
  assert.equal(failed.passed, false)
  await denied('failedGateCommitPreviewRefused', () => preview('failed-preview', { expectedQualityGateReportId: failed.reportId,
    expectedSelectionDiffHash: seen }), /未通过质量门禁/)
  await denied('oldApprovedPreviewCannotCommitAfterFailedGate', () => apply(firstPreview), reportReason)
  const finalPass = await review('final-pass')
  assert.equal(finalPass.passed, true)
  const evidence = await call('getRevisionReview', finalPass.read.arguments)
  assert.equal(evidence.qualityGateReport.id, finalPass.reportId)
  assert.equal(evidence.qualityGateReport.revisionReview.revisionVersionId, v.version.id)
  assert.equal(evidence.qualityGateReport.revisionReview.versionHash, v.versionHash)
  assert.equal(evidence.qualityGateReport.draftContentHash, evidence.consistencyReviewReport.draftContentHash)
  const p = await preview('final-preview', { expectedQualityGateReportId: finalPass.reportId, expectedSelectionDiffHash: seen })
  assert.equal(p.formalCommit, false)
  assert.equal(p.binding.selectionDiffHash, seen)
  assert.equal(p.binding.qualityGateReportId, finalPass.reportId)
  same(canonical(data()), originalCanon, 'Reviews or previews changed official history')
  await denied('wrongPreviewHashRefused', () => apply(p, 'unseen-preview'), /exact revision preview hash/i)
  passed('passingReviewAndExactDiffBoundToPreview')

  stage = 'transactionRollback'
  // Abort only after BOTH the receipt and new version are visible to the SQLite transaction.
  const writer = new DatabaseSync(storagePath)
  try {
    writer.exec("CREATE TRIGGER selected_qa_abort BEFORE INSERT ON meta WHEN NEW.key='revision' " +
      "AND EXISTS (SELECT 1 FROM entities WHERE collection='revisionCommitBundles') " +
      "AND EXISTS (SELECT 1 FROM entities WHERE collection='chapterVersions' AND id<>'before') " +
      "BEGIN SELECT RAISE(ABORT,'selected QA rollback'); END")
    const before = data()
    try { await assert.rejects(() => apply(p), /selected QA rollback/) }
    finally { writer.exec('DROP TRIGGER selected_qa_abort') }
    const after = data()
    same(canonical(after), originalCanon, 'Failed transaction changed official history')
    for (const key of ['agentActionPreviews', 'agentRuns', 'revisionSessions', 'revisionVersions'])
      same(after[key], before[key], 'Failed transaction changed ' + key)
  } finally { writer.close() }
  passed('injectedFailureRollsBackChapterReceiptAndVersion')

  stage = 'commitAndReplay'
  const committed = await apply(p)
  assert.equal(committed.formalCommit, true)
  assert.equal(committed.replayed, false)
  assert.equal(committed.commitSave.storagePath, storagePath)
  const saved = snap(), d = saved.collections
  assert.equal(d.revisionCommitBundles.length, 1)
  const [receipt] = d.revisionCommitBundles
  assert.equal(receipt.revisionCommitId, committed.revisionCommitId)
  assert.equal(receipt.revisionVersionId, v.version.id)
  assert.equal(receipt.qualityGateReportId, finalPass.reportId)
  assert.equal(receipt.consistencyReviewReportId, evidence.consistencyReviewReport.id)
  assert.equal(receipt.actor.authorizationGrantId, renewed.id)
  assert.equal(receipt.actor.actionPreviewId, p.preview.id)
  assert(receipt.beforeText === source && receipt.afterText === expected)
  assert(d.chapters.find(c => c.id === 'chapter').body === expected)
  same(d.chapters.find(c => c.id === 'other'), original.chapters.find(c => c.id === 'other'), 'Unrelated chapter changed')
  assert.equal(candidate(d).status, 'accepted')
  assert.equal(d.agentActionPreviews.find(row => row.id === p.preview.id).status, 'applied')
  assert.equal(d.chapterVersions.length, 2)
  same(d.chapterVersions.find(row => row.id === 'before'), original.chapterVersions[0], 'Original version changed')
  const head = d.chapterVersions.find(row => row.id === receipt.newChapterVersionId)
  assert.equal(head.baseChapterVersionId, 'before')
  assert.equal(head.linkedRevisionCommitId, receipt.revisionCommitId)
  assert(head.source === 'agent_revision' && head.body === expected)
  const replay = await apply(p)
  assert.equal(replay.replayed, true)
  assert.equal(replay.revisionCommitId, committed.revisionCommitId)
  assert.equal(snap().digest, saved.digest, 'Replay changed data or storage revision')
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  passed('authorizedCommitAndOriginalVersionChain')
  passed('commitReplayNoDuplicateOrWrite')
  report.history = { versionsBefore: original.chapterVersions.length, versionsAfter: d.chapterVersions.length,
    commitReceipts: d.revisionCommitBundles.length }
}

const tmp = join(repoRoot, 'tmp')
await mkdir(tmp, { recursive: true })
assert.equal(await realpath(tmp), tmp, 'Refused a redirected temporary directory')
const work = await mkdtemp(join(tmp, 'selected-revision-packaged-'))
const reportPath = work + '.json'
const profile = join(work, 'appdata', 'Novel Director'), storagePath = join(profile, 'novel-director-data.sqlite')
const registryPath = join(profile, 'benchmark-environment', 'home', '.config', 'ai', 'api-registry.json')
const networkAudit = join(work, 'connections.txt')
let model, journey, db, grant, failure
report.cleanup = {}
function recordFailure(where, error) {
  failure ??= where
  console.error('[' + where + '] ' + error.message)
}
async function cleanupStep(name, action) {
  try { await action() } catch (error) { recordFailure(name, error) }
}
function log(event, details) {
  if (event === 'candidate') {
    assert.equal(details.archiveHash, report.package.asarSha256)
    assert.equal(details.archiveVersion, report.package.version)
  } else if (event === 'process-cleanup') {
    report.cleanup.mcpExitCode = details.mcpExitCode
    report.cleanup.desktopExitCode = details.desktopExitCode
    report.cleanup.remainingDesktopProcesses = details.remainingDesktopProcessIds.length
  }
}

try {
  report.package = await packageIdentity()
  passed('packageVersionAndPinnedAsarBeforeLaunch')
  stage = 'isolatedPackagedStartup'
  await mkdir(dirname(registryPath), { recursive: true })
  await writeFile(registryPath, '{"version":1,"apis":{}}', { flag: 'wx' })
  await assert.rejects(stat(storagePath), { code: 'ENOENT' })
  model = await openModel()
  const guard = join(repoRoot, 'scripts', 'fixtures', 'packaged-selected-revision-loopback.cjs').replaceAll('\\', '/')
  journey = await openPackagedAgentJourney({ unpacked, profile, storagePath, registryPath, log, fixtureEnv: {
    NODE_OPTIONS: '--require "' + guard + '"', XDG_CONFIG_HOME: join(work, 'xdg'),
    QA_SELECTED_REVISION_ENDPOINT: model.baseUrl, QA_SELECTED_REVISION_NETWORK_AUDIT: networkAudit
  } })
  // Fail before seeding model settings if Electron did not actually load the socket guard.
  assert.equal(await readFile(networkAudit, 'utf8'), 'ready\n')
  assert.equal(await realpath(storagePath), storagePath)
  grant = await journey.authority.grantLibrary()
  assert(grant.id)
  seedEmptyLibrary(storagePath, model.baseUrl)
  db = new DatabaseSync(storagePath, { readOnly: true })
  passed('freshDesktopAndMcpShareIsolatedSqlite')
  await exercise(journey, db, storagePath, model, grant.id)
  stage = 'transportEvidence'
  report.loopbackCalls = model.verify()
  await journey.authority.revokeLibrary()
  grant = null
  const evidence = await journey.evidence()
  assert.equal(evidence.version, report.package.version)
  assert.equal(evidence.asarSha256, pinnedHash)
  assert.equal(evidence.desktopNetworkRequests, 0)
  report.mcpWireRequests = evidence.mcpWireRequests
} catch (error) {
  recordFailure(stage, error)
} finally {
  if (db) await cleanupStep('closeObserver', () => db.close())
  if (grant) await cleanupStep('revokeFixtureGrant', () => journey.authority.revokeLibrary())
  if (journey) await cleanupStep('closePackagedProcesses', () => journey.close())
  if (model) await cleanupStep('closeLoopbackServer', async () => {
    await model.close()
    report.cleanup.loopbackClosed = true
  })
  if (journey) await cleanupStep('verifySocketAudit', async () => {
    const records = (await readFile(networkAudit, 'utf8')).trimEnd().split('\n')
    assert.equal(records.shift(), 'ready')
    assert(records.length > 0 && records.every(line => line === 'loopback'), 'Missing loopback traffic or blocked network attempt')
    report.paidCalls = 0
    passed('onlyFixtureLoopbackAndNoCredentials')
  })
  if (report.package) await cleanupStep('recheckPackage', async () => {
    same(await packageIdentity(), report.package, 'Candidate files changed during QA')
    passed('packageFingerprintsUnchanged')
  })
  await cleanupStep('removeTemporaryProfile', async () => {
    const owned = await realpath(work)
    assert(owned === work && dirname(owned) === tmp && basename(owned).startsWith('selected-revision-packaged-'))
    await rm(owned, { recursive: true, force: false, maxRetries: 8, retryDelay: 150 })
    await assert.rejects(stat(work), { code: 'ENOENT' })
    report.cleanup.temporaryTreeRemoved = true
  })
  if (failure) { report.failedAt = failure; process.exitCode = 1 }
  else report.status = 'passed'
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(report.status + ': ' + reportPath)
}
