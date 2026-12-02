import type { PipelineContextSource } from '../../shared/types'
import { chapterNoveltyPolicyLines, priorityRuleText } from './promptUtils'

export function proseOutputFormat(target: number): string {
  return [
    `请直接输出第 ${target} 章正文。`,
    '保留清晰场景推进、人物动作、对话和心理变化。',
    target === 1
      ? '章节结尾只执行任务契约指定的生活动作与信息边界，不额外强化危险、宿命或网文式钩子。'
      : '章节结尾必须形成任务指定的钩子，但不要用作者说明替代正文。',
    '不要输出大纲、分析、注释或 Markdown 标题，除非用户另行要求。'
  ].join('\n')
}

/** Only replace known app instructions in their own section; never rewrite manuscript evidence. */
export function contextForReview(context: string, source: PipelineContextSource | undefined, target: number | undefined): string {
  if (source !== 'auto' || !target || !context.startsWith(`# 第 ${target} 章写作 Prompt\n`)) return context
  const sections = context.split(/(?=^## )/mu)
  const opening = target === 1
  function edit(title: string, original: string, replacement: string, suffix = false) {
    const heading = `## ${title}\n`
    const i = sections.findIndex(s => s.startsWith(heading))
    if (i < 0 || sections.some((s, j) => j !== i && s.startsWith(heading))) return
    const section = sections[i].slice(heading.length)
    const body = section.replace(/\n+$/u, '')
    if (body !== original && !(suffix && body.endsWith('\n' + original))) return
    sections[i] = heading + body.slice(0, -original.length) + replacement + section.slice(body.length)
  }
  edit('0. 上下文冲突优先级规则', priorityRuleText(opening), opening
    ? '首章只按任务约定的人物关系、信息边界和文风，不虚构前情或调用旧资料。'
    : '衔接 > 任务 > HardCanon > 角色硬状态 > 伏笔模式 > 中期导向 > 近期事实 > 远期摘要 > 时间线 > 文风。低位不改高位；硬设定与衔接或任务冲突须报告。')
  if (!opening) edit('13. 写作限制与 NoveltyPolicy', chapterNoveltyPolicyLines(false).join('\n'),
    '不得新增未授权人物、地点、组织、规则、机制或关键道具，不擅自命名，不提前解释 hidden/pause。解困只用已有规则、铺垫、能力或任务许可；新增须有代价或风险，不得写成既有事实。', true)
  edit('14. 输出格式要求', proseOutputFormat(target), opening
    ? '核对场景、动作、对白、心理和任务指定的收束；不额外制造危险或钩子。除作者另有要求，不应是大纲、分析、注释或标题。'
    : '核对场景、动作、对白、心理与任务指定的结尾钩子。除作者另有要求，正文不应是大纲、分析、注释或标题。')
  return sections.join('')
}
