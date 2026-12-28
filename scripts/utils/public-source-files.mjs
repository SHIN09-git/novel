import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './repo-root.mjs'

const excluded = new Set(['node_modules', '.git', 'out', 'tmp', '.npm-cache', '.electron-builder-cache', 'dist', 'dist-launcher', 'release', 'release-fixed', 'releases'])

export const isGuideFile = path => /\.(?:md|mdc|markdown|cursorrules)$/i.test(path)

function archiveFiles(prefix = '') {
  return readdirSync(join(repoRoot, prefix), { withFileTypes: true }).flatMap(entry => {
    if (!prefix && excluded.has(entry.name)) return []
    const path = prefix + entry.name
    if (entry.isDirectory()) return archiveFiles(path + '/')
    return entry.isFile() ? [path] : []
  })
}

// Include new source and explicitly tracked ignored files, but not a local library.
export function publicSourceFiles() {
  if (!existsSync(join(repoRoot, '.git'))) return archiveFiles()
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: repoRoot, encoding: 'utf8'
  }).split('\0').filter(path => path && existsSync(join(repoRoot, path)))
}
