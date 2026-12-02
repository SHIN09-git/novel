import type { AgentActionPreview, AppData, Chapter, RevisionCommitBundle } from '../../shared/types'
import { draftContentHash } from '../../services/DraftDiagnosticBindingService'
import { AgentAuthorizationService } from '../../main/services/AgentAuthorizationService'
import { applyRevisionCommitBundleToAppData, buildRevisionCommitBundle, validateRevisionCommitBundle } from '../../services/RevisionCommitBundleService'
import { AgentCommitService } from '../AgentCommitService'
import { withAgentActionAcknowledgement } from '../agentAcknowledgedAction'
import { saveAgentRevisionCommitBundle, saveAgentRuntimeData, type AgentRuntimeData } from '../AgentRuntime'
import { findProjectId, requiredString } from '../tools/agentToolArguments'
import { assertRevisionBatchTarget, firstPendingRunTarget } from '../agentBatchWriteback'
import { requirePassingRevisionReview } from './agentRevisionReviewEvidence'
import { assertFormalSelectionMode, requireSelectionDiff } from './agentRevisionSelection'
import { summaryErratum } from './surgicalErrata'
import {
  assertRevisionWritable, checkKnownAgentSource, checkRevisionFields, checkSourceHashes, checkVersionSource, commandIdentity,
  recordRevisionOperation, replayRevisionOperation, resolveRevisionSource, revisionAudit, revisionCommonFields,
  revisionEvidence, revisionFingerprint, revisionHashFields, revisionRun, revisionVersion, revisionWriteFields,
  type RevisionAudit
} from './agentRevisionModel'

type CommitAudit = RevisionAudit & { selectionDiffHash?: string }
type Candidate = ReturnType<typeof revisionVersion>

function previewOutput(preview: AgentActionPreview) {
  const binding: CommitAudit = revisionAudit(preview.evidence)
  return { preview, binding, previewHash: revisionFingerprint(binding), formalCommit: preview.status === 'applied' }
}

function buildPreviewBundle(data: AppData, preview: AgentActionPreview, audit: RevisionAudit) {
  const bundle = buildRevisionCommitBundle({
    appData: data, projectId: preview.projectId, chapterId: audit.source.chapterId,
    revisionCommitId: `agent-revision-commit-${preview.id}`, newChapterVersionId: `agent-revision-chapter-version-${preview.id}`,
    revisionSessionId: audit.sessionId, revisionVersionId: audit.versionId, revisedAt: preview.createdAt,
    revisedBy: 'agent', actor: { kind: 'agent', agentRunId: preview.agentRunId, actionPreviewId: preview.id },
    revisionReason: preview.reason,
    revisionNote: `Agent ${preview.agentRunId}; preview ${preview.id}; binding ${revisionFingerprint(audit)}. No human approval claimed.`
  })
  if (audit.summaryEdit && bundle.chapter.summary !== audit.summaryEdit.before) throw new Error('章摘要在预览后已变化，请重新预览。')
  return { ...bundle, ...(audit.summaryEdit ? { chapter: { ...bundle.chapter, summary: audit.summaryEdit.after } } : {}),
    ...(audit.qualityGateReportId ? { qualityGateReportId: audit.qualityGateReportId,
    consistencyReviewReportId: audit.consistencyReviewReportId } : {}) }
}

function validateCommitSource(data: AppData, candidate: Candidate, resolved: ReturnType<typeof resolveRevisionSource>, expectedDiff: unknown) {
  const { version, session } = candidate
  if (session.status !== 'active' || !['pending', 'draft'].includes(version.status)) throw new Error('Revision candidate/session is no longer active.')
  assertFormalSelectionMode(candidate)
  assertRevisionWritable(resolved)
  checkVersionSource(version, resolved)
  checkKnownAgentSource(data, resolved.source, 'version', version.id, revisionFingerprint(version))
  if (!resolved.chapter) throw new Error('An unlinked draft can hold candidates but needs a chapter before formal revision commit.')
  return { chapter: resolved.chapter, candidate, selectionDiffHash: requireSelectionDiff(candidate, resolved, expectedDiff) }
}

function validateCurrentPreview(data: AppData, preview: AgentActionPreview, audit: CommitAudit) {
  const candidate = revisionVersion(data, preview.projectId, audit.versionId!)
  const { session, request, version } = candidate
  if (session.id !== audit.sessionId || request.id !== audit.requestId || revisionFingerprint(request) !== audit.requestHash ||
    revisionFingerprint(version) !== audit.versionHash) throw new Error('Revision preview candidate or request changed.')
  const resolved = resolveRevisionSource(data, preview.projectId, session.chapterId, session.sourceDraftId)
  if (revisionFingerprint(resolved.source) !== revisionFingerprint(audit.source)) throw new Error('Revision preview source binding changed.')
  return validateCommitSource(data, candidate, resolved, audit.selectionDiffHash)
}

function requireCommitReview(data: AppData, runId: string, chapter: Chapter, candidate: Candidate, reportId?: string) {
  const review = requirePassingRevisionReview(data, runId, chapter, candidate.version, reportId)
  if (candidate.request.selectionPlan) {
    const quality = data.qualityGateReports.find(item => item.id === review.qualityGateReportId)
    assertFormalSelectionMode(candidate, quality?.revisionReview?.mode)
    const consistency = data.consistencyReviewReports.find(item => item.id === review.consistencyReviewReportId &&
      item.jobId === runId && item.projectId === chapter.projectId && item.chapterId === chapter.id)
    if (!consistency || consistency.severitySummary === 'high' || consistency.issues.some(issue => issue.severity === 'high')) {
      throw new Error('严格选区修订未通过当前一致性审稿，请核对报告并重审。')
    }
  }
  return review
}

export async function previewAgentRevisionCommit(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionWriteFields, ...revisionHashFields, 'versionId', 'expectedVersionHash', 'expectedSelectionDiffHash', 'expectedQualityGateReportId', 'updateSummaryIfAffected'])
  if (args.updateSummaryIfAffected !== undefined && typeof args.updateSummaryIfAffected !== 'boolean') throw new Error('updateSummaryIfAffected 必须为布尔值。')
  const projectId = findProjectId(data, args)
  const identity = commandIdentity(args, 'preview_revision_commit', projectId)
  const prior = replayRevisionOperation(data, projectId, identity)
  const previewId = `${identity.id}-preview`
  if (prior) {
    const existing = data.agentActionPreviews.find((item) => item.id === previewId && item.projectId === projectId && item.agentRunId === identity.agentRunId)
    if (!existing || revisionFingerprint(revisionAudit(existing.evidence)) !== revisionFingerprint(prior)) throw new Error('Revision preview is missing or was modified.')
    return { ...previewOutput(existing), replayed: true }
  }
  if (data.agentActionPreviews.some((item) => item.id === previewId)) throw new Error('Revision preview ID collision.')
  const candidate = revisionVersion(data, projectId, requiredString(args, 'versionId'))
  const { version, session, request } = candidate
  if (requiredString(args, 'expectedVersionHash') !== revisionFingerprint(version)) throw new Error('Revision candidate changed before preview.')
  const source = resolveRevisionSource(data, projectId, session.chapterId, session.sourceDraftId)
  checkSourceHashes(source.source, args)
  const { chapter, selectionDiffHash } = validateCommitSource(data, candidate, source, args.expectedSelectionDiffHash)
  const run = revisionRun(data, projectId, identity.agentRunId)
  assertRevisionBatchTarget(data, run, session.chapterId)
  const requiresReview = Boolean(request.selectionPlan) || run.mode === 'book_revision' || Boolean(runtime.storagePath &&
    await new AgentAuthorizationService(runtime.userDataPath).requiresReviewedCommits(runtime.storagePath, projectId))
  const reviewId = args.expectedQualityGateReportId === undefined ? undefined : requiredString(args, 'expectedQualityGateReportId')
  const review = requiresReview || reviewId ? requireCommitReview(data, run.id, chapter, candidate, reviewId) : undefined
  if (args.updateSummaryIfAffected && (!review || !data.qualityGateReports.some(r =>
    r.id === reviewId && r.revisionReview?.mode === 'surgical_errata'))) throw new Error('仅已通过局部勘误审稿的候选可同步章摘要。')
  const summaryEdit = args.updateSummaryIfAffected ? summaryErratum(chapter.body, version.body, chapter.summary) : null
  const audit: CommitAudit = {
    schemaVersion: 1, actor: { kind: 'agent', agentRunId: identity.agentRunId }, operation: 'preview_revision_commit',
    commandHash: identity.hash, source: source.source, sessionId: session.id, requestId: request.id,
    requestHash: revisionFingerprint(request), versionId: version.id, versionHash: revisionFingerprint(version), candidateContentHash: draftContentHash(version.body),
    ...(selectionDiffHash ? { selectionDiffHash } : {}), ...(review ?? {}), ...(summaryEdit ? { summaryEdit } : {})
  }
  const timestamp = new Date().toISOString()
  const preview: AgentActionPreview = {
    id: previewId, agentRunId: identity.agentRunId, projectId, chapterId: session.chapterId || null,
    jobId: source.draft?.jobId ?? null, actionType: 'revision_commit', status: 'pending',
    summary: args.updateSummaryIfAffected ? (summaryEdit ? '提交正文，并同步预览中明确匹配的章摘要原句。' : '提交正文；章摘要没有唯一匹配的原句，保持原样。') :
      request.selectionPlan ? `提交已核对的 ${request.selectionPlan.ranges.length} 个选区中的改动，保留锁定文字和选区外正文。` :
      'Replace the bound chapter body with this revision candidate; no canon or memory changes.',
    riskLevel: 'medium', diffSummary: [`Body: ${chapter.body.length} -> ${version.body.length} characters.`,
      ...(version.responseScope === 'broader_than_requested' ? ['AI response is broader than the requested selection; explicit whole-chapter acknowledgement required.'] : [])],
    affectedIds: [session.id, request.id, version.id, session.chapterId, session.sourceDraftId ?? ''].filter(Boolean),
    requiresHumanApproval: false, recommendation: 'revise', reason: requiredString(args, 'reason'),
    evidence: revisionEvidence(audit), createdAt: timestamp, updatedAt: timestamp, schemaVersion: 1
  }
  const next = recordRevisionOperation({ ...data, agentActionPreviews: [...data.agentActionPreviews, preview] }, identity.id, audit, preview.reason)
  validateRevisionCommitBundle(buildPreviewBundle(next, preview, audit), next)
  const saved = await saveAgentRuntimeData(next, runtime)
  return { ...previewOutput(preview), saved, replayed: false }
}

function assertPersistedBundle(bundle: RevisionCommitBundle, preview: AgentActionPreview, audit: RevisionAudit) {
  if (bundle.revisionCommitId !== `agent-revision-commit-${preview.id}` || bundle.projectId !== preview.projectId ||
    bundle.chapterId !== audit.source.chapterId || bundle.revisionSessionId !== audit.sessionId || bundle.revisionVersionId !== audit.versionId ||
    bundle.revisedBy !== 'agent' || bundle.actor?.kind !== 'agent' || bundle.actor.agentRunId !== preview.agentRunId ||
    bundle.qualityGateReportId !== audit.qualityGateReportId || bundle.consistencyReviewReportId !== audit.consistencyReviewReportId ||
    bundle.actor.actionPreviewId !== preview.id || (audit.summaryEdit && bundle.chapter.summary !== audit.summaryEdit.after) ||
    draftContentHash(bundle.beforeText ?? '') !== audit.source.sourceChapterContentHash ||
    draftContentHash(bundle.afterText) !== audit.candidateContentHash || !bundle.revisionNote?.includes(`binding ${revisionFingerprint(audit)}.`)) {
    throw new Error('Persisted revision commit does not match the approved Agent preview.')
  }
}

export async function applyApprovedAgentRevisionCommit(data: AppData, args: Record<string, unknown>, runtime: AgentRuntimeData) {
  checkRevisionFields(args, [...revisionCommonFields, 'agentRunId', 'previewId', 'expectedPreviewHash', 'confirm', 'acceptBroaderResponse'])
  const projectId = findProjectId(data, args)
  if (args.acceptBroaderResponse !== undefined && typeof args.acceptBroaderResponse !== 'boolean') throw new Error('acceptBroaderResponse must be a boolean.')
  const agentRunId = requiredString(args, 'agentRunId')
  const run = revisionRun(data, projectId, agentRunId)
  const preview = data.agentActionPreviews.find((item) => item.id === requiredString(args, 'previewId') && item.projectId === projectId && item.agentRunId === agentRunId)
  if (!preview || preview.actionType !== 'revision_commit' || preview.status === 'dismissed' || preview.recommendation !== 'revise') throw new Error('Revision preview is unavailable for this Agent/project.')
  const audit: CommitAudit = revisionAudit(preview.evidence)
  if (audit.actor.agentRunId !== agentRunId || audit.source.projectId !== projectId || audit.source.chapterId !== preview.chapterId || audit.operation !== 'preview_revision_commit') {
    throw new Error('Revision preview scope binding is invalid.')
  }
  if (requiredString(args, 'expectedPreviewHash') !== revisionFingerprint(audit)) {
    throw new Error('Confirm the exact revision preview hash. This is an Agent acknowledgement, not human approval.')
  }
  const committed = data.revisionCommitBundles.find((bundle) => bundle.revisionCommitId === `agent-revision-commit-${preview.id}`)
  let strictSelection = false
  if (committed) {
    assertPersistedBundle(committed, preview, audit)
    if (preview.status === 'applied') {
      return { preview, revisionCommitId: committed.revisionCommitId, replayed: true, formalCommit: true }
    }
  } else {
    if (preview.status === 'applied') throw new Error('Applied revision preview is missing its commit.')
    const { candidate } = validateCurrentPreview(data, preview, audit)
    strictSelection = Boolean(candidate.request.selectionPlan)
    assertRevisionBatchTarget(data, run, audit.source.chapterId)
    const { version } = candidate
    if (version.responseScope === 'broader_than_requested' && args.acceptBroaderResponse !== true) throw new Error('Explicitly acknowledge the broader whole-chapter response.')
  }
  return withAgentActionAcknowledgement({ runtime, projectId,
    chapterOrder: data.chapters.find((item) => item.id === audit.source.chapterId && item.projectId === projectId)?.order,
    action: 'apply_revision', confirmed: args.confirm === true,
    requiresGrant: preview.requiresHumanApproval || run.mode === 'book_revision' || Boolean(audit.qualityGateReportId)
  }, async (grant, reviewedCommitsRequired) => {
  if (!committed && (strictSelection || reviewedCommitsRequired || run.mode === 'book_revision' || audit.qualityGateReportId)) {
    const { chapter, candidate } = validateCurrentPreview(data, preview, audit)
    const checked = requireCommitReview(data, run.id, chapter, candidate, audit.qualityGateReportId)
    if (checked.consistencyReviewReportId !== audit.consistencyReviewReportId) throw new Error('一致性审稿记录已变化，请刷新预览。')
  }
  const bundle = committed ?? buildPreviewBundle(data, preview, audit)
  if (!committed && grant && bundle.actor) bundle.actor = { ...bundle.actor, authorizationGrantId: grant.id }
  const applied = AgentCommitService.applyRevisionCommitBundleForAgent({ appData: data, preview, bundle, confirm: Boolean(grant) })
  applied.decision.id = `agent-revision-applied-${preview.id}`
  applied.decision.evidence = [...revisionEvidence(audit), 'acknowledgedBy=agent', `previewHash=${revisionFingerprint(audit)}`, `revisionCommitId=${bundle.revisionCommitId}`]
  // Use one stable decision for crash recovery instead of adding a second history entry.
  const batchNext = run.mode === 'book_revision' ? firstPendingRunTarget(applied.appData, run) : null
  applied.appData.agentRuns = applied.appData.agentRuns.map((item) => item.id === run.id ? {
    ...item, decisions: [...run.decisions.filter((decision) => decision.id !== applied.decision.id), applied.decision],
    ...(run.mode === 'book_revision' ? {
      status: batchNext ? 'paused' as const : 'completed' as const,
      completedAt: batchNext ? null : applied.decision.createdAt,
      summary: batchNext ? `已提交第 ${bundle.chapter.order} 章修订；下一章：第 ${batchNext.chapterOrder} 章。` : '本批修订已逐章审稿并提交。'
    } : {})
  } : item)
  const commitSave = await saveAgentRevisionCommitBundle(bundle, runtime)
  runtime.data = applyRevisionCommitBundleToAppData(data, bundle)
  const metadataSave = await saveAgentRuntimeData(applied.appData, runtime)
  return { preview: applied.preview, decision: applied.decision, revisionCommitId: bundle.revisionCommitId,
    commitSave, metadataSave, replayed: Boolean(committed), formalCommit: true }
  })
}
