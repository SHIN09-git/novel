import type { AppData, ChapterAcceptanceReview, ConsistencyReviewReport, EditorialVerdict, GeneratedChapterDraft, QualityGateReport } from '../shared/types'
import { AuthorDecisionPolicyService } from './AuthorDecisionPolicyService'
import { ChapterTaskContractService } from './ChapterTaskContractService'
import { draftContentHash, latestConsistencyReportsForDraft, latestQualityReportForDraft } from './DraftDiagnosticBindingService'
import { qualityGateEffectivelyPassed } from '../shared/qualityGatePolicy'
import { assertHardCanonCanCommit, currentHardCanonAudit, hardCanonReceipt } from './HardCanonPreflight'
import { withCurrentHardCanonAudit } from './qualityGate/hardCanonQuality'

export function hasCompleteChapterReview(report: QualityGateReport | null, verdict: EditorialVerdict | null, editorialRequired: boolean): boolean {
  return Boolean(report && (!editorialRequired || (verdict && verdict.status !== 'incomplete' && verdict.sourceRefs.qualityGateReportId === report.id)))
}

export function hasPassingSelectedDraftReview(complete: boolean, gate: QualityGateReport | null, verdict: EditorialVerdict | null,
  consistency?: ConsistencyReviewReport | null): boolean {
  return Boolean(complete && gate && qualityGateEffectivelyPassed(gate) && !gate.issues.some(i => i.type === 'manual_review_required') &&
    verdict?.status !== 'blocked' && consistency && consistency.severitySummary !== 'high' && !consistency.issues.some(i => i.severity === 'high'))
}

export function prepareDraftCommitReview(input: {
  appData: AppData; targetChapterOrder: number; acceptanceMode?: ChapterAcceptanceReview['mode']
  requireEditorialVerdict?: boolean; reviewedLengthOverflowNotice?: string | null
}, draft: GeneratedChapterDraft): ChapterAcceptanceReview | undefined {
  const mode = input.acceptanceMode ?? (draft.selectedRevisionVersionId ? 'reviewed' : undefined)
  const review = mode === undefined ? undefined : buildChapterAcceptanceReview(input.appData, draft, mode, input.requireEditorialVerdict)
  if (!review) assertHardCanonCanCommit(currentHardCanonAudit(input.appData, {
    projectId: draft.projectId, chapterOrder: input.targetChapterOrder, chapterId: draft.chapterId, body: draft.body
  }))
  if (review?.lengthOverflowNotice !== (input.reviewedLengthOverflowNotice ?? undefined)) {
    throw new Error(`${review?.lengthOverflowNotice ?? '正文篇幅已变化。'}请核对当前正文与篇幅要求后重新确认采纳。`)
  }
  return review
}

export function buildChapterAcceptanceReview(
  data: AppData,
  draft: GeneratedChapterDraft,
  mode: ChapterAcceptanceReview['mode'],
  requireEditorialVerdict = false
): ChapterAcceptanceReview {
  if (mode !== 'reviewed' && mode !== 'unreviewed') throw new Error('未知的草稿采纳方式。')
  const job = data.chapterGenerationJobs.find((item) => item.id === draft.jobId && item.projectId === draft.projectId)
  const canon = job ? currentHardCanonAudit(data, { projectId: draft.projectId, chapterOrder: job.targetChapterOrder,
    chapterId: draft.chapterId, body: draft.body }) : null
  assertHardCanonCanCommit(canon)
  const editorialRequired = requireEditorialVerdict || Boolean(job?.pipelineRecipe)
  const report = latestQualityReportForDraft(data.qualityGateReports.filter((item) =>
    item.projectId === draft.projectId && item.jobId === draft.jobId), draft)
  const verdict = AuthorDecisionPolicyService.latestEditorialVerdictForDraft(data.editorialVerdicts ?? [], draft)
  const complete = hasCompleteChapterReview(report, verdict, editorialRequired)
  const currentGate = report && withCurrentHardCanonAudit(report, canon)
  if (draft.selectedRevisionVersionId) {
    const consistency = latestConsistencyReportsForDraft(data.consistencyReviewReports.filter(r =>
      r.projectId === draft.projectId && r.jobId === draft.jobId), draft)[0]
    if (mode !== 'reviewed' || !hasPassingSelectedDraftReview(complete, currentGate, verdict, consistency)) {
      throw new Error('局部修过的草稿须先通过当前正文的一致性审稿和质量门禁，不能直接采纳。')
    }
  }
  if (mode === 'reviewed' && !complete) {
    throw new Error('当前正文尚未完成审稿。请重新检查，或明确选择“未完成审稿，直接采纳”。')
  }
  if (mode === 'unreviewed' && complete) {
    throw new Error('当前正文已有完整审稿，请查看结论后使用正常采纳。')
  }
  const lengthOverflowNotice = ChapterTaskContractService.lengthOverflowNotice({ body: draft.body, chapterTask: job?.chapterTaskSnapshot })
  return {
    mode,
    ...(canon ? { hardCanonCheck: hardCanonReceipt(canon) } : {}),
    ...(lengthOverflowNotice ? { lengthOverflowNotice } : {}),
    draftContentHash: draftContentHash(draft.body),
    editorialRequired,
    qualityGateReportId: report?.id ?? null,
    editorialVerdictId: verdict?.id ?? null,
    qualityStatus: AuthorDecisionPolicyService.assessQualityGate(currentGate).status,
    editorialStatus: verdict?.status ?? 'not_available'
  }
}
