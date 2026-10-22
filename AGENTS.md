# AGENTS.md — 仓库协作约定

> 本文件面向所有在此仓库工作的 AI 助手 / 自动化工具。开始提交或推送前请先读完。

## 仓库信息

| 项 | 值 |
|---|---|
| 本地路径 | `D:\CPathEval` |
| 远程（SSH） | `git@gitee.com:wushuanghan/cpath-eval.git` |
| 远程（HTTPS） | `https://gitee.com/wushuanghan/cpath-eval.git` |
| 主分支 | `master` |
| 托管平台 | Gitee（非 GitHub，请勿提交 PR 到 GitHub） |

## 认证方式

- **本机运行**：已配置 SSH 密钥 `~/.ssh/id_ed25519`，`git@gitee.com` 免密可用，直接 `git push` 即可，**无需令牌、无需询问密码**。
- **云端 / 网页版 AI 无法直接推送**：这类环境请只输出待执行的 git 命令，交给用户在本机执行；不要尝试反复重试网络推送。

## 提交身份

已全局配置，正常使用即可，不要擅自修改：

```
user.name  = wushuanghan
user.email = wushuanghan@user.noreply.gitee.com
```

## 硬性约束

1. **禁止 force push**。尤其禁止 `git push -f` / `--force-with-lease`，除非用户明确要求。
2. **推送前先比对远程**。用户会直接在 Gitee 网页端增删文件，本地与远程可能分叉。推送前执行：
   ```bash
   git fetch origin
   git rev-list --left-right --count master...origin/master
   ```
   若输出为 `N  M` 且两侧都非 0（各有独有提交），**停下来询问用户保留哪一边**，不要自行 merge 或 rebase 覆盖。
3. **不要提交 `.workbuddy/`**。该目录存放本地缓存与助手记忆，已在 `.gitignore` 中排除，不要用 `git add -f` 强行加入。
4. **不要提交密钥、令牌、`.env` 等敏感文件**。
5. **保持 LF 换行**。仓库已设 `core.autocrlf=input`，不要改成 `true`，否则会产生整文件 diff。
6. 不要修改 `.git/config` 中的 remote 地址。

## 标准工作流

```bash
cd /d/CPathEval

# 1. 先同步
git pull --rebase origin master

# 2. 正常改代码、加文件
git add .
git commit -m "type: 简明描述"

# 3. 推送
git push origin master
```

提交信息建议用前缀：`feat:` 新功能 / `fix:` 修复 / `docs:` 文档 / `refactor:` 重构 / `chore:` 杂项。

## 辅助仓库内容

`.workbuddy/memory/` 下有按日期记录的项目工作日志，若需了解历史决策背景**可以读取**，但不要提交或修改。

## 开发环境与验收补充

- Python 环境统一使用 Miniconda 的 `cpatheval`，不创建 venv/virtualenv。
- 后端在 `backend/` 执行；前端在 `frontend/` 执行，运行步骤见 README。
- 数据库结构通过 Alembic 管理；`app/migration_schema_v1.py` 是初始迁移冻结快照，不随模型演进修改。
- 真实应用只能使用 Judge0 运行代码，禁止宿主机执行或悄悄启用 mock。测试 mock 必须标记 `test_mock`。
- 资源保留来源与演示标记；不预置假学生成绩。隐藏测试不能出现在学生结果、对话上下文或日志中。
- 改动后执行 Pytest、Ruff、前端测试及 build；外部服务验证和未验收情况写入 `docs/IMPLEMENTATION_STATUS.md`。
