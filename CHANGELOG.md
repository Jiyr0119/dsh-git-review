# Changelog

## [0.3.1] - 2026-12-02

### 文档 Docs

- **README 截图** — 中英两份 README 增加「截图」小节:工作区审阅、浅色主题、只读基线比较各一张,
  按右侧栏 420 px 宽度在 2× 下截取。截图由 `pnpm screenshots` 从发布用的 `Panel` 组件配合固定仓库
  状态渲染(主题色取自 DSH Web 客户端的 token),不是手绘的示意图;`scripts/screenshot/` 是生成器,
  需要本机 Google Chrome。

### 修复 Fixes

- **浅色主题下筛选计数几乎不可见** — `.count` 用的是 `--dsw-alias-label-dimmed`(浅色主题里是
  `rgb(225,229,238)`,等于背景色)。改用 `label-caption`,两种主题下都可读。
- **长标签被挤成竖排** — `放弃改动` / `取消暂存` / `暂存此块` 这类按钮是 flex 项且默认可收缩,
  在中文(以及日文)文案下按钮文字会折断成两行。`.action`、`.danger`、`.commitButton` 现在
  `flex: none` + `white-space: nowrap`,路径改为省略号。

## [0.3.0] - 2026-12-01

### 新增 Added

- **修正提交(amend)** — 提交框旁的复选框走 `git commit --amend`;说明留空则 `--amend --no-edit`,
  为空也允许只改提交元数据。
- **大 diff 的「显示更多」** — 被 `maxDiffBytes` 截断时,按钮把字节预算翻倍(上限 4 MiB),同时提高渲染
  行预算(上限 20000 行);`DiffPayload.limit` 回传实际生效预算,客户端不用猜配置。
- **基线比较** — 顶部「对比」下拉把列表和 diff 切到某个分支或 `HEAD~n`:显示自那以来的已提交、已暂存与
  未跟踪改动,基线视图只读;工作区视图保留全部写操作。
- **分支** — `branches` / `switchBranch` 两个 Remote:顶部列出本地分支并用 `git switch` 切换,未提交改动
  挡路时把 git 的拒绝信息原样展示。修订参数不允许以 `-` 开头,避免选项注入。
- **按 hunk 暂存 / 取消暂存** — patch 里每个 hunk 一个按钮。客户端只发序号,Host 重读 diff、切出该 hunk,
  经 stdin 交给 `git apply --cached`(取消暂存加 `--reverse`);patch 文本从不来自 wire。
- **放弃改动** — 丢弃单个路径的工作区改动(`git restore --worktree`,未跟踪文件用 `git clean -f`),
  需要二次确认,索引不受影响。
- **过滤 / 搜索 / 键盘** — 列表按侧别筛选(全部 / 已暂存 / 未暂存),按路径搜索,上下方向键在行间移动。
- **自动刷新** — tab 可见时每 4 秒静默重读 status(指纹不变则不重渲染);隐藏或不可见时停止轮询。

### 修复 Fixes

- **符号链接可绕过根白名单** — 白名单与请求根现在都先过 `realpath`,`diff` / `stage` / `unstage` / `commit`
  也跟 `status` 一样重新解析 worktree root。工作区内的链接不能再指向工作区外的仓库;反过来,通过链接
  打开的工作区不再误报 `outside-workspace`。
- **pathspec 魔法绕过"单文件"语义** — 所有 git 调用带全局 `--literal-pathspecs`,`:(glob)**` 之类的
  路径只当文件名,无法一次暂存整棵树;`parseRelPath` 在 Windows 上额外拒绝 `\`。
- **未跟踪目录显示为空** — status 改用 `-uall`,新建目录按文件逐条列出并渲染成 patch,不再只剩一句
  "没有 diff"。

### 变更 Changed

- **面板** — `MM` 文件可在「工作区 / 已暂存」之间切换;diff 请求带序号,过期响应不再覆盖当前行;
  暂存/取消暂存后自动重读当前文件的 diff。
- **文档** — 指南页八种语言的 "只读" 描述、`docs/checklist.md` 的模块路径、`docs/publishing.md` 的
  `private` 说明已与实现对齐;smoke 的报错文案改为 `/git`。

### 测试 Tests

- 新增 `test/roots.test.ts` 与 `test/remote.test.ts`:真实路径白名单、符号链接、每次调用的 argv、
  错误码映射(此前 `host/remote.ts` 没有单测)。
- 集成测试补未跟踪目录与 literal pathspec;DOM 测试补两侧切换与响应竞态。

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
