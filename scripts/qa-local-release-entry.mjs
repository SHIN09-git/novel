import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const release = await realpath(process.argv[2])
const base = join(dirname(dirname(fileURLToPath(import.meta.url))), 'tmp')
await mkdir(base, { recursive: true })
const root = await mkdtemp(join(base, 'delivery-smoke-'))
const profile = join(root, 'profile')
const executable = join(release, 'win-unpacked', 'Novel Director.exe')
const archive = join(dirname(executable), 'resources', 'app.asar')
const build = JSON.parse(await readFile(join(release, 'BUILD_INFO.json'), 'utf8'))
const payload = JSON.parse(await readFile(join(release, 'INSTALLER_PAYLOAD_CHECK.json'), 'utf8'))
const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'OS', 'PROCESSOR_ARCHITECTURE']
  .filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, { PATH: join(process.env.SystemRoot, 'System32'), HOME: root, USERPROFILE: root,
  APPDATA: root, LOCALAPPDATA: root, TMP: root, TEMP: root, CODEX_HOME: root, NODE_USE_ENV_PROXY: '0',
  NOVEL_DIRECTOR_API_REGISTRY: join(root, 'no-registry.json'), NOVEL_DIRECTOR_SMOKE_USER_DATA: profile })

async function hash(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex').toUpperCase()
}

function run(args, extra, input) {
  const res = spawnSync(executable, args, { cwd: root, env: { ...env, ...extra }, input,
    windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 60_000 })
  if (res.error) throw res.error
  assert.equal(res.status, 0, 'Packaged process did not exit successfully: ' + res.stderr.slice(-700))
  return res.stdout
}

try {
  assert.equal(await hash(join(release, build.installer)), build.installerSha256)
  assert.equal(await hash(archive), build.appAsarSha256)
  assert.equal(payload.status, 'identical')
  assert.equal(payload.appAsarSha256, build.appAsarSha256)
  assert.equal(payload.installerSha256, build.installerSha256)
  await mkdir(profile)
  run(['--disable-gpu', '--disable-gpu-compositing', '--user-data-dir=' + profile], { NOVEL_DIRECTOR_SMOKE_TEST: '1' })
  const sqlite = join(profile, 'novel-director-data.sqlite')
  const handle = await open(sqlite, 'r')
  try {
    const { buffer } = await handle.read(Buffer.alloc(16), 0, 16, 0)
    assert.equal(buffer.toString('ascii'), 'SQLite format 3\0')
  } finally { await handle.close() }

  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', clientInfo: { name: 'local-delivery-smoke', version: '1' }, capabilities: {} } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'agent.listProjects', arguments: { storagePath: sqlite, userDataPath: profile } } }
  ].map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n'
  const stdout = run([join(archive, 'out', 'agent', 'server.mjs')], { ELECTRON_RUN_AS_NODE: '1' }, messages)
  const responses = new Map(stdout.trim().split(/\r?\n/).map(line => { const r = JSON.parse(line); assert(!r.error); return [r.id, r.result] }))
  assert.equal(responses.get(1).serverInfo.name, 'novel-director-agent-tools')
  const tools = responses.get(2).tools
  const list = new Map(tools.map(t => [t.name, t.inputSchema]))
  assert.equal(list.size, tools.length)
  const readOnly = tools.filter(t => t.annotations?.readOnlyHint).map(t => t.name)
  for (const tool of ['agent.getChapterWorkItem', 'agent.previewChapterWritingRequest', 'agent.getRevisionSelectionDiff']) {
    assert(readOnly.includes(tool))
  }
  assert(!readOnly.includes('agent.applyApprovedRevisionCommit'))
  const properties = name => list.get('agent.' + name).properties
  for (const name of ['previewChapterWritingRequest', 'generateChapterDraftFromHandoff', 'getChapterDraftHandoff', 'submitChapterDraft']) {
    assert.equal(properties(name).projectId.minLength, 1)
  }
  assert(properties('previewChapterWritingRequest').writingInput.properties.mode.enum.includes('compose'))
  assert(properties('generateChapterDraftFromHandoff').expectedRequestHash)
  assert(properties('createRevisionRequest').selections.items.properties.keep)
  assert(properties('getRevisionSelectionDiff').versionId)
  assert(properties('applyRevisionToDraft').expectedSelectionDiffHash)
  assert(properties('previewRevisionCommit').expectedSelectionDiffHash)
  assert(properties('previewRevisionCommit').expectedQualityGateReportId)
  assert(properties('applyApprovedRevisionCommit').expectedPreviewHash)
  const books = responses.get(3).structuredContent
  assert.deepEqual(books.data, [])
  assert.equal(realpathSync(books.storage.storagePath), realpathSync(sqlite))
  console.log(JSON.stringify({ version: build.version, checkedAt: new Date().toISOString(), appAsarSha256: build.appAsarSha256,
    installerSha256: build.installerSha256, comparedInstallerFiles: payload.comparedFileCount, freshDesktopSqlite: true,
    packagedMcpConnectedToFreshSqlite: true, toolsListed: list.size, readOnlyTools: readOnly.length,
    projectBoundHandoffSchemas: true, composeAndStrictSelectionSchemas: true, desktopAndMcpExitCode: 0 }))
} finally {
  if (dirname(resolve(root)) === resolve(base) && root.startsWith(join(base, 'delivery-smoke-'))) {
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
}
