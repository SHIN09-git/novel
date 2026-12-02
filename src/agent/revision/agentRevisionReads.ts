import type { AppData, RevisionRequest } from '../../shared/types'
import { redactSensitiveText } from '../../shared/errorUtils'
import { draftContentHash } from '../../services/DraftDiagnosticBindingService'
import { selectionLayout } from '../../services/revision/selectedRevision'
import { compact } from '../agentReadableText'
import { findProjectId, readOptions, requiredString } from '../tools/agentToolArguments'
import { checkKnownAgentSource, checkRevisionFields, checkVersionSource, resolveRevisionSource, revisionCommonFields, revisionFingerprint, revisionVersion, type RevisionSource } from './agentRevisionModel'
import { selectedRevisionDiff } from './agentRevisionSelection'

function requestView(request: RevisionRequest, full: boolean, text: (value: string) => string) {
  const { selectionPlan, targetRange, instruction, ...metadata } = request
  const base = { ...metadata, instruction: text(instruction) }
  if (!selectionPlan) return { ...base, targetRange: text(targetRange) }
  const summary = { ...base, selectionCount: selectionPlan.ranges.length }
  if (!full) return summary
  return { ...summary, targetRange: text(targetRange), selectionPlan: { sourceHash: selectionPlan.sourceHash,
    ranges: selectionPlan.ranges.map(range => ({ start: range.start, text: text(range.text), keep: range.keep.map(text),
      ...(range.instruction !== undefined ? { instruction: text(range.instruction) } : {}) })) } }
}

export function readRevisionVersion(data: AppData, projectId: string, id: string, args: Record<string, unknown> = {}) {
  const { version, session, request } = revisionVersion(data, projectId, id)
  const options = readOptions(args)
  const text = (value: string) => {
    const safe = redactSensitiveText(value, [data.settings.apiKey])
    return options.detail === 'full' ? safe.slice(0, options.maxChars) : compact(safe, options.maxChars ?? 320)
  }
  let currentSource: RevisionSource | null = null
  let sourceError: string | null = null
  try {
    const resolved = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
    currentSource = resolved.source
    if (request.selectionPlan) selectionLayout(request.selectionPlan, resolved.body)
  } catch (error) {
    sourceError = redactSensitiveText(error instanceof Error ? error.message : String(error), [data.settings.apiKey])
  }
  const { body, selectionEditLengths, ...versionMetadata } = version
  const versionHash = revisionFingerprint(version)
  return {
    projectId, session, request: requestView(request, options.detail === 'full', text),
    version: { ...versionMetadata, ...(version.actorTag ? { actorTag: redactSensitiveText(version.actorTag, [data.settings.apiKey]) } : {}),
      ...(options.detail === 'full' && selectionEditLengths ? { selectionEditLengths } : {}),
      ...(!request.selectionPlan || options.detail === 'full' ? { body: text(body) } : {}),
      title: text(version.title), changedSummary: text(version.changedSummary),
      risks: text(version.risks), preservedFacts: text(version.preservedFacts) },
    versionHash, requestHash: revisionFingerprint(request), currentSource, sourceError,
    ...(request.selectionPlan ? { readDiff: { tool: 'agent.getRevisionSelectionDiff',
      arguments: { projectId, versionId: version.id, expectedVersionHash: versionHash } } } : {}),
    stale: sourceError !== null || !currentSource || version.sourceContentHash !== currentSource.sourceContentHash ||
      (currentSource.sourceChapterContentHash !== null && version.sourceChapterContentHash !== currentSource.sourceChapterContentHash),
    bodyCharCount: version.body.length,
    revisionCommitId: data.revisionCommitBundles.find((bundle) => bundle.projectId === projectId && bundle.revisionVersionId === version.id)?.revisionCommitId ?? null,
    formalCommit: data.revisionCommitBundles.some((bundle) => bundle.projectId === projectId && bundle.revisionVersionId === version.id)
  }
}

function readRevisionSelectionDiff(data: AppData, projectId: string, args: Record<string, unknown>) {
  const candidate = revisionVersion(data, projectId, requiredString(args, 'versionId'))
  const { version, session } = candidate
  const versionHash = revisionFingerprint(version)
  if (args.expectedVersionHash !== undefined && requiredString(args, 'expectedVersionHash') !== versionHash) {
    throw new Error('修订版本已变化，请用 agent.getRevisionVersion 重新读取。')
  }
  const commit = !session.sourceDraftId ? data.revisionCommitBundles.find(bundle => bundle.projectId === projectId &&
    bundle.chapterId === session.chapterId && bundle.revisionSessionId === session.id && bundle.revisionVersionId === version.id) : undefined
  let body: string, sourceJobId: string | null = null
  if (commit?.beforeText !== undefined) {
    if (commit.afterText !== version.body || draftContentHash(commit.beforeText) !== version.sourceContentHash) {
      throw new Error('提交记录与选区候选不匹配，无法读取历史差异。')
    }
    body = commit.beforeText
  } else {
    const resolved = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
    checkVersionSource(version, resolved)
    checkKnownAgentSource(data, resolved.source, 'version', version.id, versionHash)
    body = resolved.body
    sourceJobId = resolved.source.sourceJobId
  }
  const diff = selectedRevisionDiff(candidate, body, sourceJobId)
  const safe = (value: string) => redactSensitiveText(value, [data.settings.apiKey])
  return { ...diff, changes: diff.changes.map(({ start, before, after, keep }) =>
    ({ start, before: safe(before), after: safe(after), keep: keep.map(safe) })) }
}

export function handleRevisionRead(name: string, args: Record<string, unknown>, data: AppData) {
  if (name === 'agent.getRevisionSelectionDiff') {
    checkRevisionFields(args, [...revisionCommonFields, 'versionId', 'expectedVersionHash'])
    return { handled: true, payload: readRevisionSelectionDiff(data, findProjectId(data, args), args) }
  }
  if (name !== 'agent.getRevisionSessions' && name !== 'agent.getRevisionVersion') return { handled: false }
  checkRevisionFields(args, [...revisionCommonFields, 'detail', 'maxChars', ...(name === 'agent.getRevisionVersion' ? ['versionId'] : ['chapterId', 'draftId'])])
  const projectId = findProjectId(data, args)
  const options = readOptions(args)
  if (name === 'agent.getRevisionVersion') return { handled: true, payload: readRevisionVersion(data, projectId, requiredString(args, 'versionId'), args) }
  const chapterId = args.chapterId === undefined ? undefined : requiredString(args, 'chapterId')
  const draftId = args.draftId === undefined ? undefined : requiredString(args, 'draftId')
  if (chapterId && !data.chapters.some((chapter) => chapter.id === chapterId && chapter.projectId === projectId)) throw new Error('Chapter not in project.')
  if (draftId && !data.generatedChapterDrafts.some((draft) => draft.id === draftId && draft.projectId === projectId)) throw new Error('Draft not in project.')
  const sourceDraft = draftId ? data.generatedChapterDrafts.find((draft) => draft.id === draftId)! : null
  if (chapterId && sourceDraft && sourceDraft.chapterId !== chapterId) throw new Error('Draft and chapter filters refer to different revision sources.')
  const currentSource = chapterId || draftId
    ? resolveRevisionSource(data, projectId, sourceDraft?.chapterId ?? chapterId ?? '', draftId ?? null).source : null
  const sessions = data.revisionSessions.filter((session) => session.projectId === projectId &&
    (!chapterId || session.chapterId === chapterId) && (!draftId || session.sourceDraftId === draftId))
  return { handled: true, payload: { projectId, currentSource, sessions: sessions.map((session) => ({
    ...session,
    requests: data.revisionRequests.filter((request) => request.sessionId === session.id).map((request) => ({
      ...requestView(request, options.detail === 'full', value => {
        const safe = redactSensitiveText(value, [data.settings.apiKey])
        const limit = request.selectionPlan ? options.maxChars : undefined
        return options.detail === 'full' ? safe.slice(0, limit) : compact(safe, limit ?? 320)
      }), requestHash: revisionFingerprint(request)
    })),
    versions: data.revisionVersions.filter((version) => version.sessionId === session.id).map((version) => {
      const view = readRevisionVersion(data, projectId, version.id, args)
      if (!view.readDiff || options.detail === 'full') return view
      const { request: _request, session: _session, ...entry } = view
      return entry
    })
  })) } }
}
