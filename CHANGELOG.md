# Changelog

## [0.2.0] - 2026-12-01

### 新增 Added

- **tag 驱动的 npm 发布** — 推 `v*` tag 即触发 test / typecheck / build / smoke,校验版本一致后用 OIDC
  trusted publishing + `--provenance` 发布。
- **ROADMAP.md** — 已核对的能力边界、下一步(hunk 级审阅、基线比较、分支信息、大 diff)与明确不做的事。

## [0.1.1] - 2026-12-01

### 修复 Fixes

- **重新发布** — 0.1.0 的注册表元数据已写入(dist-tags、版本条目),但 tarball 一直 404、无法安装;
  该版本重发会被 `E409 previously staged version` 拒绝,因此以 0.1.1 重新发布同一份代码。

## [0.1.0] - 2026-11-30

### 新功能 Features

- **只读审阅闭环** — 右侧栏原生 tab(`git-review` kind):`git status --porcelain=v2 --branch -z` 解析出分支、
  ahead/behind 与逐文件状态,点行加载 `git diff`(工作区)或 `git diff --cached`(索引)的 unified patch,
  按 `+` / `-` / `@@` 着色,超过 `maxDiffBytes` 截断。
- **未跟踪文件** — 通过 `git diff --no-index -- /dev/null <path>` 渲染成全新增 patch;取不到内容时退化为提示。
- **暂存 / 取消暂存 / 提交** — `stage` / `unstage` / `commit` 三个 Remote,每次写入返回刷新后的 status;
  提交说明 1–4000 字符、拒绝控制字符、作为独立 argv 传递,不使用 `--no-verify`。
- **设置** — `maxDiffBytes`、`showUntracked` 为 `Config` volatile 字段,设置页热改即生效。
- **八种语言** — zh/en/ja/es/fr/de/ru/pt,key 集合由测试锁定。

### 安全 Safety

- 仓库根用 `git rev-parse --show-toplevel` 解析,且必须落在允许的工作区内;否则 `outside-workspace`。
- 路径只接受仓库相对路径(拒绝绝对路径、`.`/`..`、NUL、超长)。
- 所有命令走 argv 数组,不经过 shell;每次调用 15s 超时、4 MiB 输出上限、patch 按字节预算裁剪。
- 根白名单 = 已登记工作区 ∪ 部署工作区根 ∪ 调用会话 cwd;取不到即拒绝。

### 测试 Tests

- 49 个用例 / 6 个文件:porcelain 语法(含 NUL、重命名、未合并)、路径守卫、patch 截断、
  提交说明校验、locale 一致性、DOM 12 例,以及真 git 集成(状态、diff、暂存/取消/提交、未跟踪 patch)。
