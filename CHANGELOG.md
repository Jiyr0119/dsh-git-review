# Changelog

## [0.7.7] - 2026-12-25

**新增「给一颗 Star」引导（纯前端外链，无网络副作用）。** 主审阅面板底部（提交框之后）加一行本地化提示
`star.ask` 与 CTA 链接 `star.cta`，指向本仓库 GitHub 主页（`target="_blank"`、`rel="noreferrer"`），沿用
现有 `--dsw-alias-*` token 与 `:focus-visible` 焦点约定，窄栏自动换行；根 `README.md` 与
`docs/README.zh.md` 顶部加居中 Star CTA；8 语言词典补齐 `star.ask` / `star.cta`。新增 DOM 测试断言链接
目标/属性、提交框之后的落点、8 语言文案与只读对比视图；`test/docs.test.ts` 校验两份 README 的 CTA。
`pnpm build`、`pnpm typecheck`、`pnpm test`（278 用例）、`pnpm smoke` 全绿。

## [0.7.6] - 2026-12-25

**适配 DSH 0.3.0-rc.5（适配最新 RC；仅兼容性升级，无功能变更）。** 平台 devDependencies
（`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/dsh-subprocess`，连同传递依赖
`dsh-error`/`dsh-http-proxy`/`dsh-brand`/`dsh-util-values`）对齐到 0.3.0-rc.5 并在仓库内真实安装；
核对 rc.4→rc.5 变更面：本插件用到的 Typert Remote 契约、`subprocess` 接口、右侧栏槽位
（`sidebar.right.pane.tab` / `.title`）、Client 注入与 slots/locale/commands/sessions 服务声明均无变化；
`engines.dsh` 保持 `^0.3.0-rc.1`（semver 已接受 0.3.0-rc.5）。`pnpm build`、`pnpm typecheck`、
`pnpm test`（273 用例）、`pnpm smoke`、`pnpm check:ui`（16 页）全绿。

## [0.7.5] - 2026-12-22

**适配 DSH 0.3.0-rc.4（适配最新 RC）。** 平台 devDependencies 升到 DSH 0.3.0-rc.4；测试与类型检查通过。

## [0.7.4] - 2026-12-22

**0.7.4 = UI 规范统一（无功能变更）。** README 徽章（License/CI/npm/DSH/Awesome）；中文 README 补系列外链；截图测试仅校验本地/raw 图片；详情页恢复单图文档契约。

## [0.7.3] - 2026-12-18

### 修复 Fixes

- **热更新后样式不再滞留旧规则** — `tsdown.config.ts` 的 `dsh-css-modules-inline` 注入片段原先只在
  `document.querySelector('style[data-plugin-css=...]') === null` 时创建 `<style>` 标签。HMR / 重载 plugin
  时旧标签仍在文档中,新 bundle 跳过注入,新的对比度与样式规则要整页刷新才生效。现在改为:命中已有标签
  即**原地更新 `textContent`(内容不同才写,避免无谓的文本节点重建)**,不存在才创建并 append;
  `data-plugin` / `data-plugin-css` 属性与 `tagId`(`<包名>/<文件名>`)保持不变。类名 pattern 仍为
  `[hash]_[local]`(类名从文件名派生,不因本次修复改变)。
- **回归测试(先红后绿)** — 新增 `test/css-injection.test.ts`(5 例):直接驱动真实 `tsdown.config.ts` 的
  `dsh-css-modules-inline` 插件,在 jsdom 中预置旧 `<style>` 后执行生成的注入片段,断言 `textContent`
  更新为新 CSS、标签仍唯一且原地保留 dataset;另断言内容已同步时不重写文本节点;静态断言生成片段与
  `lib/client.js` 均不再是 `querySelector(...) === null` 的 create-only 写法。修复前跑出 **4 红 1 绿**
  (旧实现跳过注入、旧静态断言命中;唯一绿的是「不存在时创建」),修复并重建后 **5 绿**。
  `scripts/smoke-client.mjs` 同步在构建后静态核对 `lib/client.js` 的替换式注入写法。
- **版本与门禁** — `package.json` 0.7.3,`test/metadata.test.ts` 同步;`docs/publishing.md` 用例数与版本号
  同步。`npm run build`、`npm run typecheck`、`npm test`(273)、`npm run smoke`、`npm run check:ui`(16 页)全绿。

## [0.7.2] - 2026-12-18

### 安全加固 Security

- **变更端点只接受普通文件（L2）** — `stage`/`unstage`/`discard`/`stageHunk`/`unstageHunk` 在启动任何变更类
  git 命令前对目标做 `lstat`：目录、符号链接、FIFO/socket、设备一律在本地返回 `bad-request`（不执行
  `git add`/`restore`/`clean`/`apply`），不再允许 `git clean -f -- <dir>` 递归删除整个目录或把目录整棵
  暂存；经符号链接离开工作树的路径按 `path-not-allowed` 拒绝。不存在的路径仍放行——已跟踪文件的删除/恢复
  是合法操作。
- **hunk 操作强制要求 digest（L3）** — `stageHunk`/`unstageHunk` 缺少 `digest` 或格式不对时在 spawn 前返回
  `bad-request`，不再允许只凭序号绕过 stale-hunk 防护；digest 不匹配为 `stale-hunk`，带 digest 但序号已
  越界同样按 `stale-hunk` 处理。客户端 codec 与 `PanelActions` 同步把 digest 变为必填，客户端恒传所显示
  hunk 的 digest。
- **git 子进程环境与只读加固（L4）** — 每次 spawn 显式 tombstone 所有继承的 `GIT_*` 变量（`GIT_DIR`、
  `GIT_WORK_TREE`、`GIT_INDEX_FILE`、`GIT_CONFIG_*`、`GIT_OBJECT_DIRECTORY`、
  `GIT_ALTERNATE_OBJECT_DIRECTORIES` 等），父进程的 shell/环境无法把 git 指向别的仓库、索引、对象库或
  配置；只读 verb（`status`/`diff`/`log`/`for-each-ref`/`rev-parse`/`branch`/`ls-files`）加
  `-c core.fsmonitor=false`，仓库配置不能在读取时执行 fsmonitor 命令；写操作保持仓库自身 hooks 语义。
- **调用方会话绑定评估（M12，未改协议）** — 核对运行中 DSH 0.3.0-rc.3 的 `RemoteInvocation` / `PeerScope`：
  平台只向 Remote 方法提供连接级 Peer/principal，没有调用会话身份，插件侧无法把 wire 上的 `sessionId`
  绑定到调用方而绕过入参。README 安全模型如实写明该残余（owner-only；非 owner 由网关按 `session` 资源
  授权）以及所需平台能力；评估证据见加固报告。

### 无障碍 Accessibility

- **提交按钮禁用原因可感知（G6）** — 提交按钮在未暂存或未填提交说明时通过 `aria-describedby` 关联一条
  `sr-only` 说明（优先指出缺「暂存」还是缺「说明」），条件满足后自动移除；8 种语言补齐
  `panel.commitNeedsMessage` / `panel.commitNeedsStaged`。
- **390 px 窄栏（G7）** — 新增基于侧栏自身宽度的 `@container (max-width: 390px)` 规则（停靠侧栏宽度与视口
  无关）：分支与对比选择器纵向堆叠。`check:ui` 新增断言——390 页选择器为 `column`、420 页为 `row`，不再
  只靠视觉判断。
- **对比度核对** — 11–12 px 信息性文本均已是 `label-secondary`（浅色 ≥4.5:1），`label-dimmed` 只用于
  `:disabled`（对比豁免）；本仓无需改动，保持现状。
- **刷新时序竞态** — `stateRef`/`busyRef` 镜像改用 `useLayoutEffect`，初始加载完成后立即点「刷新」不再
  偶发回退到加载态（两处 DOM 等待/点击在同一提交后紧邻执行时的既有竞态）。

### 文档与测试 Docs & Tests

- **README：加入真实运行面板截图** — 中英文 README 新增「真实运行面板 / Live panel」小节，引用 DSH
  0.3.0-rc.3 隔离 profile 实拍（1280×800 深色、中文界面、v0.7.2）；旧 6 张组件渲染图改标为历史截图，
  `docs/screenshots/README.md` 与 `docs/publishing.md` 同步登记。
- README 安全模型（中英文）补充「可变目标」「hunk digest 必填」「环境变量 / fsmonitor」「调用方身份
  （残余）」四行；修正 `docs/publishing.md` 的过期用例数与版本号。
- 新增 14 条用例（254 → **268**）：`test/hardening.integration.test.ts`（真 git：目录/符号链接拒绝与
  已跟踪删除仍可暂存/恢复、缺/错 digest 被拒后正确 digest 生效、继承 `GIT_*` 被忽略、`core.fsmonitor`
  hook 不在读取时执行）；`test/remote.test.ts`（可变目标、缺 digest、env tombstone、只读 argv 精确断言）；
  `test/git.test.ts`（`gitChildEnv` / `readOnlyConfigArgs` 纯函数）；`test/dom/panel.test.tsx`（提交说明
  关联）。既有测试同步到更严格的契约（hunk 必传 digest、argv 含只读加固标志）。
- `npm run build`、`npm run typecheck`、`npm test`（268）、`npm run smoke`、`npm run check:ui`（16 页）全绿。

## [0.7.1] - 2026-12-17

### 修复 Fixes

- **右侧栏插槽注册不再可能拖垮 web boot** — `sidebar.right.pane.tab` / `sidebar.right.pane.tab.title`
  两处 keyed 注册改由新的 `src/client/register-slot.ts` 统一承担:
  - **显式 `priority: 0`** — 这两个 cell 只属于本插件;注释写明为何不用负优先级(负数是「抢平台已有
    cell」的语义,这两处不抢任何平台 tab),同时避免平台日后把默认 0 位注册者换人时静默撞车。
  - **重复 `apply()` 幂等** — `dshmarket` 双装载、热重载都会让第二个 live fiber 再次 `apply`。现在先查
    ledger(带显式 `registrant: @jiyr0119/dsh-git-review`,同 cell 同 priority 已是自己)再查模块内 live 表,
    跳过并 `console.warn`,不再向平台注册同 cell 同优先级而抛错;先 `dispose` 再装载仍能正常重挂。
  - **延迟声明时回调绝不抛错** — 平台 `slots.inject` 在 owner 晚声明时从声明监听器重跑回调,失败会被
    `queueMicrotask(() => { throw failure })` 裸抛,任何插件 try/catch 都接不住,等于整个 required client
    entry 失败、web boot 崩溃。注册回调现在自己兜住全部异常(记账 + `console.error`),只返回 no-op。
  - **disposer 交给 `ctx.effect`** — 卸载/依赖作用域消失时自动注销,并保留 `slots.inject` 的声明等待。
- **单点注册失败不再中止其他注册** — 右栏 tab 类型、tab body、chip title 现在是三个互相独立的注册点;
  tab 类型重复装载导致的 throw 只记日志,body/title 仍会注册;八个 locale 逐个注册,一个字典坏掉不会令
  其余七个缺失。`apply()` 里原有的空 `catch` 全部换成带 surface 名称的 `console.warn`/`console.error`,
  不再出现「tab 悄悄消失、无任何线索」。
- **`dsh.client.inject` 覆盖核对** — 两个被注册槽位的 owner 为
  `@deepseek-ai/dsh-client-ui-sidebar-right`(`packages/client/ui-sidebar-right/src/client/contract/slots.ts:59/73`),
  已在注入列表中(渲染侧 `client-ui-renderer` / `client-ui-slots` 同样在列);`rightbar` 链路的
  `client-ui-layout` 由 sidebar-right 自身的 `inject` 传递保证,无需重复声明。

### 测试 Tests

- 新增 `test/client-slots.test.ts`(15 例)与 `test/support/slot-ledger.ts` 测试替身。替身按平台语义复刻:
  single/keyed/list 同 cell 同 priority 必 throw、不同 priority 为遮蔽且**最低优先级渲染**、声明后的
  `inject` 同步抛错、延迟声明的回调失败单独记录(等价于平台的 `queueMicrotask` 崩溃点)。覆盖:
  显式 priority/registrant 形状、`dsh.client.inject` owner 覆盖、重复 `apply` 幂等、dispose 后重挂、
  外部占用单 cell 时另一槽位仍注册、tab 类型失败隔离、单槽注册抛错隔离、单语言注册失败隔离、
  声明前双次 `apply` 后延迟声明零失败、最低优先级遮蔽的注册顺序置换。先在 0.7.0 实现上验证 9 例失败,
  修复后全绿。
- 全量 254 条、typecheck、build、`smoke`(新增「第二次 apply 不得重复注册」断言)、`check:ui`(16 页)全绿。

## [0.7.0] - 2026-12-17

### 新增 Added

- **插件管理器的统一展示元数据** — 插件行与详情页不再退回默认图形、npm 包名和带 ` | English` 尾巴的
  描述,与另外四个本地自研插件同一套展示:
  - `icon.svg` — 36×36 线稿:分支(两条竖线 + 一条弧)、蓝色提交点与三条 diff 短横;墨色 `#7C8698`、
    品牌蓝 `#247BBF`,`exports` 增加 `./icon`。
  - `locale/en.json`、`locale/zh.json` — `meta.title` 为 `Git review` / `Git 审阅`,
    `meta.description` 用**真实 UI 标签**(英文 `Git Review` tab / 中文「Git 变更」标签、`/git` 命令)写清能力、
    入口、「工作区需是 Git 仓库」的前提与边界(仅本机 git、不 push、不联网),中英文语义等价;
    `meta.detail` 指向各自的详情文档;`exports` 增加 `./locale/*.json`。
  - `docs/DETAIL.md`、`docs/DETAIL.zh.md` 与 `docs/preview.svg` — 详情页一张 640×300 的无文字示意图
    (改动列表 + 带 hunk 操作的 diff + 提交框)。
  - `package.json` 的 `files` 增加 `locale/*.json` 与 `icon.svg`;顶层双语 `description` 只作兜底保留。
- **自适应实时刷新** — 固定 4 秒轮询改为按状态调整的节奏:
  - 列表安静且没有打开文件时,**仅在窗口失焦时**连续两轮无变化后放慢到 20 秒一次;窗口聚焦且面板可见时
    保持 4 秒,正在看的人不会等 20 秒;
  - 任何变化、窗口重新获得焦点、打开或关闭文件,都会立即回到 4 秒节奏;
  - 读取失败按 4 秒 → 20 秒 → 60 秒退避并封顶,成功、唤醒或手动重试后复位;过期横幅新增就地「重试」;
  - 有文件打开时始终 4 秒,`diff` 新鲜度承诺不变;
  - 隐藏的标签页不再轮询,切回时**立即**检查一次(此前最多要等 4 秒);重新滚回可视区同样立即检查。
  - 策略是纯函数(新文件 `src/client/live.ts`),单测 + 假定时器 DOM 用例覆盖。

### 体验 Polish

- **状态错误可就地恢复** — 首次读取失败时,错误框内直接给出「重试」按钮,不必再去点顶部的刷新按钮。
- **空态指引** — 有改动但还未选中文件时,列表下方提示「选择一个文件查看 diff」,选中后消失。
- **读屏播报** — 后台轮询发现列表变化时通过隐藏的 live region 播报「改动列表已更新:」+ 文件数;
  间隔序号使「文件数不变但文件集合变化」也会重播;diff 加载与切换分支同样进入 live region;空态本身带
  `role=status`。视觉界面保持安静,不用额外弹提示。
- **异步状态与确认可闻** — 「放弃改动」确认态插入 `role=status` 说明(受影响文件数、再次激活即丢弃、
  Escape/失焦取消),并通过 `aria-describedby` 关联按钮;去掉 4 秒静默复位。diff 区域补 `role=region`
  与 stale/截断说明关联。
- **热区与语义色** — hunk 按钮、搜索清除、横幅按钮提升到 ≥24×24;错误/危险面改用
  `state-error-primary` 的 7%/28% 配方,不再借用 diff 删除色;过期横幅图标改用 `state-warn-primary`。
- **i18n 完整性** — 三条新文案补齐 zh/en/ja/es/fr/de/ru/pt 八种语言;`locales.test.ts` 改为从
  `panel.tsx`/`index.tsx` 扫描 `t('…')` 调用,漏翻会直接失败(不再维护一份手工 key 清单)。
- **390 px 窄栏门禁** — `check:ui` 的两次 390×800 渲染现在按请求宽度参数化 `#card`(无头 Chrome 会把
  窗口宽度钳到 500 px,因此宽度经 URL 传入),并断言卡片与面板宽度确实等于 390、`panelScrollWidth <= 390`、
  页面无额外溢出;390 页指标与 420 页不同,不再用 420 面板冒充 390。

### 修复 Fixes

- **展示描述与真实写入边界一致** — 中英文描述不再说「写入仅限暂存区与提交」,改为写明暂存/取消暂存、
  丢弃未提交改动(还原已跟踪文件或删除未跟踪文件)、提交(执行仓库 hooks)与切换本地分支;中文按汉字计
  ≥90 字,英文 ≤260 字符,并由 `metadata.test.ts` 断言 discard/切分支边界。
- **`--no-index` 符号链接越界** — untracked diff 前对路径做物理解析,要求仍位于真实工作树内;仓库内
  `linkdir -> 工作区外` 不再能读走文件,拒绝时返回本地化 `git-review/path-not-allowed`。

### 测试 Tests

- 新增 14 条展示元数据用例(JSON 解析与文案长度、真实 UI 标签与 Git 仓库前提、详情文档单图、`preview.svg` 与 `icon.svg` 的 XML 合法性、
  禁用元素/事件、画布与光学范围、调色板、`exports`/`files`、版本与 CHANGELOG 对齐),7 条刷新节奏纯函数用例,
  失败退避、聚焦不降频、同数量重播、加载/切换/空态播报、discard 说明等 DOM 用例;另补
  `-no-index` 经目录符号链接越界读取的复现用例(拒绝时返回本地化的 `path-not-allowed`)。
  `docs.test.ts`、`locales.test.ts` 保持全绿。全量 238 条、typecheck、build、smoke、`check:ui`(16 页)全绿。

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
