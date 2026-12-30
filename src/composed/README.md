# 组合赛事：小组赛到八强

本模块使用正式战队档案，为单循环小组赛提供排名、循环加赛、受约束八强抽签和顺序推进。新建赛事时可选择独立小组赛或小组赛接八强。

## 独立赛制与晋级数据

V1.3.0 独立小组赛和 V1.3.1 独立瑞士轮都使用 `standalone: true` 标记。原组合赛事可能尚未设置淘汰赛，缺少下游配置时仍需保留其原赛制。

- `composedStages(view)` 和 `swissProjection(view.event.swiss)` 采用 `EventStageProjection`。取晋级队伍时，检查阶段状态和 `outputEntryIds`。小组赛还需要等影响出线名次的加赛结束。
- 瑞士轮返回的 `qualifiers` 只包含最终晋级者。用 `entryId` 查找本届报名快照，用 `participantId` 跨赛事识别同一战队。名单按战绩分列，同战绩内的显示顺序不能当作种子顺序。
- 撤销或历史重算后，用最新的 `replaySwissEvent(source)` 重新生成名单。若未来把晋级者接入另一阶段，需在确认下游报名时校验上游版本，并处理已经开赛的依赖。
- 系列赛使用完整的比赛记录评分。轻量档的 `qualifiers` 保存分组或战绩及对应战队编号，完整备份保留重新生成名单所需的操作历史。

## 已确认规则

- 创建时明确选择分数或 BO 模式、BO、每组队伍。各组人数可不同。
- 分数积分、BO 排名依据、每组名额和下游配置允许留空；整届模拟明确阻断，不补默认规则。
- 两队同分比较胜负关系；三队以上同分或两队仍平局，生成循环加赛。影响晋级及第一/第二种子顺位的同分必须解决。继承阶段计分/BO及当前实力，仍同分继续，不随机裁定。
- 当前批准的衔接为四组各前二进入八强。第一对第二，首轮回避同组；按已有模板的真实种子席位生成七场单败或十四场改良双败 A。其他晋级组合明确阻断。
- 赛区种子只保存报名快照，队伍由用户明确分组，不实现未确认的种子分配算法。

## 复用与模块边界

- `groupStage/engine.ts`：已有 `prepareScore`、`prepareSeriesChange`、`prepareSimulation`、`simulateNextGame` 的独立比赛适配。
- `qualification.ts`：只计算明确配置的排名与待加赛队伍。
- `engine.ts`：编排阶段、受约束抽签、日志重放和批次撤销；不重写旧淘汰赛/概率引擎。
- `Configuration.tsx` / `Workspace.tsx`：创建、设置、积分榜、右侧模拟与人工录入、阶段导航；复用 `SeriesForm`、`StrengthFields`、`SeriesConfigEditor`、`BracketPreview`。
- `registration.ts`：真实档案的队名、头像、赛区、种子快照。
- `storage.ts` / `validation.ts`：严格格式校验、损坏拒绝、快照/历史保护；通过原多阶段存储、写入门禁和统一导入事务保存。

## 存储和撤销

创建组合赛事才将多阶段容器升级到 version 8，组合事件 version 1，统一 JSON 为 version 4。旧存储键和旧赛事格式不变；旧 v6/v7 及旧备份继续读取，没有执行正式数据迁移。旧版软件不支持读取新组合记录。

持久化初始报名、明确配置、紧凑操作日志和确定性随机种子；不存嵌套完整赛事快照。读取时用同一比赛引擎恢复结果、逐局概率、算法版本和实力审计。运行时只在受校验的私有投影上追加一次操作，公开投影返回副本。

一键模拟先在内存生成完整候选，显示终点/阻塞原因，经确认以一次原子 localStorage 写入提交。失败保留旧界面与旧存档，提供紧急导出；新操作或外部变更使过期预览/撤销失效。整批撤销恢复批次开始前人工小局和配置，保留批次及撤销审计。

整届和“模拟至此（仅必要前序）”共用后台 worker、预览确认和单批次撤销。小组目标只模拟所选比赛；淘汰目标通过原引擎查询真实依赖及执行限制，不额外完成无关比赛。未解锁或已完成目标拒绝执行。

组合投影缓存最多 6 项，小组内容投影缓存最多 8 项；按完整内容匹配，只复用已校验的运行时状态，不增加持久化快照。冷读取继续完整校验日志，测试覆盖冷/增量投影及多次撤销后 JSON 恢复一致性。性能样本及完整取舍见 `docs/deepseek-v101-integration.md`。

每次点击最多执行 200 项工作，防止长期平局冻结界面。这是可续跑的计算预算，不是加赛次数限制；未决时保存当前进度并明确提示，继续点击接着加赛。

已创建下游/加赛后，前序组赛结果不能直接修改；需先安全撤销最近的依赖操作。八强内部改分继续使用现有影响预览及历史保护。当前仅撤销紧邻最近的操作或批次，不能用旧快照覆盖之后的人工操作。

## 验证入口

- `pnpm exec vitest run src/composed/composed.test.ts src/groupStage`
- `node scripts/acceptance-composed.cjs`
- `node scripts/acceptance-composed-storage.cjs`
- `pnpm exec vitest run src/composed/integration.test.ts`
- `node scripts/acceptance-deepseek-sync.cjs`

浏览器脚本仅使用新建的临时 Edge 上下文及合成档案；图片、测试导出 JSON 写入被 Git 排除的 `artifacts/composed-v101/`。

原型仍在 `prototypes/group-stage/`，保留零正式存储写入。它与组合赛事创建入口互相独立，不会把演示数据导入真实赛事。
