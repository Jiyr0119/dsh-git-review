# Roadmap

> 基线:**v0.3.0** · 目标平台:**DSH 0.2.2-rc.5**(npm `latest`)

本文件只写**已核对平台能力**的条目,不为了加功能而加功能。条目按「风险低 → 价值高」排序。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 能力 | 审阅 + 文件/hunk 级暂存、放弃改动、提交;基线比较与分支切换(不 push、不碰网络);过滤、搜索、键盘、自动刷新 |
| 数据通道 | 平台 `ctx.subprocess` 跑 git;`gitReview` Typert Remote(status / diff / stage / unstage / stageHunk / unstageHunk / discard / commit / branches / switchBranch) |
| 安全 | 真实路径根白名单(含符号链接)+ `--literal-pathspecs` + 仓库相对路径校验 + argv 数组 + 15s 超时;hunk 由 Host 重拼、经 stdin 交给 git |
| 质量 | 136 个用例(含真 git 集成 + hunk/基线端到端 + Remote 安全边界)/ typecheck / build / smoke 全绿 |
| 发布 | 0.3.0 起 tag 驱动(OIDC trusted publishing + provenance) |

已知取舍:工作区若是更大仓库的子目录,会拒绝(`outside-workspace`)而不是越界读父目录。

## 1. 下一步 / Next

### ✅ 0.3 — 逐 hunk 暂存(已完成)

- Host:`stageHunk` / `unstageHunk` 按序号切出 hunk,经 stdin 交给 `git apply --cached`,`--reverse` 取出;
  客户端只发序号,不信任 patch 文本;
- Client:每个 hunk 一个按钮,暂存侧显示「取消暂存此块」;
- 验收已覆盖:改两处分散的行,只暂存第二个 hunk 后 `git diff --cached` 只含该段
  (`test/hunks.integration.test.ts`)。

剩余的 hunk 级动作只有「放弃单个 hunk」——整文件的 `discard` 已经有了,粒度更细的版本放到 0.4。

### ✅ 0.3 — 基线比较(已完成)

- `status` / `diff` 接受 `base`,Host 用 `git diff --name-status -z <base>` 出列表、`git diff <base> -- <path>` 出 diff;
- UI 顶部「对比」下拉:工作区 / HEAD / HEAD~n / 各本地分支;基线视图只读(暂存、hunk、提交都隐藏),
  避免把「基线与工作区的 patch」误当成可应用的索引 patch;
- 验收已覆盖:上一提交的累计改动 + 工作区改动出现在同一条 diff 里(`test/branches.integration.test.ts`)。

### ✅ 0.4 — 分支信息与切换(已完成)

- Host:`branches`(for-each-ref + `branch --show-current`)与 `switchBranch`(`git switch <name>`);
- 客户端顶部下拉切换分支;未提交改动能否带走交给 git 判断,冲突时把 git 的拒绝原样展示(不抢占、不 `--force`);
- 修订参数校验:不允许以 `-` 开头,杜绝 `--output=<file>` 之类的选项注入。

### ✅ 大 diff(已完成)

- 被截断的 patch 出现「显示更多」:字节预算 ×2(上限 4 MiB,即 stdout 上限),渲染行预算同步 ×2(上限 20000 行);
- `DiffPayload.limit` 回传实际生效的预算,客户端据此翻倍,不需要猜 `maxDiffBytes` 的配置值;
- 二进制文件仍显示 git 自己的 `Binary files … differ` 提示,不做图片预览(留待需要时再说)。

### 0.4 — 提交历史 · 规模 S

- 列表头展示最近提交(subject + 短 hash),amend 时预填上一条说明;
- 验收:勾选 amend 后,说明框自动带出上一次提交的 subject。

## 2. 明确不做 / Non-goals

- ❌ `push` / 远端操作 / PR 创建 —— 这类动作的风险与网络依赖不适合放进审阅面板。
- ❌ 合并冲突编辑器 —— 平台与 git 自身的工具链更合适。
- ❌ 自建终端或调用 shell 字符串 —— 所有命令必须是 argv 数组。
- ❌ 在工作区之外读文件(即使仓库根在父目录)。

## 3. 持续工程 / Ongoing

| 类别 | 事项 |
|---|---|
| 平台漂移 | 每次 DSH rc 后重跑 `test/typecheck/build/smoke`;核对 Remote SRC 反射的约束(方法参数必须是简单标识符) |
| 真实仓库验证 | 用一个有 submodule、CRLF、重命名的仓库跑一遍,补进集成测试 |
| 安全 | 新增任何写操作都必须重新解析 worktree root 并重查白名单 |
| 发布 | 版本号 + CHANGELOG 同一次提交;tag 与版本号一致 |
