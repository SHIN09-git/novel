import type { AppData, RevisionRequest, RevisionVersion } from '../../shared/types'
import { readActorTag } from '../../shared/agentActorTag'
import { selectRevisionSession, createRevisionSourceSnapshot } from '../../renderer/src/views/revision/revisionSessionModel'
import { revisionTypeOptions } from '../../renderer/src/views/revision/revisionTypeCatalog'
import { findRewriteRange } from '../../renderer/src/components/aiRewriteResultModel'
import { buildSelectedRevisionPlan } from '../../services/revision/selectedRevision'
import { findProjectId, requiredString } from '../tools/agentToolArguments'
import { saveAgentRuntimeData, type AgentRuntimeData } from '../AgentRuntime'
import { assertRevisionBatchTarget } from '../agentBatchWriteback'
import { readRevisionVersion } from './agentRevisionReads'
import { requireSelectionDiff } from './agentRevisionSelection'
import {
  assertRevisionWritable, checkKnownAgentSource, checkRevisionFields, checkSourceHashes, checkVersionSource, commandIdentity,
  rawRevisionText, recordRevisionOperation, replayRevisionOperation, resolveRevisionSource,
  revisionFingerprint, revisionHashFields, revisionRun, revisionSession, revisionVersion, revisionWriteFields,
  type RevisionAudit
} from './agentRevisionModel'

export async function createAgentRevisionRequest(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionWriteFields, ...revisionHashFields, 'chapterId', 'draftId', 'sessionId', 'type', 'instruction', 'targetRange', 'selections'])
  const projectId = findProjectId(data, args)
  const identity = commandIdentity(args, 'create_revision_request', projectId)
  const prior = replayRevisionOperation(data, projectId, identity)
  if (prior) return { sessionId: prior.sessionId, requestId: prior.requestId, requestHash: prior.requestHash, source: prior.source, replayed: true }
  const draftId = args.draftId === undefined ? null : requiredString(args, 'draftId')
  const draft = draftId ? data.generatedChapterDrafts.find((item) => item.id === draftId && item.projectId === projectId) : null
  const chapterId = args.chapterId === undefined ? draft?.chapterId ?? '' : requiredString(args, 'chapterId')
  const resolved = resolveRevisionSource(data, projectId, chapterId, draftId)
  assertRevisionWritable(resolved)
  assertRevisionBatchTarget(data, revisionRun(data, projectId, identity.agentRunId), chapterId, 'prepare')
  checkSourceHashes(resolved.source, args)
  const type = args.type === undefined ? 'custom' : requiredString(args, 'type')
  const selectedType = revisionTypeOptions.find((item) => item.value === type)
  if (!selectedType) throw new Error('Unsupported revision type.')
  const instruction = rawRevisionText(args, 'instruction')
  if (args.targetRange !== undefined && args.selections !== undefined) throw new Error('targetRange 和 selections 不能同时使用。')
  const selectionPlan = args.selections === undefined ? undefined : buildSelectedRevisionPlan(resolved.body, args.selections)
  const targetRange = args.targetRange === undefined ? '' : rawRevisionText(args, 'targetRange')
  if (targetRange && !findRewriteRange(resolved.body, targetRange)) throw new Error('Local revision target must match the source exactly once.')
  const timestamp = new Date().toISOString()
  const snapshot = createRevisionSourceSnapshot({ ...resolved.source, sourceBody: resolved.body, sourceChapterBody: resolved.chapter?.body })
  const selection = selectRevisionSession(data.revisionSessions, snapshot, timestamp, () => `${identity.id}-session`)
  if (args.sessionId === undefined && !selection.reusedSession && data.revisionSessions.some((item) => item.id === selection.session.id)) {
    throw new Error('Revision session ID collision.')
  }
  const session = args.sessionId === undefined ? selection.session : revisionSession(data, projectId, requiredString(args, 'sessionId'))
  if (session.status !== 'active' || session.chapterId !== chapterId || session.sourceDraftId !== draftId) throw new Error('RevisionSession source is different or no longer active.')
  const request: RevisionRequest = {
    id: `${identity.id}-request`, sessionId: session.id, type: selectedType.value, instruction, targetRange,
    ...(selectionPlan ? { selectionPlan } : {}), sourceDraftContentHash: resolved.source.sourceContentHash, createdAt: timestamp
  }
  if (data.revisionRequests.some((item) => item.id === request.id)) throw new Error('Revision request ID collision.')
  const audit: RevisionAudit = {
    schemaVersion: 1, actor: { kind: 'agent', agentRunId: identity.agentRunId }, operation: 'create_revision_request',
    commandHash: identity.hash, source: resolved.source, sessionId: session.id, requestId: request.id, requestHash: revisionFingerprint(request)
  }
  const next = recordRevisionOperation({ ...data,
    revisionSessions: data.revisionSessions.some((item) => item.id === session.id) ? data.revisionSessions : [...data.revisionSessions, session],
    revisionRequests: [...data.revisionRequests, request]
  }, identity.id, audit, requiredString(args, 'reason'))
  const saved = await saveAgentRuntimeData(next, runtime)
  return { sessionId: session.id, requestId: request.id, requestHash: audit.requestHash, source: audit.source, saved, replayed: false, formalCommit: false }
}

export async function createManualAgentRevisionVersion(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionWriteFields, ...revisionHashFields, 'requestId', 'expectedRequestHash', 'body', 'changedSummary', 'actorTag'])
  const actorTag = readActorTag(args.actorTag)
  const projectId = findProjectId(data, args)
  const identity = commandIdentity(actorTag === undefined ? args : { ...args, actorTag }, 'create_manual_revision_version', projectId)
  const prior = replayRevisionOperation(data, projectId, identity)
  if (prior?.versionId) return { ...readRevisionVersion(data, projectId, prior.versionId), replayed: true }
  const request = data.revisionRequests.find((item) => item.id === requiredString(args, 'requestId'))
  if (!request) throw new Error('RevisionRequest not found.')
  const session = revisionSession(data, projectId, request.sessionId)
  assertRevisionBatchTarget(data, revisionRun(data, projectId, identity.agentRunId), session.chapterId, 'prepare')
  if (session.status !== 'active') throw new Error('RevisionSession is no longer active.')
  if (revisionFingerprint(request) !== requiredString(args, 'expectedRequestHash')) throw new Error('Revision request changed.')
  const resolved = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
  assertRevisionWritable(resolved)
  checkSourceHashes(resolved.source, args)
  checkKnownAgentSource(data, resolved.source, 'request', request.id, revisionFingerprint(request))
  if (request.sourceDraftContentHash && request.sourceDraftContentHash !== resolved.source.sourceContentHash) throw new Error('Revision request belongs to an older source.')
  if (request.selectionPlan) throw new Error('局部修订不能用手写整章替代，请用 agent.generateRevisionVersion 重写选区。')
  if (request.targetRange) throw new Error('Manual revision versions replace the full text; create a request without targetRange.')
  const body = rawRevisionText(args, 'body')
  if (body === resolved.body) throw new Error('Manual revision body matches the source.')
  const timestamp = new Date().toISOString()
  const version: RevisionVersion = {
    ...(actorTag ? { actorTag } : {}),
    id: `${identity.id}-version`, sessionId: session.id, requestId: request.id,
    title: `${resolved.draft?.title ?? resolved.chapter?.title ?? 'Revision'} - ${request.type}`,
    body, changedSummary: args.changedSummary === undefined ? '' : rawRevisionText(args, 'changedSummary'), risks: '', preservedFacts: '',
    sourceContentHash: resolved.source.sourceContentHash,
    ...(resolved.source.sourceChapterContentHash !== null ? { sourceChapterContentHash: resolved.source.sourceChapterContentHash } : {}),
    responseScope: 'as_requested', status: 'draft', createdAt: timestamp, updatedAt: timestamp
  }
  if (data.revisionVersions.some((item) => item.id === version.id)) throw new Error('Revision version ID collision.')
  const audit: RevisionAudit = {
    schemaVersion: 1, actor: { kind: 'agent', agentRunId: identity.agentRunId }, operation: 'create_manual_revision_version',
    commandHash: identity.hash, source: resolved.source, sessionId: session.id, requestId: request.id,
    requestHash: revisionFingerprint(request), versionId: version.id, versionHash: revisionFingerprint(version)
  }
  const next = recordRevisionOperation({ ...data, revisionVersions: [...data.revisionVersions, version] }, identity.id, audit, requiredString(args, 'reason'), actorTag)
  const saved = await saveAgentRuntimeData(next, runtime)
  return { ...readRevisionVersion(next, projectId, version.id), saved, replayed: false }
}

export async function editAgentRevisionVersion(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionWriteFields, ...revisionHashFields, 'versionId', 'expectedVersionHash', 'body'])
  const projectId = findProjectId(data, args)
  const identity = commandIdentity(args, 'edit_revision_version', projectId)
  const prior = replayRevisionOperation(data, projectId, identity)
  if (prior?.versionId) return { ...readRevisionVersion(data, projectId, prior.versionId), replayed: true }
  const { version, session, request } = revisionVersion(data, projectId, requiredString(args, 'versionId'))
  if (request.selectionPlan) throw new Error('不能用整章文字覆盖局部修订候选。请按修改意见重新选择原文并生成新候选。')
  assertRevisionBatchTarget(data, revisionRun(data, projectId, identity.agentRunId), session.chapterId, 'prepare')
  if (session.status !== 'active' || !['draft', 'pending'].includes(version.status)) throw new Error('Only active draft/pending revision versions can be edited.')
  if (revisionFingerprint(version) !== requiredString(args, 'expectedVersionHash')) throw new Error('Revision candidate changed before editing.')
  const resolved = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
  assertRevisionWritable(resolved)
  checkVersionSource(version, resolved)
  checkKnownAgentSource(data, resolved.source, 'version', version.id, revisionFingerprint(version))
  checkSourceHashes(resolved.source, args)
  const body = rawRevisionText(args, 'body')
  const timestamp = new Date().toISOString()
  const { actorTag: _parentTag, ...parent } = version
  const nextVersion: RevisionVersion = { ...parent, id: `${identity.id}-version`, body, status: 'draft', createdAt: timestamp, updatedAt: timestamp }
  if (data.revisionVersions.some((item) => item.id === nextVersion.id)) throw new Error('Revision version ID collision.')
  const audit: RevisionAudit = {
    schemaVersion: 1, actor: { kind: 'agent', agentRunId: identity.agentRunId }, operation: 'edit_revision_version',
    commandHash: identity.hash, source: resolved.source, sessionId: session.id, requestId: request.id,
    requestHash: revisionFingerprint(request), parentVersionId: version.id, versionId: nextVersion.id, versionHash: revisionFingerprint(nextVersion)
  }
  const next = recordRevisionOperation({ ...data, revisionVersions: [
    ...data.revisionVersions.map((item) => item.id === version.id ? { ...item, status: 'superseded' as const, updatedAt: timestamp } : item), nextVersion
  ] }, identity.id, audit, requiredString(args, 'reason'))
  const saved = await saveAgentRuntimeData(next, runtime)
  return { ...readRevisionVersion(next, projectId, nextVersion.id), saved, replayed: false }
}

export async function rejectAgentRevisionVersion(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionWriteFields, ...revisionHashFields, 'versionId', 'expectedVersionHash', 'expectedSelectionDiffHash'])
  const projectId = findProjectId(data, args)
  const identity = commandIdentity(args, 'reject_revision_version', projectId)
  const prior = replayRevisionOperation(data, projectId, identity)
  if (prior?.versionId) return { versionId: prior.versionId, status: 'rejected', formalCommit: false, replayed: true }
  const candidate = revisionVersion(data, projectId, requiredString(args, 'versionId'))
  const { session, request, version } = candidate
  const source = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
  assertRevisionWritable(source)
  assertRevisionBatchTarget(data, revisionRun(data, projectId, identity.agentRunId), session.chapterId, 'prepare')
  if (session.status !== 'active' || !['pending', 'draft'].includes(version.status) ||
    revisionFingerprint(version) !== requiredString(args, 'expectedVersionHash')) throw new Error('只能拒绝当前待决定的修订候选。')
  checkSourceHashes(source.source, args)
  checkVersionSource(version, source)
  checkKnownAgentSource(data, source.source, 'version', version.id, revisionFingerprint(version))
  requireSelectionDiff(candidate, source, args.expectedSelectionDiffHash)
  const audit: RevisionAudit = { schemaVersion: 1, actor: { kind: 'agent', agentRunId: identity.agentRunId },
    operation: 'reject_revision_version', commandHash: identity.hash, source: source.source, requestId: request.id,
    requestHash: revisionFingerprint(request), sessionId: session.id, versionId: version.id, versionHash: revisionFingerprint(version) }
  const next = recordRevisionOperation({ ...data, revisionVersions: data.revisionVersions.map(item => item.id === version.id
    ? { ...item, status: 'rejected' as const, updatedAt: new Date().toISOString() } : item) }, identity.id, audit, requiredString(args, 'reason'))
  const saved = await saveAgentRuntimeData(next, runtime)
  return { versionId: version.id, status: 'rejected', formalCommit: false, replayed: false, saved }
}
