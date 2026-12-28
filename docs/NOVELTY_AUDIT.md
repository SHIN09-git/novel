# 新设定审计的边界 / Novelty Audit

“区域管理员”可能是新增身份，“管理员工位”也可能只是位置。诊断提供可核对的原句，不能仅凭命中词断定作者修改了世界规则。

新造专名、跨句否定、反讽、梦境和复杂转述仍可能误判。默认词表以简体为主，不自动做简繁转换。超长稿件的重复命中会合并或限量，不能把风险条数当作词频。

[中文最小对照和原文定位](../scripts/validate-novelty-chinese-matching.mjs) · [性能实测](./PERFORMANCE.md)

## English

A match is a reason to inspect the passage, not proof of a new rule. Invented names, irony, indirect speech and negation across sentences can mislead the detector. There is no automatic conversion between Chinese scripts. Findings are not word counts.
