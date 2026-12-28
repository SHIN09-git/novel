import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const proseVoice = 'FIXTURE_CUSTOM_PROSE_VOICE'
export const extendDirective = 'FIXTURE_EXTEND：不写全知视角。'
const canon = '楼道的观察窗固定在门的左侧。'

export function classifyWritingPost(request, payload, phase, tool, index) {
  const [system, user] = request.messages
  const s = system.content, u = user.content
  const role = s.startsWith('你是长篇小说正文作者') && u.startsWith('You are drafting a novel chapter') ? 'prose' :
    s.startsWith('你是本章主笔') ? 'composed_prose' :
    u.startsWith('You are a quality gate reviewer') ? 'quality_gate' :
    u.startsWith('You are a continuity editor') ? 'consistency' :
    s.startsWith('你不是小说续写助手') ? 'extraction' : 'other'
  const hasExtend = request.messages.some(m => m.content.includes('FIXTURE_EXTEND'))
  const hasCompose = request.messages.some(m => m.content.includes(proseVoice))
  const entry = { index, phase, tool, role, hasExtend, hasCompose }
  if (hasExtend || hasCompose) assert.deepEqual(request.messages.map(m => m.role), ['system', 'user'])
  if (hasExtend) Object.assign(entry, {
    targetChapter: Number(/^Target chapter: (\d+)$/m.exec(u)?.[1] ?? 0),
    directSuffix: u.endsWith('\n\n' + extendDirective), correctingShortDraft: u.includes('Previous draft was rejected because:'),
    previousDraftProvided: u.includes('Previous draft to revise (not an additional canon source):'),
    responseBodyChars: typeof payload?.body === 'string' ? payload.body.length : null,
    messagesSha256: createHash('sha256').update(JSON.stringify(request.messages)).digest('hex')
  })
  return entry
}

export function verifyWritingPosts(posts, calls, journeyCalls, shortLength, completeLength) {
  assert.equal(posts.length, calls)
  const attempts = posts.filter(r => r.hasExtend)
  assert.deepEqual(attempts.map(r => [r.phase, r.correctingShortDraft, r.responseBodyChars]), [
    ['extend_initial', false, shortLength], ['extend_initial', true, shortLength], ['extend_resume', true, completeLength]
  ], 'Expected initial prose, one automatic correction, then one explicit resume')
  assert(attempts.every(r => r.tool === 'retryChapterPipeline' && r.role === 'prose' && r.targetChapter === 3 && r.directSuffix))
  assert.notEqual(attempts[0].messagesSha256, attempts[1].messagesSha256)
  assert.equal(attempts[1].messagesSha256, attempts[2].messagesSha256)
  const composed = posts.filter(r => r.hasCompose)
  assert.deepEqual(composed.map(r => [r.phase, r.tool, r.role]), [['chapter_4', 'generateChapterDraftFromHandoff', 'composed_prose']])
  const reviewRoles = ['extraction', 'consistency', 'quality_gate']
  const reviews = posts.filter(r => reviewRoles.includes(r.role))
  assert(reviews.some(r => r.phase === 'chapter_4' && r.tool === 'generateChapterDraftFromHandoff'))
  const followup = posts.slice(journeyCalls)
  assert(followup.every(r => r.phase === 'after_chapters'))
  const hits = rows => rows.filter(r => r.hasExtend || r.hasCompose).length
  assert.equal(hits(reviews), 0)
  assert.equal(hits(followup), 0)
  return { chapter: 3, capturedProseAttempts: attempts.length,
    attempts: attempts.map(({ index, phase, correctingShortDraft, responseBodyChars, messagesSha256 }) =>
      ({ post: index, phase, correctingShortDraft, responseBodyChars, messagesSha256 })),
    reviewPosts: reviews.length, reviewMarkerHits: hits(reviews), laterBookWorkflowPosts: followup.length, laterBookWorkflowMarkerHits: hits(followup) }
}

export async function verifyWritingArchive(root, unpacked, expectedHash) {
  const require = createRequire(import.meta.url)
  const archive = join(unpacked, 'resources', 'app.asar')
  const version = JSON.parse(require('@electron/asar').extractFile(archive, 'package.json')).version
  assert.equal(version, require(join(root, 'package.json')).version, 'Wrong writing QA candidate; refusing to launch')
  const { sha256 } = await import('./utils/long-novel-ui-driver.mjs')
  const hash = await sha256(archive)
  if (expectedHash !== undefined) {
    assert.match(expectedHash, /^[a-f0-9]{64}$/i)
    assert.equal(hash, expectedHash.toLowerCase(), 'Wrong ASAR SHA-256; refusing to launch')
  }
  return hash
}

// Preloaded only into the shipped stdio process. The real Node fetch still sends the request.
if (process.env.NOVEL_QA_WRITING_ENDPOINT) {
  const endpoint = new URL(process.env.NOVEL_QA_WRITING_ENDPOINT)
  assert.equal(endpoint.protocol, 'http:')
  assert.equal(endpoint.hostname, '127.0.0.1')
  const audit = process.env.NOVEL_QA_WRITING_AUDIT
  const send = globalThis.fetch
  appendFileSync(audit, 'armed\n', { flag: 'wx' })
  globalThis.fetch = (url, options) => {
    const names = [...new Headers(options?.headers).keys()]
    if (String(url) !== endpoint.href || options?.method !== 'POST' ||
        names.some(name => /authorization|api[-_]?key|cookie|token/i.test(name))) {
      appendFileSync(audit, 'denied\n')
      throw new Error('Writing QA forbids this model request')
    }
    appendFileSync(audit, 'loopback\n')
    return send(url, { ...options, redirect: 'error' })
  }
}

export function writingTransport(baseUrl, directory) {
  const audit = join(directory, 'model-transport.audit')
  return {
    env: { NODE_OPTIONS: '--import=' + import.meta.url, NOVEL_QA_WRITING_ENDPOINT: baseUrl + '/chat/completions', NOVEL_QA_WRITING_AUDIT: audit },
    verify(count) {
      assert.equal(readFileSync(audit, 'utf8'), 'armed\n' + 'loopback\n'.repeat(count),
        'Every packaged model fetch must correspond to exactly one captured loopback POST')
    }
  }
}

export async function seedWritingCanon(call, projectId, grantId) {
  const args = { projectId, entity: 'hard_canon', action: 'create', operationId: 'qa-writing-canon',
    source: { kind: 'agent_director', reason: '验收自编正文能否保留未点名的硬设定。' },
    patch: { title: '观察窗位置', content: canon, category: 'world_rule', priority: 'must' } }
  const { data } = await call('previewWorldAction', args)
  const created = await call('applyWorldAction', { ...args, expectedFingerprint: data.fingerprint })
  assert.equal(created.data.audit.authorizationGrantId, grantId)
}

export async function previewWritingOrder(call, item, { goal, forbiddenPayoffs }, hasCanon) {
  assert.equal(item.state, 'awaiting_prose_draft')
  assert.equal(item.previewModelInput.tool, 'agent.previewChapterWritingRequest')
  const preview = async extra => (await call('previewChapterWritingRequest', { ...item.previewModelInput.arguments, ...extra })).data
  const catalog = await preview({})
  assert.equal(catalog.messages, undefined)
  assert.equal(catalog.mode, 'default')
  const first = 'block:priority-rules', second = 'block:writing-task'
  const text = '从屋内听见的第一声开始，不交代观察者的心理。'
  const input = (a, b) => ({ mode: 'compose', voice: proseVoice, parts: [{ ref: a }, { text }, { ref: b }] })
  const control = await preview({ writingInput: input(first, second), detail: 'full', readRefs: ['task'] })
  assert.deepEqual(control.materials.map(r => r.ref), ['task'])
  const pinned = catalog.references.filter(r => r.pinned).map(r => r.ref)
  const readRefs = [...new Set([first, second, 'plan', ...pinned])]
  const bridge = pinned.find(ref => /^block:(?:forced-)?continuity-bridge$/.test(ref))
  assert(bridge, 'Missing pinned continuity bridge: ' + pinned.join(', '))
  for (const ref of ['task', 'block:forbidden-novelty-policy', ...(hasCanon ? ['block:hard-canon-pack'] : [])])
    assert(pinned.includes(ref), 'Missing required fixture reference: ' + ref + ' in ' + pinned.join(', '))
  const writingInput = input(second, first)
  const actual = await preview({ writingInput, detail: 'full', readRefs })
  assert.equal(actual.mode, 'compose')
  assert.equal(actual.handoffId, control.handoffId)
  assert.deepEqual(actual.messages.map(m => m.role), ['system', 'user'])
  const material = Object.fromEntries(actual.materials.map(r => [r.ref, r.content]))
  assert.deepEqual(Object.keys(material), readRefs)
  for (const [result, a, b] of [[control, first, second], [actual, second, first]]) {
    const body = result.messages[1].content
    const positions = [material[a], text, material[b]].map(part => body.indexOf(part))
    assert(positions[0] >= 0 && positions[0] < positions[1] && positions[1] < positions[2], 'Selected order was lost')
  }
  const body = actual.messages[1].content
  for (const ref of pinned) {
    assert(actual.references.some(r => r.ref === ref && r.pinned && r.included), 'Dropped pinned ref: ' + ref)
    assert(body.includes(material[ref]), 'Missing pinned content: ' + ref)
  }
  assert(material.task.includes(goal) && material.task.includes(forbiddenPayoffs))
  assert(material[bridge].includes('第 3 号纸条'), 'Bridge must carry the previous chapter ending')
  if (hasCanon) assert(material['block:hard-canon-pack'].includes(canon))
  assert(actual.references.some(r => r.ref === 'plan' && !r.included))
  assert(!body.includes(material.plan))
  assert(body.includes('不解释蓝色信封的来源。') && body.includes('不得跳过当前纸条的核对。'),
    'Plan reveal/reset boundaries must survive omission of the full plan')
  assert.notEqual(control.requestHash, actual.requestHash)
  assert.notEqual(catalog.requestHash, actual.requestHash)
  assert(actual.inputTokenEstimate > 0 && actual.defaultTokenEstimate > 0)
  assert.equal(actual.nextAction.arguments.expectedRequestHash, actual.requestHash)
  return { writingInput, preview: actual, catalog, proof: { orderedRefs: [second, first], pinnedRefs: pinned,
    inputHash: actual.inputHash, projectBound: actual.projectId === item.previewModelInput.arguments.projectId,
    omittedPlanKeptBoundaries: true, controlRequestHash: control.requestHash, previewRequestHash: actual.requestHash } }
}

export function verifyWritingWire(preview, captured, draftRequestHash, draftContentHash) {
  assert.equal(captured.length, 1, 'Only the prose model may receive the custom voice')
  const [{ messages }] = captured
  assert.deepEqual(messages, preview.messages, 'Provider roles, contents and message boundaries must match the full preview')
  const serialized = JSON.stringify(messages)
  const wireRequestHash = draftContentHash(serialized)
  assert.equal(wireRequestHash, preview.requestHash)
  assert.equal(draftRequestHash, wireRequestHash)
  return { wireRequestHash, draftRequestHash, roles: messages.map(m => m.role),
    messagesSha256: createHash('sha256').update(serialized).digest('hex') }
}

// node scripts/qa-packaged-writing-input.mjs <win-unpacked> <expected-asar-sha256>
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [unpacked, hash] = process.argv.slice(2)
  assert(unpacked && /^[a-f0-9]{64}$/i.test(hash ?? ''), 'Expected win-unpacked directory and ASAR SHA-256')
  const names = ['SystemRoot', 'WINDIR', 'ComSpec', 'SYSTEMDRIVE', 'PATHEXT', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'Path', 'TEMP', 'TMP']
  const env = Object.fromEntries(names.filter(k => process.env[k]).map(k => [k, process.env[k]]))
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'validate-agent-director-journey.mjs'),
    '--writing-input', '--book-creative', '--sqlite', '--packaged', '--packaged-dir', resolve(unpacked), '--expected-asar-sha256', hash],
  { env, cwd: join(import.meta.dirname, '..'), stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
