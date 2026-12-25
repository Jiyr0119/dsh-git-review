# dsh-git-review

[English](https://github.com/Jiyr0119/dsh-git-review/blob/main/README.md) | **中文**

<p align="center">
  ⭐ 顺手留颗 Star，作者能高兴一整天 &nbsp;·&nbsp; <a href="https://github.com/Jiyr0119/dsh-git-review">行，给你一颗 Star</a>
</p>

面向 DeepSeek Harness Web UI 的**「Git 变更审阅」**插件 —— 一个原生右侧栏 tab,列出工作区改动并显示逐文件的
unified diff,由 Typert Remote 通过平台 subprocess 席位执行 `git`。

> 状态:**审阅 + 暂存/提交**。不 push,不碰网络;暂存与提交不会绕过仓库自己的 hooks(不使用 `--no-verify`)。

## 真实运行面板

![真实运行面板:v0.7.2 的「Git 变更」标签停靠在 DSH 右侧栏](https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/live-panel-dsh-0.3.0-rc.3-v0.7.2.png)

*真实运行实拍(非夹具):DSH **0.3.0-rc.3** Web 在隔离 profile 中运行(1280×800 深色、中文界面),右侧栏停靠本插件 v0.7.2 的「Git 变更」标签;图上标注了包名与版本。以下为历史截图。*

## 历史截图

tab 长在右侧栏里:上面是改动列表,下面是选中文件的 unified diff,底部是提交框;diff 带新旧两侧行号、
整行着色的新增/删除背景、逐文件 `+N −M` 统计和换行开关。头部下面那条可折叠的「最近提交」就是 amend
取 subject 的同一次读取。

<p align="center">
  <img width="420" alt="Git 变更面板:六个改动文件带着色状态徽标,选中的 CSS patch 带行号且每个 hunk 都有「暂存此块」按钮,提交说明已填好待发"
       src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/review-zh-dark.png">
</p>

| 浅色主题 | 只读对比 |
|:---:|:---:|
| <img width="340" alt="同一面板的浅色主题,正在审阅一个已暂存文件,顶部是「取消暂存」" src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/review-zh-light.png"> | <img width="340" alt="与 HEAD~3 对比:列表带 A/M/D/R 字母,暂存与提交操作全部消失" src="https://raw.githubusercontent.com/Jiyr0119/dsh-git-review/main/docs/screenshots/compare-zh-dark.png"> |
| 已暂存文件:读 `git diff --cached`,可在「工作区 / 已暂存」之间切换 | 与 `HEAD~3` 对比:没有写操作 |

以上为历史截图,由发布用的 `Panel` 组件配合固定的仓库状态渲染而来,不是手画的图,也不是上方的真实运行
实拍;用 `pnpm screenshots` 重新生成(见[开发](#开发))。

## 它能做什么

- **改动列表** — `git status --porcelain=v2 --branch`,每个改动路径一行,带索引/工作区状态字母
  (`M`、`A`、`D`、`R`、`U`、`??`)和当前分支(`↑ahead ↓behind`)。
- **逐文件 diff** — 点一行加载 `git diff`(工作区)或 `git diff --cached`(已暂存)的 unified patch,
  带新旧两侧行号、整行着色的新增/删除背景和 `+N −M` 统计,并按可配置的字节预算截断;长行可用换行开关
  显示,不必横向拖动。
- **诚实的只读模式** — 与某个提交、分支或 `HEAD~n` 对比时写操作全部关闭并明确说明;一个按钮即可回到
  工作区,恢复暂存、取消暂存、放弃与提交。
- **键盘** — 方向键切换改动文件,`/` 聚焦文件筛选,`⌘/Ctrl+Enter` 在说明框里直接提交。
- **未跟踪文件** — 会列出并标注,并通过 `git diff --no-index -- /dev/null <path>` 渲染成全新增 patch;
  新建目录由 `-uall` 展开成文件逐条列出,取不到内容时(二进制或不可读)明确提示,而不是给一个空面板。
- **暂存 / 取消暂存 / 提交** — 选中文件可暂存(`git add -- <path>`)或移出索引
  (`git restore --staged -- <path>`);提交框用 `git commit -m` 提交已暂存内容。每次写入都返回刷新后的 status,
  列表不会留下过期徽标。
- **diff 始终是新的** — 每次轮询都会重读当前打开的文件,而不是只看状态字母:文件已经改了、字母仍是 `M` 时,
  几秒内也会更新;轮询失败时保留上一次的状态并明确提示,不假装它是最新的。
- **冲突文件** — 未合并路径带「冲突」标记,combined diff 只读:暂存只会把它标记为已解决,面板会说明这一点,
  而不是给出无法应用的 hunk 按钮。
- **带上下文的修正提交(amend)** — 复选框改写上一次提交(`git commit --amend -m …`)。勾选时自动带出上次的
  subject,并写明「将修正 `abc1234 …`」;说明留空则保留原说明(`--amend --no-edit`)。提交成功后开关复位,
  下一次是普通提交。
- **最近提交** — 顶部有一条可折叠的最近提交(短 hash + subject),与 amend 上下文共用同一个 `log` Remote;
  条数由 Host 夹在 20 以内。
- **大 diff** — 被 `maxDiffBytes` 截断的 patch 可按需增长:点「显示更多」字节预算翻倍(上限为 Host 的
  4 MiB stdout 上限),同时提高渲染行预算(上限 20000 行)。
- **按 hunk 暂存** — patch 里每个 hunk 都有自己的按钮:Host 重新读取 diff、切出客户端指定的那一段,再经 stdin
  交给 `git apply --cached`(取消暂存时加 `--reverse`)。客户端只发序号和所显示 hunk 的 digest,从不发送 patch 文本。
- **放弃改动** — 丢弃某个路径的工作区改动(`git restore --worktree`;未跟踪文件用 `git clean -f`),需要二次确认,
  索引不受影响。
- **对比基线** — 把对比对象从工作区切到某个分支、`HEAD~n` 或最近提交(点历史列表里的一行):列表显示自那以来
  的全部改动(已提交、已暂存、未跟踪),diff 只读;切回工作区视图才有写操作。
- **分支** — 顶部列出本地分支并用 `git switch` 切换;未提交改动挡路时,git 自己的拒绝信息原样展示。
- **筛选与搜索** — 按侧别筛选列表(全部 / 已暂存 / 未暂存),用 `/` 按路径搜索;清除按钮恢复完整列表。
- **窄栏布局** — 列表与 patch 各自在框内滚动,提交区不会离开屏幕;420 px 右侧栏里 200 个改动文件也看得到提交按钮。
- **实时** — tab 可见时每几秒重读一次仓库**和当前打开的 patch**,别处改动不用点刷新就会出现。重读是安静的:
  patch 不卸载,滚动位置与「显示更多」的预算都会保留;在别处切了分支或提交了新 commit 也会同步(跟踪 HEAD,
  不只跟踪分支名)。节奏是自适应的:没有打开文件且列表安静时,**仅在窗口失焦时**连续两轮无变化后放慢到
  20 秒一次,窗口聚焦且面板可见时保持 4 秒;一旦有变化、窗口重新获得焦点、打开文件或从隐藏状态切回,立即
  重新检查;隐藏的 tab 完全不轮询。有文件打开时始终保持 4 秒节奏。读取失败按 4 秒 → 20 秒 → 60 秒退避,
  过期横幅里可直接手动重试。
- **热改设置** — `maxDiffBytes`、`showUntracked` 是 `Config` 字段,在 DSH 设置里改了即时生效,无需重挂载。
- **恢复与指引** — 状态读取失败时错误框内直接提供「重试」;有改动但还没选文件时提示选择一个文件查看 diff;
  后台列表更新会通过隐藏的 live region 播报给读屏。

## 安装

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-git-review
```

需要 DSH `0.3.0-rc.1` 及 0.3 系列的后续版本(清单里的 `engines.dsh` 是 `^0.3.0-rc.1`),
Node 24.22.3 起;更早的 DSH 会判定为「不兼容」并跳过本插件。

然后在 Web UI:右侧栏 → 引导页 → **Git Review**,或者输入 `/git`。
(桌面应用独占自己的 profile,请通过应用内的插件管理器安装,而不是 CLI。)

插件管理器不激活插件也会读取本包的展示元数据:`icon.svg`、`locale/en.json` / `locale/zh.json`
(`meta.title`、`meta.description`、`meta.detail`)与 `docs/DETAIL.md` / `docs/DETAIL.zh.md` 的单图详情页,
所以插件行显示自己的图标与本地化标题,而不是 npm 包名。

## 安全模型

Host 只在自己认识的工作区内活动,写入路径同样经过校验:

| 层级 | 行为 |
|---|---|
| 根白名单 | 已登记工作区 ∪ 部署工作区根 ∪ 调用会话 cwd,按**真实路径**比较;其余一律 `git-review/root-not-allowed` |
| 符号链接 | 两侧先做 `realpath`:工作区里的链接不能指向工作区外的仓库,通过链接打开的工作区也照常可用 |
| 路径校验 | 只接受仓库相对路径:拒绝绝对路径、`.`/`..`、NUL,Windows 上拒绝 `\`,长度 ≤ 4096 |
| 不经过 shell | 只用 argv 数组 —— 路径永远不会被拼进命令字符串 |
| 不做 pathspec 解释 | 每次调用都带 `--literal-pathspecs`,wire 上的路径是文件名;`:(glob)**` 无法一次暂存整棵树 |
| 有界 | 每次调用 15 秒、4 MiB stdout 上限、patch 按 `maxDiffBytes` 裁剪、历史最多 20 条 |
| 可取消 | 调用方的 `AbortSignal` 会终止被托管的进程 |
| 奇怪路径 | `-z` 输出配合 `-uall`:空格与换行都能保留,未跟踪目录按文件逐条列出 |
| 写入范围 | 每次写入都重新解析工作树根并重查白名单;提交说明校验 1–4000 字符、拒绝控制字符,并作为单个 argv 传递 |
| 可变目标 | `stage`/`unstage`/`discard`/`stageHunk`/`unstageHunk` 只接受普通文件(或已不存在的路径,例如已删除的已跟踪文件);目录、符号链接、FIFO、socket、设备,以及经符号链接离开工作树的路径,都在 `git add`/`restore`/`clean`/`apply` 之前于本地拒绝 |
| Hunk patch | 客户端发送 hunk **序号** + 所显示 hunk 的 digest;digest **必填**(缺失/格式错 → 在启动任何 git 进程前返回 `bad-request`)。Host 重读 diff、自行拼出该 hunk,文本变了就以 `stale-hunk` 拒绝写入,再经 stdin 交给 `git apply --cached` |
| 环境变量 | 子进程环境会清空所有继承的 `GIT_*` 变量(`GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE`、`GIT_CONFIG_*`、`GIT_OBJECT_DIRECTORY`、`GIT_ALTERNATE_OBJECT_DIRECTORIES` 等);只读命令(`status`、`diff`、`log`、`for-each-ref`、`rev-parse`、`branch`、`ls-files`)额外带 `-c core.fsmonitor=false`,仓库配置无法在读取时启动监控命令 |
| 修订参数 | 对比基线/分支名作为位置参数传入且不允许以 `-` 开头,`--output=<file>` 之类的选项无从混入 |
| Hooks | `git commit` 会执行仓库自己的 hooks,刻意不使用 `--no-verify` |
| 工作树范围 | 用 `git rev-parse --show-toplevel` 解析工作树根,且必须落在允许的工作区内;工作区若是更大仓库的子目录,宁可拒绝也不越界读父目录 |
| 历史读取 | `git log -n <1…20>` 配固定 `--format=%h%x00%s`;条数由 Host 夹紧;还没有提交的仓库返回空列表而不是报错 |

**调用方身份(残余，仅 owner)**：平台的 Remote 调用只携带连接级 Peer/principal(本机 owner,或已配对设备的授权绑定),
不携带调用会话身份。因此 wire 上的 `sessionId` 只用于把该会话的 cwd 加入根白名单,以及在非 owner 调用时作为网关的
`session` 资源做访问控制。owner 客户端可以指名任意会话,所以这些 Remote 方法应按 **owner-only** 对待:
在平台提供由服务端派生的会话身份之前,不要把它们暴露给模型工具或不受信任的客户端。

## 架构

```
src/
  shared.ts            常量 + wire 类型(GitStatus、DiffPayload、…)
  index.ts             Config(maxDiffBytes、showUntracked)+ 服务接线
  host/git.ts          runGit、porcelain v2 解析、路径校验、patch 裁剪
  host/roots.ts        真实路径白名单(工作区 ∪ sandbox ∪ 会话 cwd)
  host/remote.ts       gitReview Remote:status / diff / log / 写操作 / 分支
  host/settings.ts     读取热改设置
  client/index.tsx     右侧栏 tab、引导页条目、/git 命令、Remote 挂载
  client/remote.ts     手写的 host-for-client contribution(status、diff、log、写操作共 11 个方法)
  client/panel.tsx     列表 + diff 视图 + hunk 操作、历史/amend 上下文、基线/分支选择、过滤、自动刷新(DOM 测试)
  client/live.ts       实时刷新节奏策略(快速 / 空闲退避),纯函数
  client/locales.ts    zh/en/ja/es/fr/de/ru/pt
locale/                插件管理器的展示元数据:中英文标题、描述、详情指针
icon.svg               36×36 插件管理器图标(墨色线稿 + 一处品牌蓝)
docs/DETAIL*.md        单图详情页;配图为 docs/preview.svg
test/                  porcelain 语法、路径守卫、patch 裁剪、提交说明、locale、元数据、DOM、真 git 集成
```

## 开发

```bash
pnpm install
pnpm test        # 单元 + DOM + 真 git 集成
pnpm typecheck
pnpm build       # lib/index.js + lib/client.js + lib/types
pnpm smoke       # 加载构建产物,用桩上下文调用 apply()
pnpm screenshots # 用真实面板重新生成 docs/screenshots(需要 Google Chrome)
```

## 路线图

见 [ROADMAP.md](ROADMAP.md)。0.5 让审阅闭环变得可信(diff 新鲜度、hunk 身份校验、冲突与双击守卫、HEAD 跟踪),
不新增破坏性写操作;逐 hunk 放弃与批量暂存要等真实使用证据。面板仍不 push、不碰网络。

0.7.0 统一了插件管理器里的展示(自己的图标、本地化标题与描述、单图详情页),并让实时刷新自适应:没有打开
文件且列表安静时退避到 20 秒一次,有变化、重新获得焦点或从隐藏状态切回时立即检查;隐藏的 tab 不轮询。
另外补了状态失败时的就地「重试」、未选文件时的提示,以及后台更新的读屏播报。没有新增写操作:仍然不 push、
不碰网络。

0.6.1 修复 npm 包页展示:npm 的 readme 探测此前选中了中文 README;现在包页使用 `README.md`,
截图改为绝对地址加载。

0.6.0 是外观专项:面板按 DSH 自己的文件 diff 与改动列表设计重做(状态徽标、双侧行号、`+N −M` 统计、
固定可见的 hunk 按钮、长行换行开关),并补上键盘快捷键、只读对比一键返回和成功提示自动消失。
没有新增写操作:仍然不 push、不碰网络。

0.5.1 是一次平台迁移:功能集不变,基线换成 DSH 0.3(React 19 客户端运行时、Cordis 4.2、
0.3 的 Typert 与 subprocess 包)。

## 反馈

问题与需求:<https://github.com/Jiyr0119/dsh-git-review/issues>。没有埋点;是否新增写操作由 issue 与真实使用
观察决定,而不是静默统计。

<!-- family:start -->
## DSH 插件系列

同一作者（@jiyr0119）的其余插件（GitHub · npm）：

- [任务舱 · Mission Deck](https://github.com/Jiyr0119/dsh-mission-deck) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-mission-deck) — 会话级任务卡：冻结验收、记录证据、stale 校验、关闭校验
- [工作区文件检索 · Workspace Explorer](https://github.com/Jiyr0119/dsh-workspace-explorer) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-workspace-explorer) — 右侧栏文件树、搜索、@ 引用与冲突检测编辑
- [本地服务控制台 · Service Console](https://github.com/Jiyr0119/dsh-service-console) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-service-console) — 发现本地端口与服务，安全查看/停止/重启
- [写入前审阅闸门 · Write Gate](https://github.com/Jiyr0119/dsh-write-gate) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate) — write / edit / apply_patch 执行前人工放行或拒绝
- [插件起步模板 · Plugin Starter](https://github.com/Jiyr0119/dsh-plugin-starter) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-plugin-starter) — 原生插件 Host/Client 脚手架与构建测试模板
<!-- family:end -->

## 许可

MIT © 2026 Jiyr0119
