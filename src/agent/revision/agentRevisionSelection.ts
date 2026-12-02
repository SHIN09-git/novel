import { inspectSelectedRevision } from '../../services/revision/selectedRevision'
import { revisionFingerprint, type resolveRevisionSource, type revisionVersion } from './agentRevisionModel'

type Candidate = ReturnType<typeof revisionVersion>

export function selectedRevisionDiff({ session, request, version }: Candidate, sourceBody: string, sourceJobId: string | null) {
  if (!request.selectionPlan) throw new Error('该修订没有严格选区，不能读取选区差异。')
  const changes = inspectSelectedRevision(request.selectionPlan, sourceBody, version.body, version.selectionEditLengths)
  const versionHash = revisionFingerprint(version)
  // Hash the verified originals, not the redacted strings shown to the caller.
  const selectionDiffHash = revisionFingerprint({
    projectId: session.projectId, chapterId: session.chapterId, sourceDraftId: session.sourceDraftId, sourceJobId,
    requestHash: revisionFingerprint(request), versionHash, changes
  })
  return { projectId: session.projectId, versionId: version.id, versionHash, changes, selectionDiffHash }
}

export function requireSelectionDiff(
  candidate: Candidate, source: ReturnType<typeof resolveRevisionSource>, expected: unknown
) {
  if (!candidate.request.selectionPlan) {
    if (candidate.version.selectionEditLengths !== undefined) throw new Error('严格修订候选缺少原始选区，不能作出决定。')
    if (expected !== undefined) throw new Error('该修订没有严格选区，不能使用 expectedSelectionDiffHash。')
    return undefined
  }
  if (typeof expected !== 'string' || selectedRevisionDiff(candidate, source.body, source.source.sourceJobId).selectionDiffHash !== expected) {
    throw new Error('请先用 agent.getRevisionSelectionDiff 核对当前选区差异，并提供对应的 expectedSelectionDiffHash。')
  }
  return expected
}

export function assertFormalSelectionMode({ request, session }: Candidate, mode?: unknown): void {
  if (!request.selectionPlan) return
  if (session.sourceDraftId) throw new Error('严格选区的草稿修订只能用 agent.applyRevisionToDraft 应用，再按草稿流程审稿和采纳。')
  if (mode === 'surgical_errata' && request.selectionPlan.ranges.length !== 1) {
    throw new Error('多选区修订必须使用 full 全章审稿；surgical_errata 仅适用于一处短勘误。')
  }
}
