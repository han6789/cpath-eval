# I4 集成与综合验收记录

日期：2026-10-27；补记同日位置冲突修复及剩余场景真实验收。最新结论：**位置冲突恢复已解决；本次OJ往返、未知写结果、资料撤回/权限丢失及限定范围的迟到响应检查PASS。双正文小节切换样本不足，标记BLOCKED；其余未运行项目仍待验收，不宣称完整I4或正式小节学伴通过。** 下文保留历次失败和修复证据，全部变更仍未提交、未推送。

## Git 与范围

fetch后核对三个工作区干净且与各自远程一致：master `b93a4da`，后端 `5807314`，前端 `ad59a1d`。两个特性分支均以 `b93a4da` 为祖先，未发现额外远程提交。依次本地合并：

| 合并 | 提交 |
|---|---|
| 后端 `origin/feature/v1-backend`，`--no-ff` | `59aa5b6a55220fc1b9a83e01956d8c2ed00d29bd` |
| 前端 `origin/feature/v1-frontend`，`--no-ff` | `0b19717b8704f97c26b1bb9f28b68df5281ff5ea` |

无冲突。首次集成没有业务修复、新功能、共享聊天类型修改或测试删减。发现真实失败后未push、未同步特性worktree；当时本地master领先origin/master 8个提交，远程master为 `b93a4da`。后续仅修复位置同步hook并新增回归测试，详见下文。本次文档补记核对本地仍为 `master / 0b19717`，修复代码、测试和两份验收文档均未提交；本次未重新fetch或据此推断远程实时状态。全部分支和worktree保留。

## 自动化

| 检查 | 实际结果 |
|---|---|
| 后端合并后完整pytest | 393 passed，0 failed，1 warning，282.66s |
| 前后端合并后完整pytest | 393 passed，0 failed，1 warning，204.53s |
| `ruff check app seed tests tools` | 两次通过 |
| 首次集成完整Vitest | 30个文件，203 passed，0 failed，29.27s；修复后结果见下文209项 |
| `npx tsc -b` | 通过 |
| `npm run build` | 通过，Vite 22.95s |
| `git diff --check` | 通过 |

保留已有Starlette/httpx弃用警告和Monaco/图表大chunk提示。普通Chat、OJ学伴、guided、RAG、摘要/位置及小节会话由完整套件回归；新增小节测试覆盖绑定、漏传、旧序列化/指纹、超限422、调用中来源/正文变化、权限丢失404、历史失效409及教师学生视角RAG白名单。外部适配均为test_mock，不计作真实服务成功。

## 隔离数据库迁移

新建 `outputs/i4-integration-20261027/fresh-migration.db`，显式覆盖DATABASE_URL并禁用.env加载。实际执行0008，导入既有演示目录（无学生成绩），再依次升级0009和head（0010）。

- 原33张业务表逐表逐行摘要保持一致，不将alembic_version计入业务数据比较。
- 0009只增加problem_drafts、problem_validations；0010增加course_learning_progress；新表均为空。
- 检查新表DDL/模型列、外键及唯一键，schema_status.ready=true。
- SQLite integrity_check=ok、foreign_key_check为空。
- 保留0008时schema不就绪、0010时就绪的结果。

另核验旧搜索试点隔离标记，以SQLite只读backup生成全新 `outputs/i4-integration-20261027/live.db`；仅在该副本升级0008→0010，原33表摘要一致，之后只轮换副本测试账号密码。该库用于真实HTTP/浏览器，初始及最后检查均无Submission、MasteryEvidence或KnowledgeState。没有运行学生正式评测，也没有启动评测worker。

没有连接或迁移开发数据库。`.env`及 `backend/cpatheval.db` 主文件前后SHA-256一致；本轮不据旧报告推断开发库当前alembic版本。代码期望0010不等于开发库已部署。

## 真实 HTTP 与浏览器

真实FastAPI和生产前端在127.0.0.1:18086运行，使用上述隔离副本；无网络响应mock。

26项HTTP/SQL检查通过：发布版I3正文及no-store、摘要与真实空证据、连续位置写入并使用新revision、相同write_id重放、旧revision409、非法块422、重新登录恢复、另一用户位置隔离、匿名401、外课404、旧发布版409、小节额外字段/错误块/旧修订/混题请求拒绝、未知历史404、原始DOCX下载及hash、旧题公开读取、无新增学习证据。

真实Edge完成课程列表→课程首页→目录→4.2 while正文、来源展示、局部图及真实空学习状态；点击两个未读块，实际PUT均200，刷新后已阅集合保留。390×844下正文无页面水平溢出，截图已检查。LessonTutor及理解检查反馈按钮保持待接入/禁用，没有正式发送小节聊天请求。

随后执行真实多窗口CAS冲突：

1. 浏览器已读取进度revision=11。
2. 另一个真实HTTP登录会话以revision=11写入成功，服务端更新到12。
3. 浏览器确认新块收到409，出现两种恢复选择。
4. 点击“以服务器进度保存我的勾选”，浏览器GET确实取得progress_revision=12。
5. 紧接的PUT仍携带revision=11，再次409，页面停在冲突状态。

**首次验收时该恢复路径失败，构成阻塞项；现已由下述修复及补验解决。** 根因为 `usePositionSync.ts` 的saveMine调用setServerRev后，同一次回调的buildPayload闭包仍使用旧serverRev；不能依赖React状态同步生效。保留此历史失败及原始请求记录，不将原失败改写为通过。

验收辅助脚本曾误写知识状态SQL表名，HTTP步骤通过后在最后计数失败；按真实模型 `learner_knowledge_states` 修正脚本，复核26项通过。浏览器首次打开与Vite重建dist重叠，静态index暂缺导致500，构建结束后刷新恢复；不是业务API失败。另有CLI语法/命令适配错误，修正后继续。以上不隐藏，也不作为应用功能通过或失败的替代证据。

## 位置冲突修复补验（2026-10-27）

修复范围仅为 `frontend/src/pages/courses/usePositionSync.ts` 和新增 `frontend/src/test/position-conflict-recovery.test.tsx`。恢复请求显式使用本次GET返回的revision，并保存本地待写的block_id、offset_ratio和勾选集合；成功后采用PUT返回的新revision。读取失败时不使用React Query保留的旧data写入，再次冲突不自动重试；切节后的迟到GET/PUT不覆盖新节。增加旧摘要不得回退覆盖已成功PUT revision的保护。

新增6项test_mock回归：11→GET12→PUT12→13及后续消费13、本地块内offset保留、GET失败保留输入且不PUT、再次409等待用户明确恢复、切节后迟到GET不得重放、切节后迟到PUT不得覆盖。修复前6项均失败，修复后全部通过；不删减原测试。

| 修复后检查 | 实际结果 |
|---|---|
| 位置恢复及课程中心专项Vitest | 3个文件，43 passed，0 failed，3.53s |
| 完整Vitest | **31个文件，209 passed，0 failed，11.17s** |
| `npx tsc -b` | 通过 |
| `npm run build` | 通过，Vite 9.84s；保留已有大chunk提示 |
| `git diff --check` | 通过 |

真实补验复用现有0010隔离环境和生产构建，使用隔离教师账号的学生视角小节/位置接口，未新增或执行迁移。只通过真实位置API准备测试游标，不直接修改SQL数据；无网络mock或模型调用。另一真实HTTP会话模拟其他窗口写入，Edge浏览器得到以下结果：

1. 初始读取revision=11，另一会话写入后服务端为12；浏览器以旧11写入触发预期409。
2. 点击“以服务器进度保存我的勾选”，GET返回12；后续PUT明确使用12，成功200，返回新revision=13。
3. 本地代码块定位、offset和已阅集合与PUT结果一致，没有被GET返回的旧服务器游标覆盖。
4. 刷新后按服务器恢复阅读位置，已阅标记仍正确（本次确认1个块），界面显示已同步；390px截图与页面快照保留。

证据：[browser-acceptance.json](../outputs/i4-position-fix-20261027/browser-acceptance.json)，其中initial_revision=11、recovery_get_revision=12、recovery_put_revision=12、saved_revision=13，local_block/read_marks/offset_preserved均为true、refresh_read_marks=1。对应GET/PUT原始记录、刷新快照、截图及测试日志位于 `outputs/i4-position-fix-20261027/`。隔离库Submission、MasteryEvidence、KnowledgeState计数仍为0；没有正式评测或虚构学习证据。

**位置冲突恢复阻塞项已解决；这只覆盖本次修复，不代表剩余集成场景或完整I4通过。** 修复时未修改后端、数据库结构、.env或正式小节学伴协议，未提交、推送、合并或同步worktree。原验收文档当时保持不变，本次才补入修复结果；本次仅修改两份文档，不重跑或扩大历史验收。

## 剩余集成场景真实验收（2026-10-27）

起点为 `master / 0b19717`，仍有原4项未提交变更；本次保留位置修复及6项测试原样，只追加两份验收文档。复用此前已迁移至0010的带标记隔离库，以SQLite只读backup另建 `outputs/i4-remaining-20261027/live.db`，未执行迁移，不连接开发库。真实应用在18086、真实浏览器访问18087验收代理；代理只转发真实上游响应，再按测试指令截断或暂扣响应，不生成业务JSON、评测结果或权限状态替代服务。

| 场景 | 结果 | 实际证据与边界 |
|---|---|---|
| OJ往返、关联、提交归属及状态刷新 | **PASS** | 隔离学生从4.2进入真实关联problem-005，在Monaco编辑并正式提交；真实Judge0返回runtime_error、pass_ratio=0.75，非AC。返回原小节显示“最近评测：运行异常”和真实观测；摘要latest ID与提交一致，本人读取200，另一账号404；隐藏用例ID未进入公开结果 |
| 写入成功但响应丢失 | **PASS** | 实际上游PUT以revision13成功提交到14；代理截断原200响应体并关闭连接，页面进入“结果待确认”。点击核对仅发GET，页面确认已保存，revision仍14，浏览器PUT数量核对前后均2（含此前探测），没有额外写入 |
| 打开小节后资料撤回 | **PASS** | 真实教师资料PUT撤回；学生正文200/unavailable且lesson=null。浏览器下一次可见页轮询后，11个正文块、12个引用展示区及检查输入/学伴区域全部清除。恢复发布后正文回读，旧输入为空 |
| 打开小节后权限丢失 | **PASS** | 新隔离副本中撤销该学生的一条真实选课记录，摘要与正文404；浏览器显示权限错误，正文、引用、输入及学伴区域均为0。当前没有选课撤销管理API，故本项为明确的隔离SQL权限故障注入，随后按原行完整恢复，非模拟HTTP响应 |
| 切节后释放旧位置PUT | **PASS（限定范围）** | 实际上游旧节PUT已成功到revision15，代理暂扣响应；浏览器从有正文while切到正文待补的for节，之后释放原200响应并实际送达。新节仍显示自己的未配正文404状态，没有旧正文、学伴或“位置已同步”标记覆盖 |
| 两个均有正文的小节之间的迟到响应 | **BLOCKED** | 本隔离发布版只有1个available正文节。没有编造第二节正文或扩大到新内容生成；本项仍需第二个真实审核发布样本，不能据上一行推断通过 |

OJ提交标识为 `a7e6910a4c144ea89f3765ec30d3a397`，judge_mode=judge0。仅调用现有Judge0评测通道处理该条排队提交一次，没有宿主机执行、TestJudge、额外学生重提或模型/路线调整worker。非AC是本次真实终态，未将其改写为通过，也未进一步排查该运行异常的根因。返回小节走已有来源链接，实际学习摘要回读对应提交；没有宣称链接额外携带了submission参数。

本轮前隔离库Submission/MasteryEvidence/KnowledgeState均0；结束后分别为1/1/2，均由上述真实正式评测产生。未知写、正文阅读及撤回/恢复没有增加评测或掌握度证据。资料published与knowledge_ids、被撤销的选课原行已恢复；隔离库外键检查无错误。

故障注入的证据范围：

- 未知写的首次“完全关闭连接”探测未使页面进入未知状态，不能据此算通过；改为上游成功后截断真实响应体，才验证到待确认→手动GET核对→已同步。故障记录保留两次探测。
- 迟到PUT暂扣的是实际200响应，切节后显式释放，代理记录released=true、downstream_delivered=true；没有返回构造的旧小节数据。
- OJ与未知写在真实可见Edge中操作。撤回检查前可见窗口出现小节外导航，首次没有形成有效浏览器验收；恢复资料后改用独立无头Edge重验撤回、权限丢失及迟到响应。无头Edge仍加载真实生产页面/接口，UA与实际DOM结果可核对，不能将最初错误页面的探测记成通过。
- 预检服务最初从outputs目录启动，未按常规工作目录读到运行时配置；从backend目录重启后，真实探测Judge0 ready、C (GCC 9.2.0)/language50。没有修改.env或猜测服务地址。Monaco最初的鼠标点击被其绘制层拦截，之后通过真实编辑器焦点与键盘输入完成提交，没有调用编辑器内部模型赋值。

证据目录：[本轮汇总](../outputs/i4-remaining-20261027/results.json)。分项为 `oj-result.json`、`unknown-result.json`、`withdraw-permission-result.json`、`late-result.json`；原始证据含oj-source/oj-finished/oj-returned.txt、judge-result.json、submission-ownership.json、unknown-truncated-pending/unknown-reconciled.txt、核对前后网络记录、fault-events.json、withdrawn-api.json、permission-lost-api.json、相应浏览器脚本日志与快照、late-new-section-before/after.txt、late-network.txt及output/playwright截图。凭据、数据库和私有登录日志仅在忽略目录保存，不提交。

## 当前停止点及待验收项目

| 项目 | 当前状态 |
|---|---|
| 位置冲突恢复 | 已解决：6项新增自动化及上述真实浏览器链路通过 |
| 真实DeepSeek、Embedding小节问答 | **待验收**；已有test_mock结果不能代替真实服务 |
| 真实Judge0执行及本次OJ浏览器往返 | **PASS**，真实非AC终态及学习状态回读见上节；不代表运行异常根因已排查或Judge0稳定性全验通过 |
| 未知写结果：上游成功、响应截断、手动GET核对 | **PASS**，无额外PUT；其他长期离线/超时变体仍**待验收** |
| 再次并发冲突等扩展恢复场景 | **待验收**；既有自动化通过，不能当本轮真实浏览器结果 |
| 浏览器资料撤回与选课权限丢失 | **PASS**，正文/引用/交互清除及权限/资料恢复已验证 |
| 切节迟到位置PUT：有正文→正文待补 | **PASS（限定范围）**；两个均有正文的小节之间切换为**BLOCKED**，待补真实发布样本；其他旧GET等变体仍**待验收** |
| LessonTutor正式协议、共享聊天类型及小节学伴端到端 | 待正式接入，端到端**待验收**；发送入口仍待接入/禁用 |
| 完整I4退出及部署 | **待验收**；开发库部署迁移另待授权，不因隔离验收通过而自动执行 |

剩余集成检查尚未全部完成，尤其双正文切节样本、正式小节学伴协议和真实DeepSeek/Embedding问答。继续保持不提交、不推送、不合并、不快进两个特性worktree，等待用户安排；不沿用已解决的冲突问题作为当前阻塞，也不将本次限定场景PASS扩大为完整I4放行。

本机原始证据均在忽略目录 `outputs/i4-integration-20261027/`：两轮后端、前端、TypeScript/build日志，migration-audit.json、live-migration.json、api-audit.json、browser-conflict*.txt、conflict-refetch-response.txt、conflict-retry-request.txt、conflict-retry-response.txt、browser-requests.txt及output/playwright截图。数据库、随机凭据和私有登录日志不得提交。
