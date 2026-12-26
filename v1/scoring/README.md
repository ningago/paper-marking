# v1.1 后端计分引擎与报告

本模块根据已确定的规则、作答和评分点判定计算结果。主观题需要提供判定档位与证据，单凭作答原文无法自动得出档位。现有 `/api/local` 已使用该引擎核对全国卷选项。`/api/mark` 支持在快批与详批中试用按评分点批阅。

## 离线运行

以下命令从仓库根目录执行，使用项目现有 Node.js 24 环境，无需 API、账号或真实试卷。

```sh
node v1/tools/score.mjs
node v1/tools/score.mjs v1/test/fixtures/extrema.json --record
npm --prefix v1 test
```

第一条命令使用[自拟函数题](../test/fixtures/extrema.json)，输出兼容历史报告的 JSON。四个评分点分别得到 2、0、1、0 分，汇总为 3/6。`--record` 额外输出完整输入、规则、证据及各解法的计算过程。将完整记录按 UTF-8 保存到私有目录后，再把文件路径传给 `score.mjs` 即可重算。单独的展示报告不含复算输入。若本机有私有全国卷库，可额外运行 `node v1/tools/check-national.mjs` 枚举所有可核对的选项组合并检查复算一致性。

## 后端接口

从 [index.mjs](index.mjs) 导入下列函数。仅在可信后端或离线评测环境中组装输入。客户端可以提交选项，不能指定答案、评分点、判定或参考分数。

| 函数 | 职责 |
| --- | --- |
| `compileRule(question, rule)` | 收集判定前检查题目、规则、依赖和路径满分，复制并深度冻结。编译失败抛出带 `code` 的异常 |
| `scoreSheet(input)` | 逐题校验和汇总，返回冻结的版本记录。单题异常保留待核，清单冲突时拒绝整份输入 |
| `replay(record)` | 读取受支持版本的 `input` 重新结算。忽略缓存分数，不调用模型，不访问当前知识库。调用方须保证保存的输入可信 |
| `reportView(record)` | 只投影展示结果，兼容旧报告。SQLite 仍在 `jobs.result` 保存 JSON，无需迁移旧记录 |

完整记录格式为 `math-scoring/1.1-A`。`input` 是可复算快照，`findings` 保留判定经过，`report` 是用户可见报告。完整记录可能包含答案和作答原文，不应发送到浏览器、提交到 Git 或写入公共日志。`report.summary` 含 `graded`、`pending`、`score` 和 `max`。没有已判题时两个分数字段都为 `null`。

## v1.1-D 接入与单题约定

`POST /api/mark` 沿用 `rid`、`subject: "math"`、`mode: "quick" | "detail"`、`pages`、`title` 和可选的 `paperId`。`engine: "points"` 选择[分阶段批阅](pipeline.mjs)，缺省或 `classic` 使用已有整题流程。网页与接口均不允许客户端指定给分规则、判定、已确认状态或云端提示词。完整报告由登录用户通过 `GET /api/report?rid=…` 读取，页面切换展示密度时不再发请求。

1. `read` 仅从上传材料提取题号、题干、满分、答卷行与独立参考页的细则文字。题号按数字或 `2(1)` 规范化，重复题号或父子混计会拒绝整批。答卷、题目、参考材料各自从第 1 页起编号。此阶段不能保证整卷无漏题，系统只统计已识别的计分项。
2. `rules` 只接收可批题目的标识、题号、题干、满分与所附细则转写。各评分点标为 `attached` 需有能在对应细则转写中定位的 `quote`，含模拟项的整题显示模拟评分。`compileRule` 校验合格后才进入判定。文字匹配不能证明模型正确理解了给分条件，也不能证明原图被正确转写。
3. `judge` 接收题干、冻结规则和学生作答行，只保留路径、档位、理由、证据与学习建议。`scoreSheet` 计算得分。未知档位、证据引用错误、漏返回的单位或无法可靠判定的题进入待核。阶段返回的重复标识或未知标识会导致批次失败。不会在失败时自动调用另一种批阅方式。
4. `explain` 仅在用户首次选择详批并有有效分数时调用，只接收已判题干和规则，只将解法文本补入记录。此阶段无权修订评分、判定和证据。快批与详批的前三阶段参数相同。不同任务会重新识别和判定，只有同一任务的视图切换保证分数完全一致。

### v1.2 后端调用

`scoreUnit(unit)` 直接返回一份可复算的单题记录，内部调用 `scoreSheet({schema:1, units:[unit]})`。独立计分项用下文的 `question`、`rule`、`answer` 和 `judgment`。有父子关系时传整个父题及 `parts`。多题、选做范围与分组继续使用 `scoreSheet`。这些函数不联网。

- `record.format` 沿用 `math-scoring/1.1-A`，分阶段任务另标 `input.pipeline` 和 `report.pipeline` 为 `math-points/1.1-D`。一个任务内用 `unitId` 定位计分项，显示题号用 `id`。`versions` 包含题目、规则、作答版本，有判定时附 `judgment`。新路径使用各自内容生成版本摘要，判定同时绑定前三者。任务外定位要带 `rid`。历史复算只读取冻结的 `input`。
- 可在输入单元上设置 `review` 拦截未解决的问题。材料类代码含 `QUESTION`、`MAX`、`MIXED`、`LOCATION`、`INCOMPLETE`、`BLANK`、`UNCONFIRMED`、`SOURCE`、`SELECTION`、`CONFLICT`。缺少阶段结果用 `MISSING_RULE` 或 `MISSING_JUDGMENT`，证据存疑用 `UNCERTAIN`。其余引擎错误沿用 1.1-A 的 `TOTAL`、`EVIDENCE`、`STALE`、`UNKNOWN_LEVEL` 等。未知拦截代码仍会待核。
- `report.items` 中 `score === null` 表示待核，按 `code` 处理，展示 `reason`。零分是有效结果。`points` 列明档位、命中条件、证据、先决条件调整与得分，`firstError`、`caps` 分别表示首错与封顶。已判项可有 `equivalent`、`advice`、`solution` 等展示文字。`summary` 是本批已判汇总，不能据此推断整卷满分。
- `jobs.result` 只在服务端保存完整快照。读取或打印不调用 `replay`，不引用当前知识库，不创建新任务。站内结算仍按用户与 `rid` 幂等执行。试用路径全批待核时任务保留为 `done` 且 `cost` 为 0，账本同时保留扣点和退款。


## 组装一份输入

`schema` 固定为数字 `1`，`units` 为非空计分单位数组。每个单位有如下字段，具体示例见 [extrema.json](../test/fixtures/extrema.json)。

| 字段 | 约定 |
| --- | --- |
| `question` | `id` 是全卷唯一标识，`label` 是唯一显示题号，`version` 是版本。还需 `kind`、`max`、`stem` 和 `source`。已匹配的全国卷选择题可用 `reference` 定位原题 |
| `rule` | `questionId`、`questionVersion` 绑定题目。`version` 为规则版本，`max` 与题目一致，`ref` 记录出处。`source` 取 `attached`、`national`、`key` 或 `simulated`。已知材料冲突设 `conflict: true`，转待核 |
| `answer` | 绑定 `questionId`、`questionVersion`，填写 `version`、`confirmed`、`status` 和 `lines`。完整作答用 `complete`，确认空白用 `blank` 和空数组。只有 `blankIsZero: true` 且确认未答时才记零。缺页等其他状态待核 |
| `answer.lines` | 每行有唯一 `id`、`type: "answer"` 和非空 `text`。可选从 1 开始的 `page`、区域标识 `region`、已确认的 `corrected`。修订后保留原文并使用修订文本验证证据 |
| `judgment` | 主观题提供 `questionId`、`questionVersion`、`ruleVersion`、`answerVersion` 及候选 `paths`。版本变化须换发版本标识，旧判定不得复用。客观题直接使用本地规则 |

### 主观题 `written`

- `rule.points` 中每个评分点包含 `id`、`target`、`max` 和 `levels`。每档给出 `id`、`condition` 和 `score`，必须有零分档与满分档。只接受 0 至 300 的整数或半分，满分必须为正。混合细则按评分点填写 `source`，含模拟项时题目整体显示模拟评分。
- `rule.paths` 的每个 `id` 对应一组 `points` 编号。各路径独立达到题目满分。同一 `exclusive` 组不能在同一路径计入两次。默认分歧待核，细则明确允许时用 `pathPolicy: "highest"` 选择得分最高的单条完整路径。
- `requires` 引用同路径内须先得满分的评分点。先决点未得满分时依赖项记零，明确设置 `followThrough: true` 时保留其独立方法分。先决点待核时不出总分。路径的 `caps` 为封顶规则列表，`whenBelowFull` 指定触发点，`limit` 为上限，`reason` 解释依据。多个上限同时触发时取最低值。
- 判定路径包含对应 `id` 及完整的 `marks`。每项 `id` 绑定评分点，`level` 引用档位，`reason` 给出简短依据。给分项必须通过 `evidence` 指出作答行 `line` 和原文片段 `quote`。判定可以指定 `firstError` 记录首错评分点。`level: null` 表示待核。模型自报的分值不参与计算。程序能核对引用是否真实存在，不能证明引用足以支持数学判断。

### 客观题与汇总

- `single` 和 `multi` 用 `rule.key` 指定大写 A–D 的答案。单选多涂默认待核，规则明确时可设置 `multipleIsWrong: true`。多选漏选须有 `partial` 分值。错选计零，选项次序不影响得分。
- `fill` 每空一个计分单位，使用一行已确认作答。`compare` 取 `number`、`set` 或 `literal`。数值支持整数、小数、分数。集合支持带花括号的数值集合。近似题设 `approximate: true` 并以字符串给出非负绝对 `tolerance`。文字模式仅对完全相同的字符串给分。复杂表达式或单位换算无法判定时待核，不执行输入中的代码或公式。
- 只有整题分值时直接作为一个单位。明确小问分值时使用 `kind: "group"` 的父题及同层 `parts`，子题 `parentId` 指向父题。父题不再带规则和判定。子题显示号应包含父题号。满分不一致时该组待核。
- 选做题在顶层 `question.group` 指定组名，`selections` 将各组映射到选定题目 ID。未选定时待核，未入选的题目单列到 `excluded`。重复计分单位、父子混计、选错组等清单错误直接拒绝。

## 最小回归检查

修改示例的 `judgment.paths[0].marks[1].level` 为 `null`，该题应待核且汇总满分为 `null`。将给分项的引用改为不存在的作答原文，预期为 `EVIDENCE`。将规则版本改为新值但保留旧判定，预期为 `STALE`。测试请使用副本，避免修改共享基准样例。
