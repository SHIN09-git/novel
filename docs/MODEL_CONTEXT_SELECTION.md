# 模型按目录选材

从第二章起，使用自动上下文的内置写作流程会把历史资料列成目录。规划模型在生成章节计划的同一次请求里，决定正文模型要读哪些条目。比如回收第五章的票根时，可以让正文模型拿到第五章回顾和验票时间线，同时省去其他章节回顾。规划模型看见的是短摘录，有可能漏选，建议先用虚构作品试写。

## 两个版本怎么选

- [原版 main](https://github.com/SHIN09-git/novel/tree/main) 保留原有工作流程。已发布的 [安装包](https://github.com/SHIN09-git/novel/releases) 不含这次实验改动。
- [选材版分支](https://github.com/SHIN09-git/novel/tree/feature/model-context-selection) 在符合条件的续写任务中自动启用。没有新增应用内开关。两个版本可以放在不同目录，切换源码不会迁移书库。

在 Windows PowerShell 新窗口中，用 Node.js 24 和 Git 安装。下面的命令为试用指定独立的本地数据目录，关闭这个窗口后，环境变量随窗口失效。不要把试用目录指向正式书库。首次运行请先关闭其他工作台实例。

```powershell
git clone --branch feature/model-context-selection --single-branch https://github.com/SHIN09-git/novel.git novel-directory
Set-Location novel-directory
npm.cmd ci
$env:NOVEL_DIRECTOR_SMOKE_USER_DATA = Join-Path $env:LOCALAPPDATA 'NovelDirector-Directory-Trial'
npm.cmd run dev
```

需要切回时，先关闭试用程序和该 PowerShell 窗口，再打开原有安装版或 [main 源码](https://github.com/SHIN09-git/novel/tree/main)。选材版不会更新已安装程序。正常发起写作仍使用你配置的模型服务，可能产生费用。

## 模型能选什么

1. 工作台先按原来的权限、当前章节和预算组装资料。只有已进入这份上下文的最近章节回顾、远期摘要和时间线事件可以成为可选项。按现有三级标题分条，无法细分时以整块为单位。没有读取其他章节的额外权限。
2. 规划请求用编号、长度和最多 32 个字符的摘录代替可选项全文。模型返回 `optionalContextRefs`，例如 `["recent-chapters:2","timeline-events:1"]`。编号在本次目录内有效，数字指条目位置。`[]` 表示不带可选项，`["*"]` 表示全带。
3. 工作台只从当前已组装资料提取选中条目的原文，保持原顺序，传给正文生成和同次纠错。若上游已经压缩过回顾，这里取回的就是那份回顾。完整工作上下文仍供后续诊断和审稿使用。原稿、书库和快照不变。
4. 模型漏填、编号不存在、重复选择，或规划后任务、计划、可选资料发生改变，起草都沿用完整的当前上下文。首章、手选快照、外部主笔交接、已有自定义写作输入、无法对齐目录的上下文沿用原流程。标记为强制的资料与其他所有类别都由程序保留。

## 怎么核对

用 `agent.getFullRunTrace` 读取任务记录，例如 `{"jobId":"任务 ID","detail":"full"}`。查找 `contextSelection`。

|字段|含义|
|---|---|
|`mode`|`select` 逐条选择，`all` 要求全带，`fallback` 表示选择无效|
|`entries`|编号、内容指纹和是否选择。指纹用于识别内容变化|
|`draft.status`|`applied` 按选择组装，`full` 采用完整资料，`changed` 资料或绑定变化后回退|
|`draft.omitted`|本次组装正文请求时省去的编号|
|`originalChars`、`planningChars` 和 `draft.sentChars`|各阶段上下文文本的 UTF-16 长度。没有计入指令、响应、重试和缓存，不代表实际 Token 或费用|

记录里没有 `contextSelection` 时，本次没有可用的选材决定。`promptBlockOrder` 仍记录候选上下文。完整工作上下文与正文实际接收的部分可能不同。

## 离线验证

在安装依赖后的项目目录运行以下命令。测试使用虚构作品和本地固定回复，不调用付费模型。

```powershell
node scripts/validate-chapter-context-directory.mjs
node scripts/validate-agent-director-journey.mjs --context-directory
node scripts/validate-agent-director-journey.mjs --context-directory --sqlite
```

五章用例检查实际传出的消息。首章保持独立，第二章省去可选回顾，第三章只取两条中的一条并经历失败重试，第四章要求全带，第五章给出错误编号后回退。另有用例检查强制保留、旧版本记录、资料变动、快照和交接。这些测试验证程序行为，无法评价真实模型的选材判断。

## 与研究的关系

[Context Diet](https://github.com/SHIN09-git/Context-Diet) 使用冻结的工作台版本、独立运行时和虚构作品进行研究。[三类任务的比较](https://github.com/SHIN09-git/Context-Diet/blob/main/reports/acm/v1/readout.md)没有证明自主策略稳定优于最强对照。[先看目录的实验](https://github.com/SHIN09-git/Context-Diet/blob/main/reports/acm/v2/readout.md)在账册上观察到节省。[更紧的容量限制](https://github.com/SHIN09-git/Context-Diet/blob/main/reports/acm/limit/readout.md)也暴露了交付失败。

本分支仅移植“规划时选择下一轮资料”的机制。它没有接管整个对话历史，也没有新增检索轮次。短资料生成目录可能更长，选材是否节省总用量、会不会漏掉重要伏笔，还需要独立的真实写作对照实验。
