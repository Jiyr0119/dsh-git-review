# Roadmap

> 基线:**v0.5.0**(已发布:npm `latest` + GitHub Release + CI 绿)· 目标平台:**DSH 0.2.2-rc.5**

本文件只写**已核对平台能力**的条目,不为了加功能而加功能。条目按「风险低 → 价值高」排序,
版本归属只给成本量级与验收信号,不给日期。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 能力 | 审阅 + 文件/hunk 级暂存、放弃改动、提交;基线比较与分支切换(不 push、不碰网络);最近提交与 amend 上下文;过滤、搜索、键盘、自动刷新 |
| 数据通道 | 平台 `ctx.subprocess` 跑 git;`gitReview` Typert Remote(status / diff / log / stage / unstage / stageHunk / unstageHunk / discard / commit / branches / switchBranch,共 11 个) |
| 安全 | 真实路径根白名单(含符号链接)+ `--literal-pathspecs` + 仓库相对路径校验 + argv 数组 + 15s 超时;hunk 由 Host 重拼、经 stdin 交给 git;历史条数 Host 侧夹紧 |
| 质量 | 181 个用例(含真 git 集成 + hunk/基线/历史端到端 + Remote 安全边界)/ typecheck / build / smoke / `check:ui` 全绿 |
| 发布 | 0.3.0 起 tag 驱动(OIDC trusted publishing + provenance);0.4.x 与 0.5.0 已发布 |

已知取舍(全部是「不做假象」的诚实边界):

- 工作区若是更大仓库的子目录,会拒绝(`outside-workspace`)而不是越界读父目录。
- ~~「自动刷新」看的是 status 指纹,状态字母没变的编辑不重读 patch~~ — 0.5 起每轮都重读当前文件,并显示过期提示。
- 浅色主题下新增/删除行的绿/红与 hunk 头的蓝来自平台 `state-*` token,对比度不足 4.5:1;改进要走平台 token,不能在本仓库写字面色值。
- 桌面 profile 仍装 0.2.0,更新走应用内插件管理器;本仓库不通过 CLI 改它。

## 1. ✅ 0.5 — 可信与可达 / Trust & Reach(已完成)

**主题:把审阅闭环变成「可以据以做决定」的链路。不新增破坏性写操作。**

已交付(与下表一一对应):

1. diff 新鲜度 + 过期提示 + 手动刷新不闪烁;
2. hunk digest 与 `stale-hunk`(先复现,再修复;复现测试已进 CI);
3. 放弃确认忽略 `detail > 1`(0.4.1 已修,0.5 补测试);
4. 冲突文件 tag + 隐藏 hunk 按钮 + 说明,`splitPatch` 不再吃 `@@@`;
5. `branch.oid` → `GitStatus.head`,HEAD 变则刷新历史/分支/选中 diff;
6. 420px 列表限高 + patch 内部滚动 + 提交区常驻,`pnpm check:ui` 覆盖 14 页;
7. 对比空态、隐藏未跟踪、status 失败保留列表、成功 notice 对比度;
8. 轮询单飞 + status ticket;另加 #9 历史行对比、#10 a11y 细节、#12 Feedback 入口。

### 原计划(供核对)

| # | 项目 | 依据 | 成本 | 验收信号 |
|---|---|---|---|---|
| 1 | **diff 新鲜度**:选中文件每轮重读 `keep=true`;patch 文本相同则不重渲染;轮询失败显示「可能已过期」横幅;手动刷新不再整块 `loading` | `statusSignature` 只含字母+路径,轮询早退;刷新会清空列表 | S | 外部编辑同一文件后 ≤4s 更新或出现可见过期标志;不丢滚动/焦点;DOM fake timers 覆盖;手动刷新期间列表仍在 |
| 2 | **hunk 序号一致性**:先写复现集成测试;复现成功则请求携带 hunk 指纹(FNV-1a),Host 校验失败返回 `stale-hunk`(×8 语言)并自动重读;复现为响亮失败则退化为写前重读 | 0.4 的 `keep` 让「旧 patch 可点」窗口变实:`applyWrite` 先 `busy=false` 再重读,按钮只按 `busy` 禁用 | S(复现)→ S/M(修复) | 先红后绿:顶部插入 hunk 后点原第 2 块,要么命中预期块、要么本地化拒绝且不写 index |
| 3 | **放弃改动的二次确认不可被双击击穿**:确认点击分离或 `event.detail > 1` 守卫 | 同一按钮 arm→confirm,双击 = 两次 click | S | DOM:`detail=2` 两次不触发 discard;单次确认触发;arm 仍 4s 撤销 |
| 4 | **冲突(unmerged)文件保护**:`U` 状态显示「冲突」tag + 说明 + 隐藏 hunk 按钮(combined diff 不可 apply);`git add` 仍可用并提示「标记已解决 ≠ 清除冲突标记」 | porcelain 已解析 `U`,但面板对任何 patch 都给暂存按钮 | S | DOM:UU 无 hunk 按钮;stage 仍可点;非冲突行为不变 |
| 5 | **HEAD 变化检测**:解析 `# branch.oid`;HEAD 变则重读历史/分支/选中 diff | 解析器只读 `branch.head`/`branch.ab`,外部提交后 amend 目标与历史陈旧 | S | porcelain 单测;DOM:oid 变化一个 tick 后 `loadLog` 再调 |
| 6 | **420px 布局可达**:列表限高、diff 内部滚动、提交/amend 常驻可视;截图 harness 固定 420×800 断言 | `.panel` 单滚动、`.list` 无限高、提交框在最后;6 文件截图已 1084 CSS px 高 | S | 25 文件 + 2-hunk 场景下提交/amend 首屏可达;无横向溢出;键盘可达 |
| 7 | **状态诚实**:对比模式空态文案(不再说「工作区干净」)、`showUntracked=false` 时提示「可能有未跟踪文件被隐藏」、status 失败保留旧列表 + 横幅、成功 notice 改 `label-secondary`(浅色 2.28:1 → 5.8:1) | 三种「空」共用一个 key;Host 静默过滤;状态错误会清空面板 | S | 4 条 DOM 用例;8 语言 key 一致 |
| 8 | **轮询单飞**:在途标志 + status ticket,慢响应不覆盖新结果 | 4s 轮询无在途保护,15s 超时下可并发/乱序 | S | 两个 tick 挂起时第二次不发起;乱序响应被丢弃 |

### 建议做(Recommended,0.5 有余量)

| # | 项目 | 依据 | 成本 | 验收信号 |
|---|---|---|---|---|
| 9 | 历史行点击 → 设为对比基线(本地 commit,只读,可返回工作区) | 历史行是死列表;`base` 已接受任意 revision | S | 点历史行进入只读对比;返回工作区恢复写操作 |
| 10 | a11y 细节批:filter 组 `aria-label`、badge 的行语义、hunk 按钮「第 n/m 块」、history summary 焦点态、路径 `title` | 组标签用了「全部」;每个 hunk 同名;`<details>` 无 focus-visible | S | axe serious=0(允许已知平台 diff 色白名单);Tab 顺序完整 |
| 11 | `pnpm check:ui` 本地门禁:420×800 结构断言 + 对比度计算 + axe 冒烟 + de/ru/ja 溢出 | 门禁只有 PNG 存在性;两轮视觉问题都靠人眼发现 | M | 注入回归(改回 caption/去掉限高/de 溢出)时非零退出 |
| 12 | 反馈入口:README feedback 段 + GitHub issue 模板 | 无渠道 → 0.6 的「真实使用证据」门槛不可达 | S | 模板可提交;README 指向 issue |

### 0.5 明确不含(仍不含)

逐 hunk 放弃(0.6 条件项)、批量暂存、行号/换行/±统计、stash、快捷键、虚拟化。

## 2. 0.6 — 效率与扩展 / Evidence-driven

只有 0.5 的门禁与证据到位后才排;每项都带「证据门槛」,门槛不满足则关闭并记录。

| # | 项目 | 证据门槛 | 成本 |
|---|---|---|---|
| 13 | 逐 hunk 放弃 | 3–5 次真实使用观察中 ≥3 次「整文件放弃不够」;**且** #2 的 digest 基线已存在、#3 的确认模式已定 | M+安全复核 |
| 14 | 批量暂存/取消暂存 | 真实工作区快照统计:p90 ≥8 文件或 ≥5 文件会话占比 ≥25%(中位数会吞掉长尾,不采用) | M |
| 15 | 长行 wrap 开关 | 5 人测试 ≥3/5 表示需要,或 wrap 默认开启后滚动量下降 | S(重拍截图) |
| 16 | 行号 / 文件级 ± 统计 | 5 人测试 ≥3/5 主动寻找 | M |
| 17 | 长列表分组 / 未跟踪折叠 | 真实仓库列表长度实测 ≥200 行 | S 缓解 / M 分组 |
| 18 | axe 全量 + 真实仓库矩阵(submodule/CRLF/unicode/rename/空仓库/大文件) | 0.5 的 `check:ui` 已进发布流程 | M |
| 19 | 对比度:浅色新增绿 2.28:1、hunk 蓝 4.23:1 | 平台提供可访问 `state-*` token;或 UX 方案 B(文本改 primary + 颜色只做装饰)并重拍截图 | S(受平台阻塞) |
| 20 | notice 生命周期、⌘/Ctrl+Enter 提交、轮询退避 | 有实际反馈或平台快捷键契约 | S |

## 3. 明确不做 / Non-goals

- ❌ `push` / 远端操作 / PR 创建 —— 这类动作的风险与网络依赖不适合放进审阅面板。
- ❌ 合并冲突编辑器 —— 平台与 git 自身的工具链更合适。
- ❌ 自建终端或调用 shell 字符串 —— 所有命令必须是 argv 数组。
- ❌ 在工作区之外读文件(即使仓库根在父目录)。
- ❌ 交互式 rebase、挑选提交、历史改写向导 —— 只保留「修正上一次提交」这一个可验证的动作。
- ❌ 行级(stage-by-line)暂存、commit graph / blame、telemetry 埋点。
- ❌ 像素级截图 diff 作为门禁(字体渲染噪声);只做结构/布局/对比度断言。

## 4. 决策记录 / Decisions

| 决定 | 依据 | 可推翻条件 |
|---|---|---|
| 0.5 只做正确性/安全/诚实,**不加破坏性写操作** | 三个角色独立得出同一结论;新增不可逆写操作需要真实使用证据,而项目当前没有反馈渠道 | 出现 ≥3 次「整文件放弃不够」的真实观察 |
| 「逐 hunk 放弃」从 0.5 移到 0.6 条件项 | 不可逆、只会丢内容;门槛要求 3–5 次观察,当前无法满足 | 同上,且 #2 digest 与 #3 确认模式已落地 |
| 批量暂存的判据从中位数改为 p90/占比 | 中位数会吞掉长尾;架构师的提交级代理测量中位 5 文件、p90 13,方向与「不需要」相反 | 真实工作区快照显示 p90 <8 |
| 绿/红/蓝对比度不由插件硬修 | 项目约定只用 `--dsw-alias-*`;自造颜色会与平台主题漂移 | 平台提供可访问 token,或 UX 批准方案 B |
| 0.4 的 `keep` 窗口按缺陷修,不回退滚动保持 | 保留位置是已发布的体验改进;窗口本身可关闭 | 复现显示无法在不回退的情况下关闭 |

## 5. 验证任务 / Validation

| ID | 方法 | 判定 |
|---|---|---|
| V1 | 5 人 ×30min moderated think-aloud(25 文件、长 diff、外部编辑、历史、放弃单块) | 关键任务 ≥4/5 无需帮助;≥3/5 误判新鲜度 → #1 升级;≥2/5 点历史行 → #9 升级 |
| V2 | 真 git 集成:显示 2-hunk diff → 顶部插入新 hunk → 点原第 2 块 | 错块 → #2 用 digest;响亮失败 → 降级为写前重读 |
| V3 | 同文件外部追加一行,等 8s,断言 patch 未变 | 复现 → #1 必需 |
| V4 | 真实 DSH 侧栏量高(或 420×800 harness) | 提交框不在首屏 → #6 必需 |
| V5 | de/ru/ja + 长路径/长文案截图,断言 `scrollWidth<=clientWidth` | 溢出 → #11 门禁 |
| V6 | axe 注入 + Tab 顺序 + 1 次读屏抽查 + 对比度计算 | serious>0 → #10 修完再加断言 |

## 6. 质量门禁 / Gates

| 版本 | 门禁 |
|---|---|
| 0.5 | #2 复现测试进 CI(真 git);新增交互有 DOM 用例与 `aria-live`/role;`pnpm check:ui`(420×800 + 对比度 + axe 冒烟 + 8 语言溢出)本地通过;test/typecheck/build/smoke 全绿;行为变化同 CHANGELOG Changed,不改写既有测试来「通过」 |
| 0.6 | `check:ui` 进 CI;真实仓库矩阵进 CI;axe 五态 0 violation;对比度有可计算结论;删除/破坏性操作有「不可被双击/误触绕过」的确认测试 |

## 7. 持续工程 / Ongoing

| 类别 | 事项 |
|---|---|
| 平台漂移 | 每次 DSH rc 后重跑 `test/typecheck/build/smoke`;核对 Remote SRC 反射的约束(方法参数必须是简单标识符) |
| 真实仓库验证 | 用一个有 submodule、CRLF、重命名的仓库跑一遍,补进集成测试 |
| 安全 | 新增任何写操作都必须重新解析 worktree root 并重查白名单;新增读操作同样夹紧条数/字节 |
| 发布 | 版本号 + CHANGELOG 同一次提交;tag 与版本号一致;外观改动后本机 `pnpm screenshots` 重拍并人工核对(CI 只校验 PNG 存在) |
| 可访问性 | 对外观改动跑一遍对比度检查;绿/蓝 token 达标前不宣称 AA |
| 反馈 | 每个版本发布说明里放 issue 链接;没有反馈渠道就不排「需要用户证据」的功能 |
