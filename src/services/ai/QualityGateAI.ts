import type {
  AIResult,
  Character,
  CharacterStateSuggestion,
  Chapter,
  ChapterDraftResult,
  ChapterPlan,
  ChapterReviewDraft,
  ConsistencyReviewData,
  ConsistencyReviewIssue,
  ConsistencySeverity,
  Foreshadowing,
  ForeshadowingCandidate,
  ForeshadowingExtractionResult,
  ForeshadowingStatusChangeSuggestion,
  ForeshadowingWeight,
  ID,
  NextChapterSuggestions,
  PipelineMode,
  QualityGateReviewScope,
  QualityGateDimensionScores,
  QualityGateIssue,
  RevisionRequestType,
  RevisionResult,
  StageSummary
} from '../../shared/types'
import type { QualityGateEvaluation } from '../QualityGateService'
import { REVIEW_SYSTEM_PROMPT } from './AIPromptTemplates'
import { LESS_AI_TONE_REVIEW_GUIDANCE } from './LessAiToneSkill'
import { ensureQualityGateEvaluation, ensureRevisionCandidate } from './AIResponseNormalizer'
import { validateQualityGateSchema, validateRevisionCandidateSchema } from './AISchemaValidator'
import type { AIJsonClient } from './AIJsonClient'
import { reviewEvidenceContext } from '../qualityGate/reviewEvidenceContext'

export class QualityGateAI {
  constructor(private readonly client: AIJsonClient) {}

  async generateQualityGateReport(
    chapterDraft: ChapterDraftResult,
    context: string,
    chapterPlan: ChapterPlan | null,
    reviewScope: QualityGateReviewScope = {},
    errata?: { start: number; old: string; replacement: string; beforeExcerpt: string; afterExcerpt: string }
  ): Promise<AIResult<QualityGateEvaluation>> {
    const fallback: QualityGateEvaluation = {
      overallScore: 68,
      pass: false,
      dimensions: {
        plotCoherence: 70,
        characterConsistency: 70,
        characterStateConsistency: 70,
        foreshadowingControl: 70,
        chapterContinuity: 70,
        redundancyControl: 70,
        styleMatch: 68,
        pacing: 65,
        emotionalPayoff: 65,
        originality: 68,
        promptCompliance: 70,
        contextRelevanceCompliance: 70
      },
      issues: [
        {
          severity: 'medium',
          type: 'manual_review_required',
          description: '未配置 API Key 或质量门禁未调用模型，本报告为本地保守模板。',
          evidence: '缺少模型级审稿证据。',
          suggestedFix: '人工核对剧情推进、角色一致性、伏笔控制和文风后再接受草稿。'
        }
      ],
      requiredFixes: [],
      optionalSuggestions: ['人工确认草稿没有污染长期设定后再应用章节复盘或记忆更新。']
    }

    const authoritativeOpening =
      reviewScope.targetChapterOrder === 1 && reviewScope.hasAuthoritativeChapterTask === true
    const continuityCheck = authoritativeOpening
      ? 'Opening chapter continuity checks: this is authoritative chapter 1 and there is no previous chapter ending or previous hook. Do not penalize the draft for not continuing either one. Evaluate whether it starts naturally from the authoritative task\'s immediate situation; flag invented prior-chapter events, carried states, pre-existing danger, or hooks not authorized by the task.'
      : 'Chapter continuity checks: first scene must directly continue the previous ending, preserve carried physical/emotional state, not skip unresolved action, not reset character state, and respond to the last hook.'

    const userPrompt = [
      'You are a quality gate reviewer for a long-form novel generation pipeline.',
      'Novel release gate, not a general edit: is this draft safe for human confirmation and memory-update review?',
      '{"overallScore":0,"pass":false,"dimensions":{"plotCoherence":0,"characterConsistency":0,"characterStateConsistency":0,"foreshadowingControl":0,"chapterContinuity":0,"redundancyControl":0,"styleMatch":0,"pacing":0,"emotionalPayoff":0,"originality":0,"promptCompliance":0,"contextRelevanceCompliance":0},"issues":[{"severity":"low","type":"","description":"","evidence":"","suggestedFix":""}],"requiredFixes":[],"optionalSuggestions":[]}',
      'requiredFixes is reserved exclusively for acceptance blockers. Give every high blocker a concrete fix. If requiredFixes contains one or more items, pass must be false.',
      'Medium or low severity non-blocking improvements must not appear in requiredFixes; put them in optionalSuggestions. Style preferences cannot block unless canon, continuity, plan constraints or downstream memory integrity would be violated.',
      'Dimensions 0-100. Fail if score < 50, any issue is high, or if requiredFixes is non-empty. Without a blocker, score < 80 or key dimensions < 70 warrant concrete optionalSuggestions for human review, not a higher pass threshold.',
      ...(errata ? [
        '局部勘误审稿：各项评分和阻断项只针对本次改动造成的退化。没有新增问题的维度不要因旧稿问题扣分。旧问题仅列为 optionalSuggestions。',
        '逐字对照改前、改后，检查否定、数值、身份、在场状态、因果及对前后章和硬规则的影响。引用改动与矛盾证据。不得因改动很小自动通过。',
        '章首、章尾未动，仍要检查改词是否间接破坏衔接；不得把旧摘要当作否决本次勘误的依据。',
        `系统计算的实际差异：${JSON.stringify(errata)}`
      ] : [
      'Judge plot progress, current character/relationship consistency, forbidden reveals, unregistered major canon, style vs sample, pacing, emotional payoff and chapter-plan compliance. Cite text.',
      LESS_AI_TONE_REVIEW_GUIDANCE,
      'Consistency Review diagnostics: reference existing issues by linkedConsistencyIssueId; do not duplicate. High findings weigh against acceptance.',
      'Binding clue modes: flag premature non-payoff reveals, hint advanced or explained by characters, advance paid off, hidden mentioned, pause advanced, mislead contradicting final truth. Type foreshadowing_treatment_violation: clear hidden mention medium/high; pause advanced medium; hint explained/paid off, advance paid off or mislead contradicting truth high.',
      continuityCheck,
      'Check repeated setting/canon/mechanism descriptions, abstract intensifiers, paragraphs and chapter openings. redundancyControl < 70: recommend reduce_redundancy / compress_description.',
      'Check required card fields, state categories, continuity and exclusions. Missing required state or using excluded material: lower contextRelevanceCompliance and cite a concrete issue.',
      'Check balances, ownership, injury, knowledge, limits, location and promises/debts: resource_underflow, missing_inventory, injury_reset, knowledge_leak, ability_overuse, location_jump, promise_ignored, state_conflict.',
      'Flag unauthorized named characters, world rules/system mechanics, organizations/ranks or major lore: unauthorized_new_character, unauthorized_new_rule, unauthorized_new_organization, unauthorized_lore_reveal. Crisis solved by a new rule without setup or plan permission: deus_ex_rule_patch, high, pass=false. Record permitted rules with cost/risk; they may pass.',
      ]),
      '',
      `Chapter plan:\n${JSON.stringify(chapterPlan ?? {})}`,
      '',
      `Draft title: ${chapterDraft.title}`,
      `Draft body:\n${chapterDraft.body}`,
      '',
      `Context:\n${errata ? context : reviewEvidenceContext(context, chapterDraft.body, chapterPlan)}`
    ].join('\n')

    return this.client.requestJson(REVIEW_SYSTEM_PROMPT, userPrompt, ensureQualityGateEvaluation, fallback, undefined, validateQualityGateSchema, { phase: 'review' })
  }


  async generateRevisionCandidate(
    chapterDraft: ChapterDraftResult,
    issue: QualityGateIssue,
    context: string
  ): Promise<AIResult<{ revisionInstruction: string; revisedText: string }>> {
    const fallback = {
      revisionInstruction: issue.suggestedFix || '请根据质量门禁问题进行局部修订。',
      revisedText: ''
    }

    const userPrompt = [
      'You are revising a local problem in a novel chapter draft.',
      'Return strict JSON only: {"revisionInstruction":"","revisedText":""}',
      'Do not rewrite the whole chapter unless the issue requires it. Preserve canon and character state.',
      '',
      `Issue:\n${JSON.stringify(issue, null, 2)}`,
      '',
      `Draft title: ${chapterDraft.title}`,
      `Draft body:\n${chapterDraft.body}`,
      '',
      `Context:\n${context}`
    ].join('\n')

    return this.client.requestJson(REVIEW_SYSTEM_PROMPT, userPrompt, ensureRevisionCandidate, fallback, undefined, validateRevisionCandidateSchema, { phase: 'revision' })
  }

}
