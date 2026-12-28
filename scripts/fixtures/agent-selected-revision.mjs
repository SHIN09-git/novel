import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mockAgentEndpoint } from '../utils/packaged-agent-journey.mjs'
import { repoRoot } from '../utils/repo-root.mjs'
import { at, body as sampleBody, replies } from './chapter-api-tokens.mjs'

const paragraphs = sampleBody.split('\n\n')
export const keep = '交接簿上的签名不能擦。'
export const left = '她把夹页翻过来。'
export const tail = '她又再把铅笔移了回来。'
export const revisedTail = '她移回铅笔。'
export const repeated = '她低头看了一眼。'
const revisedSecond = '她垂眼。'
export const far = ['开头的旧签写着𠮷。', '中段藏着一张白底票根。', '末页的水印朝东。', '另一章的方格纸没有折痕。']
const prefix = ['  ' + far[0], repeated, ...paragraphs.slice(0, 5)].join('\r\n\r\n') + '\r\n　'
const gap = '\r\n\r\n \t\r\n' + [...paragraphs.slice(5, 8), far[1], ...paragraphs.slice(8, 12)].join('\r\n\r\n') + '\r\n\r\n\t'
const suffix = '\r\n\r\n' + [...paragraphs.slice(12), far[2]].join('\r\n\r\n') + '\r\n  '
const opening = left + '\r\n\r\n' + keep
export const first = opening + tail
export const source = prefix + first + gap + repeated + suffix
export const expected = prefix + opening + revisedTail + gap + revisedSecond + suffix
export const instruction = '只修改两处用词，保留原来的动作。'
export const selections = [
  { text: repeated, occurrence: 2, instruction: '只处理第二处低头。' },
  { text: first, start: prefix.length, keep: [keep], instruction: '缩短移笔的动作。' }
]
// Expected offsets and text come from assembling the specimen, not the revision implementation.
export const changes = [
  { start: prefix.length, before: first, after: opening + revisedTail, keep: [keep] },
  { start: prefix.length + first.length + gap.length, before: repeated, after: revisedSecond, keep: [] }
]
export const edits = [{ id: 's2.1', text: revisedSecond }, { id: 's1.2', text: revisedTail }]
export const revisionModel = 'fixture-revision'
export const reviewerModel = 'fixture-reviewer'
export const frozenRevisionModel = 'fixture-frozen-draft-revision'
const projectId = 'book', chapterId = 'chapter', agentRunId = 'run'
const time = { createdAt: at, updatedAt: at }

export function revisionFixtureData(baseUrl, { offline, draft } = {}) {
  const settings = { apiProvider: offline ? 'openai' : 'local', baseUrl, modelName: 'fixture-unused-base',
    hasApiKey: false, apiKey: '', requestTimeoutMs: 5000, retryEnabled: false, maxRetries: 0,
    pipelineModelRoles: { revision: { modelName: revisionModel }, reviewer: { modelName: reviewerModel } } }
  const official = draft ? '这是已发表的另一份正文，修草稿时不能覆盖。' : source
  return {
    settings, projects: [{ id: projectId, name: '交接簿', ...time }],
    chapters: [{ id: chapterId, projectId, order: 1, title: '交接栏', body: official, ...time },
      { id: 'other', projectId, order: 4, title: '另一章', body: far[3], ...time }],
    chapterVersions: [{ id: 'before', projectId, chapterId, title: '交接栏', body: official, source: 'manual_revision', createdAt: at }],
    chapterGenerationJobs: draft ? [{ id: 'job', projectId, targetChapterOrder: 1, status: 'completed',
      currentStep: 'await_user_confirmation', aiRunConfig: { ...settings, schemaVersion: 1,
        roles: { revision: { modelName: frozenRevisionModel } } }, ...time }] : [],
    generatedChapterDrafts: draft ? [{ id: 'draft', projectId, chapterId, jobId: 'job', title: '交接栏',
      body: source, status: 'draft', ...time }] : [],
    agentRuns: [{ id: agentRunId, projectId, mode: 'single_chapter', safetyMode: 'conservative', status: 'running',
      goal: '核对两处改文', targetChapterOrders: [1], createdJobIds: draft ? ['job'] : [], createdDraftIds: draft ? ['draft'] : [],
      createdCommitIds: [], pendingHumanReviewItemIds: [], decisions: [], startedAt: at, updatedAt: at, schemaVersion: 1 }]
  }
}

function completion(value) {
  if (value instanceof Response) return value.clone()
  return Response.json({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) } }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } })
}

export async function withRevisionLab(run) {
  assert(!process.versions.electron, 'Use Node with a matching native better-sqlite3 binding.')
  const { default: Database } = await import('better-sqlite3')
  const { build } = await import('esbuild')
  const parent = join(repoRoot, 'tmp')
  await mkdir(parent, { recursive: true })
  const dir = await mkdtemp(join(parent, 'selected-revision-'))
  // Even a lookup that forgets its explicit profile must not discover the author's registry or library.
  const isolatedEnv = { APPDATA: dir, HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: dir,
    NOVEL_DIRECTOR_API_REGISTRY: join(dir, 'empty-registry.json'), NOVEL_DIRECTOR_API_KEY: '' }
  const originalEnv = Object.keys(isolatedEnv).map(name => [name, process.env[name]])
  try {
    Object.assign(process.env, isolatedEnv)
    await writeFile(isolatedEnv.NOVEL_DIRECTOR_API_REGISTRY, '{"version":1,"apis":{}}')
    const outfile = join(dir, 'api.mjs')
    await build({ stdin: { resolveDir: repoRoot, loader: 'ts', contents: `
      export { AgentToolService } from './src/agent/tools/AgentToolService'
      export { AgentAuthorizationService } from './src/main/services/AgentAuthorizationService'
      export { SqliteStorageService, loadSqliteSnapshotReadonly } from './src/storage/SqliteStorageService'
      export { normalizeAppData } from './src/shared/defaults'
    ` }, outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['better-sqlite3', 'electron'] })
    const api = await import(pathToFileURL(outfile).href)
    await run(async (options, check) => {
      const userDataPath = await mkdtemp(join(dir, 'profile-'))
      const storagePath = join(userDataPath, 'fixture.sqlite')
      const requests = [], unexpected = []
      const model = { revision: { edits }, review: replies.quality_gate }
      const revise = options.draft ? frozenRevisionModel : revisionModel
      const endpoint = await mockAgentEndpoint((request, http) => {
        requests.push(request)
        if (http.headers.authorization || http.headers.cookie) {
          unexpected.push('unexpected credentials')
          return new Response('No credentials accepted by this fixture', { status: 400 })
        }
        if (request.model === revise) return completion(model.revision)
        if (request.model === reviewerModel) return completion(model.review)
        unexpected.push('wrong model: ' + request.model)
        return new Response('Unexpected fixture model', { status: 400 })
      })
      const originalFetch = globalThis.fetch
      globalThis.fetch = (url, init) => {
        if (String(url) !== endpoint.baseUrl + '/chat/completions' || init?.method !== 'POST') {
          unexpected.push('blocked request')
          throw new Error('Only POST to this fixture loopback is allowed.')
        }
        return originalFetch(url, { ...init, redirect: 'error' })
      }
      try {
        const withStorage = async fn => {
          const storage = new api.SqliteStorageService(storagePath)
          try { return await fn(storage) } finally { storage.close() }
        }
        await withStorage(s => s.save(api.normalizeAppData(revisionFixtureData(endpoint.baseUrl, options))))
        const snapshot = () => api.loadSqliteSnapshotReadonly(storagePath)
        const edit = async fn => {
          const { data, revision } = await snapshot()
          fn(data)
          await withStorage(s => s.saveIfCurrent(data, revision))
        }
        const sql = fn => {
          const db = new Database(storagePath, { fileMustExist: true })
          try { return fn(db) } finally { db.close() }
        }
        const call = async (name, args) => {
          const result = await api.AgentToolService.callTool({ name: 'agent.' + name,
            arguments: { ...args, projectId, userDataPath, storagePath } })
          assert.equal(result.storage.storagePath, storagePath)
          assert.equal(result.ok, true)
          return result.data
        }
        const authority = new api.AgentAuthorizationService(userDataPath)
        const grant = await authority.grant({ projectId, storagePath,
          actions: options.draft ? ['apply_revision', 'accept_draft', 'accept_unreviewed_draft'] : ['apply_revision'], chapterStart: 1, chapterEnd: 1 })
        const target = options.draft ? { draftId: 'draft' } : { chapterId }
        const { currentSource } = await call('getRevisionSessions', target)
        const bound = { agentRunId, expectedSourceHash: currentSource.sourceContentHash,
          expectedChapterHash: currentSource.sourceChapterContentHash, reason: '核对选区原文。' }
        const request = (extra = {}) => call('createRevisionRequest', { ...bound, ...target, operationId: 'request',
          type: 'custom', instruction, selections, ...extra })
        const generate = (r, extra = {}) => call('generateRevisionVersion', { ...bound, requestId: r.requestId,
          expectedRequestHash: r.requestHash, operationId: 'generate', ...extra })
        const versionArgs = v => ({ versionId: v.version.id, expectedVersionHash: v.versionHash })
        const diff = (v, extra = {}) => call('getRevisionSelectionDiff', { ...versionArgs(v), ...extra })
        const review = (v, operationId) => call('reviewRevisionVersion', { ...bound, ...versionArgs(v), operationId })
        const preview = (v, extra = {}) => call('previewRevisionCommit', { ...bound, ...versionArgs(v), operationId: 'preview', ...extra })
        const apply = (p, extra = {}) => call('applyApprovedRevisionCommit', { agentRunId, previewId: p.preview.id,
          expectedPreviewHash: p.previewHash, ...extra })
        await check({ requests, model, revise, snapshot, edit, sql, call, request, generate, diff, review, preview, apply,
          bound, versionArgs, grant, storagePath, revoke: () => authority.revoke(grant.id, storagePath, projectId) })
      } finally {
        globalThis.fetch = originalFetch
        await endpoint.close()
        assert.deepEqual(unexpected, [], 'An unexpected transport attempt must fail even if production caught it.')
      }
    })
  } finally {
    for (const [name, value] of originalEnv) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value
    }
    const child = relative(await realpath(parent), await realpath(dir))
    assert(child.startsWith('selected-revision-') && !isAbsolute(child) && !/[\\/]/.test(child), 'Unsafe fixture cleanup path')
    await rm(dir, { recursive: true, force: true })
  }
}
