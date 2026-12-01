# Roadmap

> 基线:**v0.2.0** · 目标平台:**DSH 0.2.2-rc.5**(npm `latest`)

本文件只写**已核对平台能力**的条目,不为了加功能而加功能。条目按「风险低 → 价值高」排序。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 能力 | 只读审阅 + 暂存/取消暂存/提交(不 push、不碰网络) |
| 数据通道 | 平台 `ctx.subprocess` 跑 git;`gitReview` Typert Remote(status / diff / stage / unstage / commit) |
| 安全 | 真实路径根白名单(含符号链接)+ `--literal-pathspecs` + 仓库相对路径校验 + argv 数组 + 15s 超时 + 4 MiB 输出上限 |
| 质量 | 83 个用例(含真 git 集成 + Remote 安全边界)/ typecheck / build / smoke 全绿 |
| 发布 | 0.2.0 起 tag 驱动(OIDC trusted publishing + provenance) |

已知取舍:工作区若是更大仓库的子目录,会拒绝(`outside-workspace`)而不是越界读父目录。

## 1. 下一步 / Next

### 0.3 — 逐 hunk 审阅与回退 · 规模 L

现在只能整文件 diff / 整文件暂存。真正做代码审阅的人需要 hunk 级操作:

- Host:把 `git diff` 的 hunk 切开(已有 unified diff 渲染,解析 hunk 头即可),新增 `applyHunk(request)`;
- Client:每个 hunk 一个「暂存此 hunk」按钮;实现方式可以是 `git apply --cached <patch>`;
- 风险:hunk 边界与空白/CRLF 处理;必须先在临时仓库用真实 patch 写集成测试;
- 验收:改三处分散的行,只暂存中间那一个 hunk,`git diff --cached` 只含该 hunk。

### 0.3 — 基线比较 · 规模 M

- `diff` 增加 `base?: string`(`HEAD~N` / 分支),Host 用 `git diff <base> -- <path>`;
- UI 顶部加「比较对象」下拉(默认工作区);
- 验收:选择 `HEAD~1` 后,列表与 diff 都反映上一提交以来的累计改动。

### 0.4 — 分支信息与只读切换 · 规模 M

- Host:`git branch --format` + `git switch <name>`(仅当工作区干净,否则拒绝并说明原因);
- 先只读展示分支列表,切换作为独立一步;
- 验收:脏工作区时切换被拒绝且给出可读原因;干净时可切换并刷新状态。

### 0.4 — 大 diff 与二进制 · 规模 S

- 已按 `maxDiffBytes` 截断,但截断后只显示头部;补一个「显示更多」或按 hunk 懒加载;
- 二进制/图片文件明确提示而非空白 patch(现在未跟踪二进制会落到提示分支);
- 验收:5 MB 的 lockfile 改动不卡顿,能定位到前 256 KB。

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
