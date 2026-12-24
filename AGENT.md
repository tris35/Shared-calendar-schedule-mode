# AGENT.md：给 AI 和接手的人看的工作规则

这个文件写给任何来改这个项目的人或 AI（Claude、Codex 等）。开始工作前先读完。
画面文字的规则在 `CLAUDE.md`，改画面时一定要遵守。

## 1. 每改一次代码，就 git commit 一次（最重要）

- **每完成一个小改动，马上 commit**，不要攒很多改动一次提交。
  一个 commit 只做一件事，例如「修好登录按钮」「新增照片下载」。
- commit 讯息第一行写清楚改了什么（中文或英文都可以），需要的话下面再写为什么。
- 做完一段工作就 `git push`，让代码存在 GitHub 上，电脑坏了也找得回来。
- 不要直接改 `main`：先开分支（例如 `claude/xxx`），测试通过后再合并。
- **不要提交密码和钥匙**：`.env`、API key、资料库连线字串都不能进 git。
- 要找以前的版本：`git log` 看历史，`git show <commit>` 看那次改了什么。

## 2. 项目结构

| 文件夹 | 放什么 |
|---|---|
| `docs/` | 网页（前端），放在 GitHub Pages。`docs/js/config.js` 设定后端网址 |
| `server/` | **NestJS 后端**（Node.js + TypeScript）。自己的服务器 / Docker 用这个 |
| `supabase/functions/api/` | 旧的 Supabase 后端（Deno）。正式版还在用，搬到 NestJS 之后才停用 |
| `supabase/migrations/` | 资料库结构（PostgreSQL）。两个后端共用同一个资料库结构 |
| `selfhost/` | Docker 安装包：在自己的服务器（例如阿里云）一行指令装好 |
| `test/` | 测试 |

## 3. 怎么在自己电脑跑

需要 Node.js 22、PostgreSQL 17（或 Docker）。

```bash
cd server
npm install
npm run build
TEST_DB_URL=postgres://user:pass@localhost:5432/cal LOCAL_PHOTO_DIR=/tmp/photos npm start
```

资料库结构：照 `supabase/migrations/` 的顺序执行（跳过 `*_supabase.sql` 和 `*_keep_warm.sql`）。
自己的服务器用 Docker：看 `selfhost/README.md`。

## 4. 测试

改了后端，提交前先跑测试：

```bash
cd server && npm run build && npm test
```

测试会用 `test/` 里的测试档，对 NestJS 后端跑一遍。全部通过才合并。

## 5. 改代码时要注意

- **前端和后端的网址、回传的资料格式不能随便改**：手机上的 App 会坏掉。
- 资料库要改结构：新增一个 `supabase/migrations/` 档案，不要改旧的。
- 照片、文件放在 `LOCAL_PHOTO_DIR`（自己的服务器）或 Supabase Storage。
- 错误讯息用中文写在后端，`server/src/lib/i18n.ts` 会翻成英文。
