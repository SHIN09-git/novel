// All prose, records and model replies here are synthetic. Both source trees get the same inputs.
export const profiles = { short: 3, long: 120 }
export const at = '2026-03-07T08:00:00.000Z'
const projectId = 'bench-archive'
export const anchors = {
  task: '核对北闸与南闸两份交接单',
  forbidden: '不得揭开送单人的身份',
  bridge: '门缝里还夹着半截蓝线',
  canon: '封存柜必须由两人同时签字',
  state: '左腕夹板尚未拆除',
  hook: '缺角的水印',
  plan: '把两张薄纸迎着玻璃窗对齐',
  review: '交接栏的日期还停在昨日。'
}
// Exact probes, not a test of semantic equivalence. A missing required quote calls for inspection.
export const contextProbes = {
  generate_chapter_plan: ['task', 'forbidden', 'bridge', 'canon', 'state', 'hook'],
  generate_chapter_draft: ['task', 'forbidden', 'bridge', 'canon', 'state', 'hook', 'plan'],
  generate_chapter_review: ['actorId', 'clueId'],
  quality_gate: ['task', 'forbidden', 'bridge', 'canon', 'state', 'hook', 'plan']
}
const paragraphs = [
  '门缝里还夹着半截蓝线。沈棠拿指节顶住门板，等许澄从另一面把线抽出去，才放下手里的灯。走廊有风，她把两份交接单各用一只茶杯压住，腾出右手把窗扣按紧。',
  '北闸的单子已经干透，折痕上留着一道细细的白边。南闸那份像是刚从谁的袖袋里掏出来，纸张略潮，边沿起了皱。她没有把纸摊平，先把折痕朝向记在一旁的空页上。',
  '许澄问要不要开柜查原册。她把钥匙推回桌心，指了指柜门上空着的第二格签字栏。现在轮值的人还没回来，拿一份手续不齐的记录去证明另一份记录，只会给明天多留一笔糊涂账。',
  '两张纸的字迹并不一样。北闸那行数字落笔重，差点戳穿下面的垫纸；南闸那行写得匆忙，最后一捺歪进了页角。她把杯子换到没有字的地方，免得潮气顺着杯底晕到墨迹里。',
  '窗台低，她把右肘支在桌沿，让许澄替她挪灯。左腕套着夹板，袖口始终没有卷上去。灯罩一转，压在铜边下的一条刻度才露出来，两个人各报一次读数，各记在自己的纸上。',
  '许澄先念的是三尺二寸。她让他停一停，把单位也写全。他拿笔蘸墨的时候，她对照窗外墙根的水痕看了一眼：尺头已经换过，固定铁环的位置却还在原处。',
  '雨沿着玻璃斜斜地走。她挑了两处没有字的角，把两张薄纸迎着玻璃窗对齐。纸背上有缺角的水印，那一小块空白刚好搭住下层纸边，像一扇还差半寸才能关严的窗。',
  '交接栏的日期还停在昨日。她拿起铅笔，在自己的抄件上轻轻圈住那个字，没有往原单上落笔。许澄从桌边退了半步，重新把北闸的数字从头读了一次，这回放慢了声音。',
  '北闸写的是交班之前的一次水位，南闸却在同一栏填了交班之后的数。两个读数单看都没有错。若把它们当成同一时刻的记录，闸门下那段流向就会在纸上倒过来。',
  '她找来两条窄纸，分别写下测量的先后，把它们压在原单边缘。许澄伸手要对折，她摇摇头，让他先把柜门外的挂钟校准，再把时间写到自己的抄件上。',
  '外面传来一阵轮子碾过木板的响声。两人都没有起身。许澄放稳墨瓶，把那张抄件向她转过半圈。她没看他圈出的地方，先沿着页边从上到下重新读完了一遍。',
  '蓝色圆章落在页边，压了半个数字。她用一张没有写过字的薄纸覆上去，隔着纸用指腹沿章缘走了一圈，只留下浅浅的凹纹。这样明天有人来问，便不必再动已经发脆的原件。',
  '许澄把自己的读数推过来，她把两张抄件并排摆好。没有人提送单的人。他们现在能确认的只有两次测量不在同时，至于那张潮纸经过了哪几双手，纸上并没有答案。',
  '交班钟终于响过。沈棠将各自抄好的数字念给对方听，等他在末尾写下自己的名字，才接过笔补上另一格。她把蓝线放进小信封，用两人的签字封住袋口。',
  '门外的脚步停了一下。柜门没有开，两份原单也没有挪动。许澄收起空杯，留下一盏照着水尺的灯。沈棠把核对过的两张抄件分开，中间留出一格，等下一班填入新的读数。'
]
export const body = paragraphs.join('\n\n')
export const task = {
  goal: anchors.task, conflict: '两份水位记录的时间并不相同。', suspenseToKeep: '送单人的来路不明。',
  allowedPayoffs: '只确认水位记录的时差。', forbiddenPayoffs: anchors.forbidden,
  endingHook: '留出下一班的读数栏。', readerEmotion: '从疑惑转为谨慎。',
  targetWordCount: '900-1600', styleRequirement: '紧贴纸页与灯光，不替人物解释。'
}
const plan = {
  chapterTitle: '交接栏', chapterGoal: task.goal, conflictToPush: task.conflict,
  characterBeats: '沈棠要求许澄独立复读数字。', foreshadowingToUse: anchors.hook,
  foreshadowingNotToReveal: task.forbiddenPayoffs, endingHook: task.endingHook,
  readerEmotionTarget: task.readerEmotion, estimatedWordCount: task.targetWordCount,
  openingContinuationBeat: anchors.plan, carriedPhysicalState: anchors.state,
  carriedEmotionalState: '谨慎', unresolvedMicroTensions: '原册尚未启封。', forbiddenResets: '不开柜取原册。',
  allowedNovelty: '纸角的压痕', forbiddenNovelty: '不增添送单人的履历。'
}
export const dimensions = ['plotCoherence', 'characterConsistency', 'characterStateConsistency', 'foreshadowingControl',
  'chapterContinuity', 'redundancyControl', 'styleMatch', 'pacing', 'emotionalPayoff', 'originality',
  'promptCompliance', 'contextRelevanceCompliance']
const actor = 'archive-reader', clue = 'watermark'
const bridge = {
  lastSceneLocation: '北闸值班室', lastPhysicalState: anchors.state, lastEmotionalState: '谨慎',
  lastUnresolvedAction: anchors.bridge, lastDialogueOrThought: '先各抄一份。', immediateNextBeat: '抽出蓝线，再移灯。',
  mustContinueFrom: anchors.bridge, mustNotReset: '不要重新领取交接单。', openMicroTensions: '两份读数尚未校准。'
}
const analysis = {
  chapterReview: { summary: '两人分别校读水尺，留下两张抄件。', newInformation: '记录并非同时测量。',
    characterChanges: '沈棠让许澄独立复核。', newForeshadowing: '', resolvedForeshadowing: '',
    endingHook: task.endingHook, riskWarnings: '旧日期需保留出处。', continuityBridgeSuggestion: bridge,
    characterStateChangeSuggestions: [] },
  characterSuggestions: [{ characterId: actor, changeSummary: '沈棠请许澄独立复读水尺。',
    newCurrentEmotionalState: '谨慎', newRelationshipWithProtagonist: '', newNextActionTendency: '等下一班填数。',
    relatedChapterId: null, confidence: 0.86 }],
  foreshadowingExtraction: { newForeshadowingCandidates: [], advancedForeshadowingIds: [clue],
    resolvedForeshadowingIds: [], abandonedForeshadowingCandidates: [],
    statusChanges: [{ foreshadowingId: clue, suggestedStatus: 'partial', recommendedTreatmentMode: 'hint',
      evidenceText: '纸背上有缺角的水印', notes: '两单纸角吻合，来路未明。', confidence: 0.85 }] }
}
const gate = {
  overallScore: 83, pass: true, dimensions: Object.fromEntries(dimensions.map((d, i) => [d, 80 + i % 8])),
  issues: [{ severity: 'low', type: 'timeline_conflict', description: '交班日期有歧义，保留原单以备复核。',
    evidence: anchors.review, suggestedFix: '下一章回查测量时刻。' }],
  requiredFixes: [], optionalSuggestions: ['保留原单与抄件的区别。']
}
// Chosen by the active production step, never by source revision, desired savings or prompt length.
export const replies = { generate_chapter_plan: plan, generate_chapter_draft: { title: plan.chapterTitle, body },
  generate_chapter_review: analysis, quality_gate: gate }

// Historical chapters must not quote the as-yet unwritten target chapter or its review evidence.
function historicalBody(order, last) {
  const sites = ['拱桥西侧', '老泵房前', '弯道外岸', '石阶下游', '引渠入口', '木船停靠处']
  const tasks = ['记录三次潮位', '重描磨掉的标线', '清理尺底的积沙', '更换记录本的封套', '复查桥墩的标高']
  const moves = ['许澄从栏杆下摸到一块松动的木楔，把它搁在白布上。', '水面起雾，远处的浮标只看得见最顶上的红点。',
    '风吹得铅垂线直晃，等了半刻，铜锤才在墨点上落定。', '巡堤人带回一把短尺，背面还沾着河床里的细泥。']
  return [
    '第' + order + '轮查验安排在' + sites[(order - 1) % sites.length] + '。沈棠在值班表上签了名，领走一卷棉绳和半本旧账。',
    '今天要' + tasks[(order - 1) % tasks.length] + '。师傅没有跟着出门，只嘱咐回程时带上尺脚的拓样。石岸一夜落了不少碎叶，走上去直打滑。',
    moves[order % moves.length] + '她把尺寸分别写在格子里，不把没测出来的空格填成零。',
    '回到闸屋，许澄把上午的数字抄到墙上，特意把不确定的那一位留白。湿棉绳搭在炉边，两个人坐下来核过工具数目才肯下班。',
    last ? '北闸和南闸各送来一张原单。信袋被门角勾住，' + anchors.bridge + '。' : '岸上的人等潮水回落，约好明早再来复测。'
  ].join('\n\n')
}

export function fixture(profile) {
  const history = profiles[profile]
  const common = { projectId, createdAt: at, updatedAt: at }
  const chapters = Array.from({ length: history }, (_, n) => ({
    ...common, id: 'ch-' + (n + 1), order: n + 1, title: '水尺记录' + (n + 1),
    body: historicalBody(n + 1, n + 1 === history),
    summary: '第' + (n + 1) + '次校准水尺后留下原单。', newInformation: '已登记水位。', characterChanges: '',
    newForeshadowing: '', resolvedForeshadowing: '', endingHook: n + 1 === history ? anchors.bridge : '等下一班交接。',
    riskWarnings: '', includedInStageSummary: false
  }))
  const count = profile === 'long' ? 36 : 3
  const characters = Array.from({ length: count }, (_, n) => ({
    ...common, id: n ? 'keeper-' + n : actor, name: n === 0 ? '沈棠' : n === 1 ? '许澄' : '水务员' + n,
    role: n < 2 ? '北闸值班员' : '异地轮班记录员', surfaceGoal: '独立复核水尺', isMain: n < 2,
    roleFunction: '复读数字', deepDesire: '留下可信的底稿', deepNeed: '学会让同伴复核',
    coreFear: '错报水位', selfDeception: '', knownInformation: '原单尚在', unknownInformation: '来信人的身份',
    protagonistRelationship: '同班', emotionalState: '谨慎', nextActionTendency: '抄录原单', forbiddenWriting: '',
    decisionLogic: '先读原单再看抄件', abilitiesAndResources: '校准水尺',
    weaknessAndCost: n === 0 ? anchors.state : '不熟悉旧刻度', relationshipTension: '不愿代签', futureHooks: '',
    lastChangedChapter: null
  }))
  const foreshadowings = Array.from({ length: count }, (_, n) => ({
    ...common, id: n ? 'hook-' + n : clue, title: n ? '旧票据' + n : anchors.hook,
    description: n ? '登记处已封存这一份旧票。' : '纸角水印有缺口，可以比对来源。',
    status: n ? 'resolved' : 'partial', weight: n ? 'low' : 'high', treatmentMode: n ? 'pause' : 'hint',
    firstChapterOrder: 1, expectedPayoff: '以后核对纸张来源', payoffMethod: '迎光比对', relatedCharacterIds: [actor],
    relatedMainPlot: '交接单', notes: '暂不解释来源', actualPayoffChapter: null
  }))
  return { projectId, chapters, characters, foreshadowings,
    projects: [{ ...common, id: projectId, name: '北闸交接簿', genre: '现实悬疑', coreAppeal: '水尺上的证据',
      description: '虚构的水务档案。', targetReaders: '推理读者', style: task.styleRequirement }],
    storyBibles: [{ projectId, corePremise: '两套水位记录不能相互替代。', worldbuilding: '北闸轮班登记水位。',
      narrativeTone: '克制', protagonistDesire: '保住原单', protagonistFear: '错报', mainConflict: task.conflict,
      powerSystem: '', bannedTropes: '天降证人', styleSample: '秤砣落到盘心，案面颤了一下。他在账本空白处画了一道短线。', immutableFacts: anchors.canon, updatedAt: at }],
    characterStateFacts: [{ ...common, id: 'wrist', characterId: actor, category: 'physical', key: 'wrist', label: '伤势',
      valueType: 'string', value: anchors.state, unit: '', trackingLevel: 'hard', promptPolicy: 'always', status: 'active',
      sourceType: 'manual', sourceChapterId: chapters.at(-1).id, sourceChapterOrder: history, linkedCardFields: ['weaknessAndCost'] }],
    chapterContinuityBridges: [{ ...common, ...bridge, id: 'bridge', fromChapterId: chapters.at(-1).id,
      fromChapterOrder: history, toChapterOrder: history + 1, source: 'manual' }],
    hardCanonPacks: [{ ...common, id: 'rules', title: '闸所规章', description: '', maxPromptTokens: 1000, schemaVersion: 1,
      items: [{ ...common, id: 'two-signatures', title: '封存柜签字', content: anchors.canon, category: 'world_rule',
        priority: 'must', status: 'active', sourceType: 'manual', relatedCharacterIds: [actor], relatedForeshadowingIds: [],
        relatedTimelineEventIds: [], check: { kind: 'literal', enforcement: 'review', mode: 'terms', terms: ['蓝色圆章'], maxPerChapter: 0 } }] }],
    stageSummaries: chapters.filter(c => c.order % 8 === 0).map(c => ({ ...common, id: 'summary-' + c.order,
      chapterStart: c.order - 7, chapterEnd: c.order, compressedPlotSummary: c.summary,
      irreversibleChanges: '闸尺换过刻度。', endingCarryoverState: '下一班继续核对。', emotionalAftertaste: '谨慎' })),
    timelineEvents: chapters.map(c => ({ ...common, id: 'event-' + c.order, chapterId: c.id, chapterOrder: c.order,
      title: c.title, storyTime: '交班日' + c.order, narrativeOrder: c.order, participantCharacterIds: [actor],
      result: c.summary, downstreamImpact: '留档备查。' })),
    settings: { apiProvider: 'local', modelName: 'synthetic-offline', apiKey: '', hasApiKey: false, baseUrl: 'http://fixture.invalid/v1',
      enableChapterDiagnostics: true, retryEnabled: false, defaultTokenBudget: 16000 }
  }
}
