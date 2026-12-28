import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { publicSourceFiles, isGuideFile } from './utils/public-source-files.mjs'
import { repoRoot as root } from './utils/repo-root.mjs'

const checks = []

function check(name, ok, details = '') {
  checks.push({ name, ok, details })
}

function read(path) {
  return readFileSync(join(root, path), 'utf8')
}

const requiredFiles = [
  'README.md',
  'ROADMAP.md',
  'LICENSE',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'THIRD_PARTY_NOTICES.md',
  'docs/BEGINNER_TUTORIAL.md',
  'docs/OPEN_SOURCE_GUIDE.md',
  'docs/UI_NOTES.md',
  '.github/workflows/ci.yml'
]

for (const file of requiredFiles) {
  check(`required public file exists: ${file}`, existsSync(join(root, file)))
}

const launcherBinaryName = ['Novel Director Workbench', 'exe'].join('.')

const forbiddenPaths = [
  'TODO.md',
  'UI_AUDIT.md',
  `dist-launcher/${launcherBinaryName}`,
  'ui-audit/screenshots'
]

for (const file of forbiddenPaths) {
  check(`forbidden source artifact is absent: ${file}`, !existsSync(join(root, file)))
}

const packageJson = JSON.parse(read('package.json'))
check('package.json license is MIT', packageJson.license === 'MIT')

const readme = read('README.md')
check('README mentions MIT license', /MIT License|MIT/i.test(readme))
check('README documents privacy boundary', /Privacy and Local Data Boundary/.test(readme))
check('README documents AI provider boundary', /AI Provider Setup/.test(readme) && /provider/i.test(readme))
check('README declares synthetic test data', /Synthetic Test Data/.test(readme) && /雾城测试稿/.test(readme))
check('README links beginner tutorial and open source guide', /BEGINNER_TUTORIAL\.md/.test(readme) && /OPEN_SOURCE_GUIDE\.md/.test(readme))

const beginnerTutorial = read('docs/BEGINNER_TUTORIAL.md')
check('beginner tutorial is bilingual and covers first-run workflow', /新手教程/.test(beginnerTutorial) && /Beginner Tutorial/.test(beginnerTutorial) && /质量门禁/.test(beginnerTutorial) && /Quality Gate/.test(beginnerTutorial))

const openSourceGuide = read('docs/OPEN_SOURCE_GUIDE.md')
check('open source guide documents repository boundaries', /仓库不应包含什么/.test(openSourceGuide) && /What the Repository Should Not Contain/.test(openSourceGuide))

const testing = read('TESTING.md')
check('TESTING declares fixture text synthetic', /synthetic test data/i.test(testing) && /雾城测试稿/.test(testing))

const launcher = read('tools/NovelDirectorLauncher.cs')
check('launcher has no developer-machine fallback path', !launcher.includes('G:' + '\\' + 'novel') && !launcher.includes('FallbackProjectPath'))

const secureCredentialsTest = read('scripts/validate-secure-credentials.mjs')
const oldProviderShapedSentinel = ['sk', 'test', 'plain', 'text', 'key', 'should', 'never', 'appear'].join('-')
check('secure credentials sentinel does not look like OpenAI key', !secureCredentialsTest.includes(oldProviderShapedSentinel))

// A provider token must stand on its own; avoid treating suffixes such as
// "risk-confirmation" as credentials embedded in a filename or identifier.
const openAiLookingTokenPattern = /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/
const syntheticProviderToken = ['sk', 'A1b2C3d4E5f6'].join('-')
check('release token scanner detects a standalone provider-shaped token', openAiLookingTokenPattern.test(`token=${syntheticProviderToken}`))
check('release token scanner accepts punctuation after a standalone token', openAiLookingTokenPattern.test(`${syntheticProviderToken}.json`))
check('release token scanner ignores filename suffixes', !openAiLookingTokenPattern.test('03-high-risk-confirmation.png'))
check('release token scanner ignores embedded token-shaped identifiers', !openAiLookingTokenPattern.test(`qa-${syntheticProviderToken}`))

const releaseFiles = publicSourceFiles()
const filesToScan = releaseFiles
  .filter((file) => !/\.(png|jpg|jpeg|gif|ico|exe|dll|bin)$/i.test(file))

const suspicious = []
const missingRefs = []
const paths = new Set(releaseFiles)
const npmScripts = text => Array.from(
  text.matchAll(/\bnpm(?:\.cmd)?[ \t]+run[ \t]+(?:(?:--[\w-]+(?:=[^\s]+)?|-s)[ \t]+)*([\w:][\w:.-]*)/g),
  match => match[1].replace(/\.$/, '')
)
check('npm examples resolve the script, not flags or forwarded arguments',
  npmScripts('npm.cmd run --silent agent -- help --tools\nnpm run build.').join(',') === 'agent,build')
for (const file of filesToScan) {
  let content = ''
  try {
    content = read(file)
  } catch {
    continue
  }
  if (isGuideFile(file)) {
    const base = posix.dirname(file)
    for (const [, target] of content.matchAll(/\]\((?![a-z]+:|\/\/)([^)\s?#]+\.md)(?=[)#? ])/gi)) {
      const dest = posix.join(base, decodeURIComponent(target))
      if (!paths.has(dest)) missingRefs.push(file + ': ' + target)
    }
    for (const name of npmScripts(content)) {
      if (!Object.hasOwn(packageJson.scripts, name)) missingRefs.push(file + ': npm run ' + name)
    }
  }
  if (content.includes('G:' + '\\' + 'novel')) suspicious.push(`${file}: developer path`)
  if (openAiLookingTokenPattern.test(content)) suspicious.push(`${file}: OpenAI-looking token`)
  if (content.includes(launcherBinaryName)) suspicious.push(`${file}: tracked launcher binary reference`)
}

check('local Markdown links and npm commands resolve', !missingRefs.length, missingRefs.join('; '))
check('no public-release sensitive string patterns found', suspicious.length === 0, suspicious.join('; '))

const failed = checks.filter((item) => !item.ok)
if (failed.length > 0) {
  console.error(JSON.stringify({ ok: false, failed }, null, 2))
  process.exit(1)
}

console.log(JSON.stringify({ ok: true, totalChecks: checks.length }, null, 2))
