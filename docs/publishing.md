# 发布清单 / Publishing checklist

> 目标:npm 上是真实可装的包,注册表安装后 tab 能出现;GitHub 上有源码、CI 与 Release 说明。

## 0. 发布前必须为绿

```bash
pnpm test        # 278 个用例(含真 git 集成 + 安全加固 + hunk/基线/历史端到端 + diff 渲染 + 元数据 + CSS 热更新注入 + README 截图/Star CTA 校验)
pnpm typecheck
pnpm build       # lib/index.js + lib/client.js + lib/types
pnpm smoke       # 加载产物、校验 bundle id、用桩 ctx 跑 apply()
pnpm check:ui    # 420×800 + 390×800 布局/对比度/8 语言检查(需要本机 Chrome)
npm publish --dry-run --access public   # 确认 files 白名单与产物
```

`package.json` 的 `files` 决定装什么:`lib`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs`、
`README.md`、`LICENSE`。其中 `locale/*.json` 与 `icon.svg` 是插件管理器**不激活插件**也会读取的展示元数据,
`docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` 是详情页;`npm pack --dry-run` 必须列出它们。
`check:ui` 是发布门禁的一部分:它用真实 Chrome 渲染 420×800 侧栏(含 8 语言)与两个 390×800 窄栏页面,
断言无横向溢出、提交按钮在首屏、按钮文字不折行、patch 外文本对比度 ≥4.5:1;diff 文本统一用
`label-primary`,增删色只做背景/色条,patch 的对比度单独报告、不作为失败条件。

`lib/` 在 `.gitignore` 里,由 `prepublishOnly` 构建;不要提交它。

`docs/screenshots/` 里的七张 PNG 也会随 `docs` 一起进包(约 1.7 MB):六张由 `pnpm screenshots` 从真实
面板渲染的历史图,加一张 DSH 0.3.0-rc.3 隔离 profile 的真实运行面板实拍(不随 `pnpm screenshots` 重建)。
面板外观有改动时重跑一次;`test/docs.test.ts` 只校验 README 引用的图片确实存在,不会比对像素。

## 1. 让包可发布

`package.json` 已可发布:`publishConfig.access` 为 `public`,`repository` 指向 GitHub(provenance 校验需要它)。发布前只需把版本号与 CHANGELOG 对齐,推送同名 `v*` tag 即可。

## 2. 推到 GitHub

```bash
gh repo create dsh-git-review --public --source=. --remote=origin --push \
  --description "Git change review for the DeepSeek Harness Web UI: status list, per-file diffs, stage/unstage/commit."
```

`.github/workflows/ci.yml` 会在 push 上跑 test/typecheck/build/smoke(先加 workflow 再 push)。

## 3. 发到 npm

```bash
npm login
npm publish --access public        # 2FA 会要 OTP
```

或者走 Release + OIDC:

1. 在 npmjs.com 把本仓库配置为 Trusted Publisher;
2. `gh release create v0.1.0 --generate-notes` → `.github/workflows/publish.yml` 校验 tag 与版本后 `npm publish`。

## 4. 发完必须验证「注册表安装」

```bash
dsh plugin --profile preflight add -w @jiyr0119/dsh-git-review@0.1.0
dsh --profile preflight --dump-config | grep -A1 git-review
rm -rf ~/.dsh/profiles/preflight
```

然后在真实界面里确认 tab:右侧栏 guide → **Git Review**,或 `/git`,并点一次 Stage / Commit。
0.4.0 起确认:头部的「最近提交」一行能展开;勾选 amend 后说明框带出上次 subject 且显示「将修正 …」。
0.5.0 起再确认:外部编辑同一文件后 diff 会自己更新;冲突文件不出现 hunk 按钮;历史行可作为对比基线。
0.5.1 起再确认(DSH 0.3.0-rc.1 基线):插件在「插件」页显示为已启用、不是「不兼容」;
右侧栏 tab 的正常渲染、`/git` 命令、Stage/Commit 都仍可用(React 19 运行时)。
0.6.0 起再确认:文件列表显示着色状态徽标且整行不被滚动边缘切半;diff 有双侧行号与 `+N −M` 统计;
长 hunk 头的「暂存/取消暂存此块」按钮仍在可视区;换行开关、`/` 筛选、`⌘/Ctrl+Enter` 提交、
只读对比的「回到工作区」均可用。
0.6.1 起再确认:npm 包页显示英文 `README.md`(`npm view @jiyr0119/dsh-git-review readmeFilename`
应为 `README.md`),截图从 raw 地址加载,中文版在 `docs/README.zh.md`。
0.7.0 起再确认:插件管理器里的插件行显示本插件自己的图标与本地化标题(`Git review` / `Git 审阅`),
描述不再回退成 npm 包名或带 ` | English` 尾巴的 package.json 描述;打开详情能看到一张 `preview.svg`
配图,中英文各自指向 `docs/DETAIL.zh.md` / `docs/DETAIL.md`。实时刷新行为:隐藏 tab 不轮询、切回立即检查;
没有打开文件且列表安静约 8 秒后放慢到 20 秒一次;打开文件时仍是 4 秒。另确认状态失败时的「重试」小按钮、
未选文件时的提示、后台更新给读屏的播报。
0.7.2 起再确认:对未跟踪**目录**或符号链接执行「放弃改动」/「暂存」会被本地拒绝而不是递归删除/整目录暂存;
缺少 hunk digest 的请求返回 `bad-request`;提交按钮未暂存/未填说明时通过 `aria-describedby` 关联缺失原因;
390 px 窄栏下分支与对比选择器纵向堆叠。安全边界与调用方身份残余见 README「Safety model / 安全模型」。

> 记住:CLI 的 `--profile web` 和桌面应用的 `desktop` profile 是两个东西。桌面端由应用自己的插件管理器安装。

## 4.4 发布后核对

```bash
npm view @jiyr0119/dsh-git-review version        # 应为 0.7.7
gh run list --workflow=publish.yml --limit 3     # 最近一次应 success
```


## 4.5 本地验收(不碰 web profile)

发布前用一次性 profile 装本地目录,确认组合能被解析、两个入口都能加载,然后删掉:

```bash
dsh plugin --profile preflight add -w .
dsh --profile preflight --dump-config | grep -A1 git-review   # 应出现 - id: git-review
rm -rf ~/.dsh/profiles/preflight
```

`--dump-config` 应出现 `- id: git-review`。不要用裸 `node -e "import(...)"` 验证 Host 入口:pnpm 把包放在
`.pnpm/<pkg>@<version>/node_modules/` 下再软链,真实路径的解析链走不到 profile 的 `node_modules`,平台包
(`@deepseek-ai/dsh-typert-protocol`)只有应用自己的 loader 能提供,所以 0.2.0 与 0.4.0 都会报
`ERR_MODULE_NOT_FOUND`(这是文档早期版本留下的错误检查,已废弃)。

## 5. 已知边界(写进 README,别隐瞒)

- 只读 + 暂存/提交/放弃;可切分支(未提交改动挡路时原样展示 git 的拒绝)、可对比基线;
  不 push、不碰远端、不处理合并冲突。
- 工作区是某个更大仓库的子目录时会拒绝(`outside-workspace`),而不是越界读父目录。
- 提交会执行仓库自己的 hooks;不用 `--no-verify`。
