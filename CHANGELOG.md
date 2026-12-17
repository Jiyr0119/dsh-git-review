# Changelog

## [0.6.1] - 2026-12-17

### 修复 Fixes

- **npm 包页误用中文 README** — npm 的 readme 探测会匹配 `{README,README.*}`,发布机上选中了 `README.zh.md`,
  导致 npm 主页面是中文版、顶部英文链接失效。中文 README 移到 `docs/README.zh.md`,包根只保留 `README.md`。
- **README 截图在 npm 页面的加载** — 主 README 的六张截图改用 `raw.githubusercontent.com` 绝对地址,
  避免 npm 对相对路径的解析差异;图片仍随 `docs` 打包,本地文件与生成脚本不变。

### 测试 Tests

- `docs.test.ts` 按文档所在目录解析相对图片、识别 raw 绝对 URL,并断言包根不再出现第二份 `README.*`;
  全量 197 条、typecheck、build、smoke、`check:ui`(14 页)全绿。

## [0.6.0] - 2026-12-17

### 新增 Added

- **专业化的审阅面板** — 外观与信息层级重做,全部沿用平台 token(12 px UI 字阶、0.5 px 细线、8 px 圆角、
  平台 diff 配色),不再只靠裸文本区分状态:
  - 文件行带家族着色的状态徽标(新增/修改/删除/重命名/未跟踪/冲突),列表按整行高度计算高度,不再把某一行
    切掉一半;7 行以上在框内滚动,给 diff 留出空间。
  - diff 增加**新旧两侧行号**、整行着色的新增/删除背景、左侧色条与**逐文件 `+N −M` 统计**;hunk 头的
    「暂存/取消暂存此块」固定在可视区右侧,长 hunk 头不再把按钮挤出屏幕。
  - 长行**换行开关**(不丢滚动位置)、只读对比的**「回到工作区」**按钮、成功提示 5 秒后自动消失。
  - 键盘:`⌘/Ctrl+Enter` 提交、`/` 聚焦筛选、方向键继续在文件间移动;提交区标签对读屏保留、视觉上收进
    placeholder,给 diff 让出高度。
  - 加载骨架、空态图标、错误/过期/只读三条状态横幅,全部用不透明平台 token,浅色主题文本 ≥4.5:1。
- **纯函数化的 diff 渲染** — 新增 `src/client/diff.ts`(行号、统计、状态家族),由 `test/diff.test.ts`
  覆盖编号、截断、marker 行与 `---` 头误判。

### 修复 Fixes

- **`check:ui` 在中文/日文等文案下崩溃** — 指标 JSON 经 `btoa` 编码时遇到非 Latin-1 字符会抛错;改为先
  UTF-8 编码再 base64。
- **`check:ui` 采样到颜色过渡中间态** — 门禁场景禁用过渡/动画,断言读到的是静止状态而不是 120 ms 渐变中的一帧。

### 测试 Tests

- 新增 5 条 DOM 用例(行号与统计、换行开关、`⌘/Ctrl+Enter`、`/` 聚焦、只读一键返回)与 9 条 diff
  纯函数用例;全量 196 条、typecheck、build、smoke、`check:ui`(14 页)全绿。

## [0.5.1] - 2026-12-15

### 变更 Changed

- **适配 DSH 0.3.0-rc.1** — `engines.dsh` 从 `>=0.2.2-rc.5 <0.3.0-0` 改为 `^0.3.0-rc.1`。
  0.3 的安装检查会拒绝旧范围,插件因此在桌面/Web profile 里显示为「不兼容」并被跳过;
  新范围同时接受 0.3 的后续 rc 与 0.3.0 正式版。
- **Node 下限跟随平台** — `engines.node` 改为 `^24.22.3 || >=26.13.1`,与 DSH 0.2.3-alpha.1 起的
  运行时要求一致;CI 的 `node-version` 固定为 24.22.3。
- **React 19 类型** — Web/Desktop 客户端自 0.2.3-alpha.2 起运行 React 19,全局 `JSX` 命名空间已移除。
  入口组件改用 `import type { JSX } from 'react'`;`@types/react` / `@types/react-dom` 升到 19.3,
  `react` / `react-dom` 升到 19.3.1(peerDependency 同步)。
- **平台包版本** — `@deepseek-ai/cordis` 升到 ~4.2.0,`@deepseek-ai/dsh-typert-protocol` 与
  `@deepseek-ai/dsh-subprocess` 升到 0.3.0-rc.1(Typert Remote 与 subprocess 席位签名未变)。
- **客户端注入清单** — `dsh.client.inject` 补上 0.2.3-alpha.2 起变为 immediately 动态包的
  `ui-slots` / `ui-primitives` / `ui-dockkit`,右侧栏 tab 的 body 与 title 槽位经由它们注册。

### 测试 Tests

- `assembly.test.ts` 改为断言新的 DSH/Node 范围,并新增注入清单与 React 19 peer 的用例。
- 182 个用例、typecheck、build、smoke、`check:ui`(14 页,真实 Chrome + React 19)全绿。

## [0.5.0] - 2026-12-03

### 新增 Added

- **hunk 身份校验** — `stageHunk` / `unstageHunk` 现在除了序号还带所显示 hunk 的 64-bit FNV-1a digest;Host
  重读 diff、切出同一 hunk 后比对,文本变了就返回 `stale-hunk`(8 语言),不写索引,客户端自动重读。
  这条堵的是「显示后文件在别处新增了靠前的 hunk,旧序号指向另一块」的静默错暂存。
- **diff 新鲜度** — 每 4 秒的轮询不但重读 status,还重读当前打开的文件:状态字母没变的编辑也会更新;
  patch 文本没变时保留原对象,滚动位置、焦点与「显示更多」预算都不受影响。窗口重新获得焦点时也会重读。
- **过期可见** — 轮询失败或 patch 重读失败时显示「可能不是最新」提示,而不是继续假装当前;
  手动刷新不再把列表清空闪烁,失败也保留上一次的文件列表。
- **对比最近提交** — 历史列表的每一行可以直接作为对比基线(本地 commit,只读),对比下拉同步列出这些 commit。
- **冲突文件保护** — 未合并路径显示「冲突」标签与说明,隐藏 hunk 按钮(combined diff 无法 apply);
  `git add` 仍可用,并说明它只标记已解决、不清除冲突标记。`splitPatch` 不再把 `@@@` 段当 hunk。
- **HEAD 跟踪** — 解析 `git status` 的 `# branch.oid`;别处提交后历史、amend 目标与分支列表自动刷新。
- **窄栏布局** — 列表限高、patch 在框内滚动、提交区常驻底部;新增 `pnpm check:ui`:用真实 Chrome 在
  420×800 下渲染 14 个页面(六张截图场景 + 8 语言),断言无横向溢出、提交按钮在首屏、按钮文字不折行、
  patch 外文本 ≥4.5:1。

### 修复 Fixes

- **放弃改动的确认可被双击击穿** — 同一按钮 arm→confirm,双击等于一次误操作;现在忽略 `detail > 1`。
- **旧 patch 上的 hunk 按钮仍可点** — 重读期间禁用并加点击守卫(0.4.1 已修,本版补测试)。
- **未跟踪文件被隐藏时说「工作区干净」** — Host 回传 `hiddenUntracked`,面板显示被隐藏的数量。
- **对比模式的空态沿用了「工作区干净」** — 只读对比现在说「与基线相比没有改动」。
- **轮询可叠加** — 单飞 + status ticket:慢 `git status` 不再堆叠,旧响应也不会覆盖新结果。
- **未跟踪徽标 4.2:1** — `??` 改用 `label-secondary`;蓝色只留给 diff 的 hunk 头。

### 变更 Changed

- **可访问性** — 筛选用独立的组标签(不再借用「全部」)、hunk 按钮播报「第 n/m 块」、路径有 `title`、
  历史行是真正的按钮并有焦点态。
- **文档** — 两份 README 更新实时/对比/冲突/布局描述,新增 Feedback 入口;发布清单加入 `pnpm check:ui`。

### 测试 Tests

- 181 个用例:新增 hunk digest 的复现/误配/格式/匹配用例(真 git + fake seam)、新鲜度与单飞轮询、
  冲突文件、HEAD 变化、隐藏未跟踪、对比空态、历史行对比;`check:ui` 覆盖 14 个页面。

## [0.4.1] - 2026-12-03

### 修复 Fixes

- **写操作后旧 patch 仍可点击** — 0.4.0 为了保留滚动位置,让 patch 在重读期间不卸载;但 `busy` 在重读开始前
  就复位,旧 patch 上的「暂存此块」仍然可点,客户端会拿着基于旧内容算出的 hunk 序号去请求一个已经开始变化的
  仓库。现在重读期间 hunk 按钮禁用,点击处理里也加了守卫(双击/排队点击都不会穿过)。
- **放弃改动的二次确认可被双击击穿** — 「放弃改动」与「确认放弃」是同一个按钮,快速双击会在两帧内完成
  arm + confirm,一次手滑就丢掉工作区改动。现在忽略 `detail > 1` 的点击,确认必须是一次独立点击;
  arm 仍会在 4 秒后自动撤销。
- **提交成功提示在浅色主题几乎不可读** — `.notice` 用的是 `state-success-primary`(白底约 2.28:1)。
  改用 `label-secondary`(约 5.8:1);绿色仍只用于 diff 的新增行,不把状态色当正文色。

### 测试 Tests

- 163 个用例:新增「重读期间 hunk 按钮禁用」「双击不触发放弃」两条 DOM 用例。

## [0.4.0] - 2026-12-02

### 新增 Added

- **最近提交** — 新增 `log` Remote:`git log -n <1…20> --format=%h%x00%s`,Host 侧夹紧条数,空仓库(未出生 HEAD)
  返回空列表而不是报错;面板头部一条可折叠的「短 hash + subject」,点开是最近 10 条。
- **amend 上下文** — 勾选 amend 时自动带出上次提交的 subject(只填空白草稿,不覆盖已输入内容),并显示
  「将修正 `abc1234 …`」;说明留空时提示会沿用上一次说明;提交成功或切换分支后开关复位,下一次是普通提交。
- **失败文案本地化** — 9 个 Remote 错误码与 `no-remote` ×8 语言;`write-failed` / `failed` 仍附加 git 的第一行 stderr,
  其余给出可读的一句话。

### 修复 Fixes

- **写操作后丢失审阅位置** — 暂存/取消暂存会先清空 diff,导致 patch 整块卸载:滚动回顶部、焦点掉到 body,
  连续暂存第 2、3 个 hunk 要重新找位置。现在重读期间保留旧 patch(原地更新),滚动位置保留,
  焦点回到对应 hunk 按钮(块没了则落在 diff 容器)。
- **刷新重置「显示更多」预算** — 自动刷新/写操作后用当前字节预算重读,不再退回 `maxDiffBytes` 的初始值。
- **只读对比模式下切换分支失败没有任何提示** — notice 只在提交框内渲染,而对比模式把提交框整块隐藏。
  notice 现在移到头部下方,错误用 `role="alert"`,两种模式都可见。
- **浅色主题次级文字对比度不足** — `label-caption` 在浅色主题白底上只有约 2.2:1;`.meta`、`.tag`、`.diffMeta`、
  计数、字段标签与 chip 全部改用 `label-secondary`(约 5.8:1)。新增/删除行的绿/红与 hunk 头的蓝来自平台
  `state-*` token,仍低于 4.5:1,已列进 ROADMAP,需要平台侧可访问 token。
- **长行 diff 无法用键盘横向滚动** — `.patch` 现在可聚焦(`tabIndex=0`)并有 `aria-label`。
- **外部切换分支后下拉列表过期** — 轮询发现 HEAD 变了就重读分支列表。

### 变更 Changed

- **面板** — 提交框上方的说明区新增最近提交与 amend 目标;历史读取只在挂载、提交成功、切分支与 HEAD 变化时发生,
  不进入 4 秒轮询(每次轮询仍只有一次 `status`)。
- **文档** — 两份 README 的 amend/实时两节改写为实际行为,补「历史读取」的安全行,模块图与 Remote 方法数
  (11 个)对齐;ROADMAP 重写 0.4/0.5,逐 hunk 放弃改为条件项并说明理由。

### 测试 Tests

- 161 个用例:新增 `log` 的 argv/解析/夹紧/空仓库单测与真 git 集成(`test/log.integration.test.ts`),
  DOM 覆盖预填、不覆盖草稿、关闭复位、提交后复位、只读模式错误可见、focus/scroll 保持。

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
