# DSH 插件踩坑清单 / Plugin pitfalls checklist

> 每一条都来自真实发布过的插件（`dsh-workspace-explorer` v0.2–v0.18）。按「症状 → 原因 → 做法」写，
> 便于新插件直接对照。Scaffold 已经把能自动化的部分编码进构建与测试，其余靠这份清单人工核对。

## 一、清单与装配

**1. 装完插件，UI 完全不出现，控制台也没有报错**
原因：client bundle 的 `id` 与 npm 包名不一致。client-modules 按**包名**键控模块，不一致就静默不挂载。
做法：`tsdown.config.ts` 里写死 `const ID = '<包名，含 scope>'`，不要用 `pkg.name` 动态拼；
`test/assembly.test.ts` 会守住这一点。

**2. `dsh web` 启动直接崩溃，报 `bad indentation of a mapping entry`**
原因：`cordis.patch.yml` 里作用域包名没加引号（`@` 不能作为 YAML 裸标量起始字符），或者写了 JS 风格
`/* */` 注释（YAML 只认 `#`）。
做法：`name: '@scope/pkg'` 必须带引号；注释只用 `#`。装进临时 profile 跑一次 `--dump-config` 验证。

**3. 插件装了但行为没变，或者出现两条同名插件**
原因：`package.json` 的 `dsh.bundle.patch` 没声明，或 profile 里残留旧行。
做法：`dsh.bundle.patch` 指向 `./cordis.patch.yml`；卸载后确认组合里没有同名 row。

**4. 启动时报 `Cannot find module` / 平台服务拿不到**
原因：把平台包写进了 `dependencies`，或者 `engines.dsh` 没写。
做法：平台包只做 devDependency + `neverBundle`；`engines.dsh` 决定安装兼容性（优先于 peerDependencies）。

## 二、构建

**5. rolldown/oxc 不认识 `@Remote`，Host 产物直接语法错误**
原因：标准装饰器不会自动降级。
做法：构建期用 TypeScript `transpileModule` 预处理（本仓库 `standardDecorators` 插件），Vitest 侧同样要加，
否则导入 `src/host/remote.ts` 的测试全挂。

**6. `tsdown` 升级后构建 FATAL（`transformPlugin`）**
原因：0.6.x 与 rolldown 不兼容。
做法：锁 `tsdown ^0.22` + `lightningcss ^1.32`；`external` / `noExternal` 已弃用但可用，
升级时改 `deps.neverBundle` / `deps.alwaysBundle`。

**7. 构建产物把 `react` 打进去了，运行时出现两份 React**
原因：external 列表漏了 `react/jsx-runtime`（JSX 转换用的是它）。
做法：`react`、`react/jsx-runtime`、`react-dom`、`@deepseek-ai/cordis` 全部外置；
bundle-purity 插件会拒绝其它 `@deepseek-ai/*` 运行时导入。

**8. `lib/types` 在构建后消失**
原因：tsdown `clean: true` 清空 `outDir`，而 `tsc -p tsconfig.build.json` 之后才写声明。
做法：tsdown `clean: false`，用 `npm run build` 串行执行。

**9. 每次构建产物 diff 很大，但内容等价**
原因：lightningcss 的 CSS Modules 导出顺序不稳定。
做法：生成 class map 时对 key 排序（本仓库 `tsdown.config.ts` 已处理）。

## 三、客户端运行时

**10. `apply()` 抛错，整个前端白屏**
原因：web boot 要求所有插件条目激活成功。
做法：`apply()` 外层 try/catch，降级只打 `console.warn`；组件用错误边界包住。

**11. 面板注册了但渲染崩，控制台 `slot entry crashed`**
原因：直接依赖平台 UI primitives（模块表里没有，或版本变了）。
做法：自绘控件，复制样式与行为，只引用 `--dsw-alias-*` 令牌；图标用内联 SVG。

**12. 槽位注册在服务重挂载后重复，出现两份 UI**
原因：`slots.inject(name, cb)` 的 disposer 没保存、没调用。
做法：把 inject 返回值作为 disposer，在 `return () => {...}` 里调用（keyed slot 尤其重要）。

**13. 切换 tab / 折叠侧栏后状态丢失**
原因：没有声明 `keepMounted`。
做法：右侧栏 tab 定义加 `keepMounted: true`，需要跨刷新则自己持久化。

**14. 面板抢占了平台的 details 列，工具详情打不开**
原因：调用了 `layout.openDetails`。
做法：用原生右侧栏 tab（`sidebarRightTabs`），旧版兜底再用 `shell.overlay` 浮层。

**15. `ctx.inject(['remote', 'remote.xxx'])` 回调不触发**
原因：只注入了父服务 `remote`；命名空间是独立 Cordis 服务，父服务就绪时它还不在。
做法：两个名字都注入，并在回调里读 `remote.xxx`。

**16. 第三方 Remote 命名空间在客户端不存在**
原因：平台只在 `dsh-api-remotes` 里静态挂载内置命名空间。
做法：客户端 `ctx.remote.$mount(contribution)` 自己挂载；codec 必须是 `mode: 'strict'` 且带 `create()`。

## 四、Host / Remote

**17. 方法参数报 `cannot parse parameter`**
原因：SRC 反射回退要求方法参数是**唯一简单标识符**。
做法：签名固定 `(request, signal)`，不要解构、默认值、rest。

**18. 畸形请求导致 500 或写出工作区**
原因：SRC 回退只校验 JSON 安全值，不校验业务类型。
做法：方法内部显式校验每个字段（本仓库 `src/host/git.ts` + `src/host/remote.ts`），越界/符号链接/大小上限全部自己守。

**19. 取消不生效，rg/子进程跑到底**
原因：没有把 `signal` 传到底层。
做法：`signal.throwIfAborted()` + 子进程 `kill`；`write` 这类不可中断操作在开始时检查一次即可。

## 五、设置与 i18n

**20. 设置页不出现，或者改了不生效**
原因：`Config` 字段没有 `.volatile()`，或者 Host 在挂载时把值快照下来了。
做法：字段加 `.volatile()`；Host 每次调用时通过 getter 读取（本仓库 `src/host/settings.ts`）。

**21. 界面出现原始 key，或者某种语言下是中文**
原因：词典 key 不对齐，或用了内置语言 id 注册自己的词典。
做法：`zh` 为基准，8 种语言 key 集合一致（有测试）；只注册自己的命名空间；
`bind()` 缺词时回退 `en`。

**22. 硬编码了颜色 / 字号，深色模式下看不清**
原因：用了字面量颜色。
做法：只用 `--dsw-alias-*`，参考同类型内置页面；字面量颜色只用于图标素材。

## 六、验证与发布

**23. 「编译通过」就当完成**
事实：编译通过只证明语法。至少要有：单元测试、DOM 测试、真实 profile 安装 + `--dump-config`、
浏览器里打开一次。
做法：`pnpm test && pnpm typecheck && pnpm build && pnpm smoke`，再走一遍「Try the scaffold in DSH」。

**24. `apply()` 里访问 `window` 导致 Node 侧测试挂**
原因：client 与 host 共享了模块。
做法：`shared.ts` 只放常量与类型；任何 `window`/`document` 访问都留在 client 侧。

**25. pnpm 9/10 装插件报 `ERR_PNPM_ADDING_TO_ROOT`**
做法：命令加 `-w`，或写 `~/.dsh/profiles/web/.npmrc`：`ignore-workspace-root-check=true`。

## 七、提交到 awesome-dsh-plugin

**26. 直接改 README 提 PR，CI 失败**
原因：README 由 `data/plugins/*.yml` + `scripts/generate-readme.mjs` 生成。
做法：改 YAML，本地跑生成与 `--check`，再提 PR。先提双语 issue，再提双语 PR。

**27. 把 fork 当成上游**
做法：`gh api repos/<repo> --jq .parent` 核实；提交一律走官方 `awesome-dsh-plugin/awesome-dsh-plugin`。

**28. 描述像广告**
做法：只说功能，用 standalone / single-purpose / zero-config 这类事实词，加 `dsh-plugin` topic，
仓库有 `dsh.bundle` 声明。

## 八、插件管理器展示

**29. 插件行是默认图形、标题变成 npm 包名、描述带着 ` | English` 尾巴**
原因：缺少展示元数据。插件管理器在**不激活插件**时读取 `exports` 里的 `./icon` 与 `./locale/*.json`，
缺失就分别回退到默认图形、`package.json` 的 `name` 和 `description`（双语兜底串因此露出 ` | English`）。
做法：包根放 `icon.svg`（36×36、2 px 圆头线稿、一个墨色 + 一处品牌蓝，不画底板）与
`locale/en.json`、`locale/zh.json`（`meta.title`、`meta.description`、`meta.detail`）；`exports` 加
`./icon` 与 `./locale/*.json`，`files` 加 `icon.svg`、`locale/*.json`、`docs`；详情页 `docs/DETAIL.md`
恰好一行 `![…](preview.svg)`，配图 640×300 自包含、无文字或文字转为路径、无脚本与外链；
`meta.description` 用**真实 UI 标签**写清能力、入口与限制（如「右侧栏『Git 变更』标签」/ `Git Review` tab），
中英文语义等价。本仓库 `test/metadata.test.ts` 会校验这些约束与 exports/files/版本对齐。
