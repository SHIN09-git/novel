#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Worker } from 'node:worker_threads'
import { build } from 'esbuild'
import { repoRoot } from './utils/repo-root.mjs'
import { anchors, contextProbes, profiles } from './fixtures/chapter-api-tokens.mjs'
import { fixedWorkflowFloor } from './fixtures/chapter-api-token-accounting.mjs'

const name = 'chapter-api-tokens/v1'
const defaultSnapshot = join(repoRoot, 'tmp/api-token-before-20261202/src')
const fallbackRef = 'bae5f612'
const temp = join(repoRoot, 'tmp')
const workerEntry = new URL('./fixtures/chapter-api-token-run.mjs', import.meta.url)
const { values: args } = parseArgs({ options: {
  'baseline-root': { type: 'string' }, 'baseline-ref': { type: 'string' },
  'current-root': { type: 'string' }, profile: { type: 'string', default: 'all' },
  output: { type: 'string' }, help: { type: 'boolean', short: 'h' }
} })
if (args.help) {
  console.log([
    'node scripts/benchmark-chapter-api-tokens.mjs [--baseline-root <worktree|src> | --baseline-ref <git-ref>]',
    '  --current-root <worktree|src>  default: this checkout',
    '  --profile all|short|long      default: both; two real standard new-chapter pipelines per profile',
    '  --output <report.json>        default: tmp/performance/chapter-api-tokens.json',
    'Default baseline: ' + defaultSnapshot + ' if present; otherwise local git ref ' + fallbackRef + '.',
    'An explicit --baseline-root or --baseline-ref overrides this default; an invalid selection is an error.',
    'Offline estimates, fixed synthetic completions, no provider usage. JSON retains every message, reply and quality artifact.',
    'Per profile: conditional token floor, maximum before/after factor and whether the floor rules out a fivefold reduction.',
    'A failed workflow or lost evidence produces an unqualified comparison and a nonzero exit; no savings threshold.'
  ].join('\n'))
} else {
  await main().catch(error => { console.error(error.message); process.exitCode = 1 })
}

function digest(value) { return createHash('sha256').update(value).digest('hex') }
async function sources(path) {
  const src = existsSync(join(path, 'src/agent/AgentRunService.ts')) ? join(path, 'src') : path
  if (!existsSync(join(src, 'agent/AgentRunService.ts'))) throw Error('No compatible production src at ' + path)
  return realpath(src)
}
async function compile(src, work, side) {
  const entry = [
    "export { AgentRunService } from './agent/AgentRunService'",
    "export { AIService } from './services/AIService'",
    "export { DiagnosticsService } from './main/services/DiagnosticsService'",
    "export { draftContentHash } from './services/DraftDiagnosticBindingService'",
    "export { normalizeAppData } from './shared/normalizers/appData'",
    "export { projectData } from './renderer/src/utils/projectData'",
    "export { runPipelineFromStepEngine } from './renderer/src/views/generation/pipelineRunnerEngine'"
  ].join('\n')
  const bundle = join(work, side + '.mjs')
  const files = new Map()
  await build({ stdin: { contents: entry, resolveDir: src, loader: 'ts' }, outfile: bundle,
    bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    external: ['electron', 'better-sqlite3'], nodePaths: [join(repoRoot, 'node_modules')],
    plugins: [{ name: 'fingerprint-compiled-source', setup(builder) {
      builder.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
        const key = relative(src, path).replaceAll('\\', '/')
        if (key.startsWith('../')) throw Error('Production source resolved outside selected src: ' + path)
        const contents = await readFile(path)
        files.set(key, digest(contents))
        return { contents, loader: extname(path) === '.tsx' ? 'tsx' : 'ts', resolveDir: dirname(path) }
      })
    } }] })
  return { bundle, sourceSha256: digest(JSON.stringify([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))),
    sourceFiles: files.size }
}
function measure(bundle, profile) {
  return new Promise((accept, reject) => {
    const worker = new Worker(workerEntry, { workerData: { bundle, profile }, env: { TZ: 'UTC' } })
    let result
    worker.once('message', value => { result = value })
    worker.once('error', reject)
    worker.once('exit', code => code || !result ? reject(Error('Benchmark worker exited: ' + code)) : accept(result))
  })
}
function difference(before, after) {
  const diff = after - before
  return { before, after, diff, reductionPct: before ? 100 * (before - after) / before : null }
}
function compare(before, after) {
  const reasons = []
  if (before.fixtureSha256 !== after.fixtureSha256 || !before.draftSha256 || before.draftSha256 !== after.draftSha256) {
    reasons.push('Fixture or complete draft differs.')
  }
  for (const [side, run] of [['before', before], ['after', after]]) {
    for (const [key, passed] of Object.entries(run.checks)) if (!passed) reasons.push(side + ': ' + key)
    for (const { step, key } of run.missingContextProbes) reasons.push(side + ': inspect missing literal ' + step + '/' + key)
  }
  const steps = [...new Set([...before.byStep, ...after.byStep].map(s => s.step))]
  const stages = steps.map(step => {
    const row = r => r.byStep.find(s => s.step === step)
    const b = row(before), a = row(after)
    const evidence = r => new Set(r.calls.filter(c => c.step === step)
      .flatMap(c => Object.keys(c.evidence).filter(key => c.evidence[key])))
    const retained = evidence(after)
    const lostEvidence = [...evidence(before)].filter(key => !retained.has(key))
    if (lostEvidence.length) reasons.push(step + ': lost evidence: ' + lostEvidence.join(', '))
    return { step, before: b ?? null, after: a ?? null, lostEvidence,
      difference: difference(b?.total ?? 0, a?.total ?? 0) }
  })
  const floor = fixedWorkflowFloor(before, after)
  if (!floor.applicable) reasons.push('Fixed-workflow floor not applicable: ' + floor.reason)
  const creativeMessageHashes = Object.fromEntries(['generate_chapter_plan', 'generate_chapter_draft'].map(step => {
    const hashes = run => run.calls.filter(call => call.step === step).map(call => digest(JSON.stringify(call.messages)))
    const old = hashes(before), current = hashes(after)
    const identical = old.length > 0 && JSON.stringify(old) === JSON.stringify(current)
    if (!identical) reasons.push(step + ': default creative request changed; same-output replay cannot establish equal creative quality.')
    return [step, { before: old, after: current, identical }]
  }))
  return { qualified: !reasons.length, reasons, stages, floor, creativeMessageHashes,
    input: difference(before.totals.input, after.totals.input), output: difference(before.totals.output, after.totals.output),
    total: difference(before.totals.total, after.totals.total) }
}

async function main() {
  let baseline = args['baseline-root'], ref = args['baseline-ref']
  if (baseline !== undefined && ref !== undefined) throw Error('Choose either --baseline-root or --baseline-ref.')
  if (baseline === '' || ref === '') throw Error('A baseline option requires a nonempty path or git ref.')
  if (!baseline && !ref) {
    if (existsSync(defaultSnapshot)) baseline = defaultSnapshot
    else ref = fallbackRef
  }
  const selected = args.profile === 'all' ? Object.keys(profiles) : [args.profile]
  if (!selected.every(p => Object.hasOwn(profiles, p))) throw Error('Unknown --profile: ' + args.profile)
  const output = resolve(args.output ?? join(temp, 'performance/chapter-api-tokens.json'))
  if (extname(output).toLowerCase() !== '.json') throw Error('Expected a .json report path.')
  if (existsSync(output) && JSON.parse(await readFile(output, 'utf8')).benchmark !== name) throw Error('Refusing to overwrite a non-benchmark file: ' + output)
  await mkdir(temp, { recursive: true })
  const parent = await realpath(temp)
  const work = await mkdtemp(join(parent, 'chapter-api-token-build-'))
  try {
    let revision
    if (ref) {
      revision = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
        { cwd: repoRoot, encoding: 'utf8' }).trim()
      const file = join(work, 'baseline.tar')
      execFileSync('git', ['archive', '--output', file, revision, 'src'], { cwd: repoRoot })
      execFileSync('tar', ['-xf', file, '-C', work])
      baseline = work
    }
    console.log('Baseline: ' + (revision ? 'git:' + revision + ' (' + ref + ')' : resolve(baseline)))
    const report = { benchmark: name, measuredAt: new Date().toISOString(), estimator: {
      unit: 'offline content token estimate, NOT provider usage or billing',
      text: '0 for blank; otherwise ceil(1.5 * U+4E00..9FFF code points + ASCII / 4 + all other code points)',
      input: 'sum of estimates of every actual messages[i].content per chatCompletion call',
      output: 'estimate of entire raw synthetic assistant completion, including JSON fields and punctuation',
      total: 'sum(input + output) over all captured calls, including repeats; local steps cost zero',
      delta: 'diff = after - before; reductionPct = 100 * (before - after) / before; null when before is zero',
      floor: 'For this fixture and preserved standard workflow only: one observed full fixed reply per required AI step, plus two distinct review requests each containing the identical complete draft. Retries, other inputs and overhead are not required by this bound.',
      fivefold: 'F = fixedOutput + 2 * estimate(draft). before/F is an upper bound on before/after, not a forecast. Fivefold is impossible if F > floor(before/5); otherwise this test does not rule it out. Call indices are 1-based; messageIndex is 0-based.',
      excludes: 'provider-specific role/framing, hidden reasoning, cached/billed usage, network and acceptance/writeback',
      limits: 'Same synthetic semantic replies on both sides. Evidence checks test prompt retention and execution, not model judgement or real completion length.'
    }, evidence: { anchors, requiredOutsideDraft: contextProbes,
      note: 'Literal probes exclude the copied draft; fullBody checks it separately. Losing previously observed evidence in a step disqualifies the comparison. Inspect the full messages for semantic equivalence.' },
    sources: {}, runs: {}, comparison: {} }
    for (const [side, root] of [['before', baseline], ['after', args['current-root'] ?? repoRoot]]) {
      const src = await sources(resolve(root))
      const { bundle, ...metadata } = await compile(src, work, side)
      report.sources[side] = { source: side === 'before' && revision ? 'git:' + revision + ':src' : src, ...metadata }
      report.runs[side] = {}
      for (const profile of selected) report.runs[side][profile] = await measure(bundle, profile)
    }
    for (const profile of selected) {
      const c = compare(report.runs.before[profile], report.runs.after[profile])
      report.comparison[profile] = c
      console.log('\n' + profile + ' (offline estimates): step | before in/out | after in/out | total diff')
      for (const { step, before, after, difference: d } of c.stages) {
        console.log(step + ' | ' + [before, after].map(r => r ? r.input + '/' + r.output : 'absent').join(' | ') + ' | ' + d.diff)
      }
      console.log('Total ' + c.total.before + ' -> ' + c.total.after + '; ' + (c.qualified ? 'coverage checks passed' : 'UNQUALIFIED: ' + c.reasons.join('; ')))
      const f = c.floor
      if (f.applicable) {
        console.log('Fixture + preserved workflow only: floor = ' + f.fixedOutput + ' fixed output + ' + f.reads.length +
          ' x ' + f.oneBody + ' body input = ' + f.total + '; factor <= ' + f.maxReductionFactor.toFixed(4) +
          ' (rounded); 5x budget <= ' + f.fivefold.maxAfterTotal + ': ' + (f.fivefold.ruledOut ? 'ruled out' : 'not ruled out by this floor'))
      } else console.log('Fixed-workflow floor unavailable: ' + f.reason)
      if (!c.qualified) process.exitCode = 2
    }
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
    console.log('Full messages, completions, checks and artifacts: ' + output)
  } finally {
    const target = await realpath(work)
    if (dirname(target) !== parent || !basename(target).startsWith('chapter-api-token-build-')) throw Error('Unexpected build directory')
    await rm(target, { recursive: true, force: true })
  }
}
