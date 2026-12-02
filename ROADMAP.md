# Roadmap

> 基线:**v0.4.0** · 目标平台:**DSH 0.2.2-rc.5**(npm `latest`)

本文件只写**已核对平台能力**的条目,不为了加功能而加功能。条目按「风险低 → 价值高」排序。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 能力 | 审阅 + 文件/hunk 级暂存、放弃改动、提交;基线比较与分支切换(不 push、不碰网络);最近提交与 amend 上下文;过滤、搜索、键盘、自动刷新 |
| 数据通道 | 平台 `ctx.subprocess` 跑 git;`gitReview` Typert Remote(status / diff / log / stage / unstage / stageHunk / unstageHunk / discard / commit / branches / switchBranch) |
| 安全 | 真实路径根白名单(含符号链接)+ `--literal-pathspecs` + 仓库相对路径校验 + argv 数组 + 15s 超时;hunk 由 Host 重拼、经 stdin 交给 git;历史条数 Host 侧夹紧 |
| 质量 | 161 个用例(含真 git 集成 + hunk/基线/历史端到端 + Remote 安全边界)/ typecheck / build / smoke 全绿 |
| 发布 | 0.3.0 起 tag 驱动(OIDC trusted publishing + provenance) |

已知取舍:

- 工作区若是更大仓库的子目录,会拒绝(`outside-workspace`)而不是越界读父目录。
- 「自动刷新」看的是 status 指纹:文件状态字母没变的编辑(持续改同一个已修改文件)不会重读 patch,需要手动刷新。
- 浅色主题下新增/删除行的绿/红与 hunk 头的蓝来自平台 `state-*` token,对比度不足 4.5:1;改进要走平台 token,不能在本仓库写字面色值。

## 1. 下一步 / Next

### ✅ 0.4 — 审阅闭环加固(已完成)

- **最近提交** — 新增 `log` Remote:`git log -n <1…20> --format=%h%x00%s`,空仓库返回空列表;头部一条可折叠的
  「短 hash + subject」,与 amend 上下文共用同一次读取;
- **amend 上下文** — 勾选时预填上次 subject(只填空草稿,不覆盖已输入内容),显示「将修正 `abc1234 …`」,
  提交成功或切分支后复位;说明留空时提示「将沿用上一次说明」;
- **写操作不丢上下文** — 暂存/取消暂存后 patch 不再卸载:滚动位置保留,焦点回到对应 hunk 按钮,
  「显示更多」的字节预算不被刷新重置;
- **失败可见且本地化** — notice 移出提交框(只读对比模式下也可见),9 个 Remote 错误码 ×8 语言,
  git 的 stderr 只在 `write-failed` / `failed` 时附加;
- **可读性与键盘** — 次级文字改用 `label-secondary`(白底 5.8:1,原 caption 2.2:1);`.patch` 可聚焦、可键盘滚动;
- **分支同步** — 轮询发现 HEAD 变了就重读分支列表;
- 验收:DOM/Remote/真 git 用例覆盖预填、不覆盖草稿、提交后复位、只读模式错误可见、focus/scroll 保持、空仓库历史。

### 0.5 — 逐 hunk 放弃(条件项,需用户证据)

- 破坏性且不可逆:Host 重读 worktree diff → 切出账号码 → 校验 digest → `git apply --reverse`(无 `--cached`);
- 客户端二次确认 + 过期即拒绝;
- 先做 3–5 次真实使用观察,确认「整文件放弃」不够用再排期。

### 0.5 — diff 新鲜度与 hunk 序号一致性

- 现状:`statusSignature` 只看状态字母+路径,持续编辑同一文件时 patch 不更新;
- 现状:hunk 序号来自客户端显示的 diff,Host 重读后按序号切片,文件在别处新增了靠前的 hunk 时序号会指向另一块;
- 先写一个复现集成测试(显示后外部改文件 → 点 hunk),再定最小修法:重读选中 diff 的代价,或请求携带 hunk 指纹。

### 0.5 — 待验证的扩展

- 批量暂存 / 取消暂存:先用真实仓库统计一次改动的文件数,中位数 ≤3 就不做;
- 对比基线扩展到历史提交 / tag:复用 `log` 列表,先确认它不触碰「不做远端操作」的边界;
- 行号、长行换行开关、文件级 +/- 统计:缺用户证据,先测量。

## 2. 明确不做 / Non-goals

- ❌ `push` / 远端操作 / PR 创建 —— 这类动作的风险与网络依赖不适合放进审阅面板。
- ❌ 合并冲突编辑器 —— 平台与 git 自身的工具链更合适。
- ❌ 自建终端或调用 shell 字符串 —— 所有命令必须是 argv 数组。
- ❌ 在工作区之外读文件(即使仓库根在父目录)。
- ❌ 交互式 rebase、挑选提交、历史改写向导 —— 只保留「修正上一次提交」这一个可验证的动作。

## 3. 持续工程 / Ongoing

| 类别 | 事项 |
|---|---|
| 平台漂移 | 每次 DSH rc 后重跑 `test/typecheck/build/smoke`;核对 Remote SRC 反射的约束(方法参数必须是简单标识符) |
| 真实仓库验证 | 用一个有 submodule、CRLF、重命名的仓库跑一遍,补进集成测试 |
| 安全 | 新增任何写操作都必须重新解析 worktree root 并重查白名单;新增读操作同样夹紧条数/字节 |
| 发布 | 版本号 + CHANGELOG 同一次提交;tag 与版本号一致;外观改动后本机 `pnpm screenshots` 重拍并人工核对(CI 只校验 PNG 存在) |
| 可访问性 | 对外观改动跑一遍对比度检查;绿/蓝 token 达标前不宣称 AA |
