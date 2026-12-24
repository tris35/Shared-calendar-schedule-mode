# 🖥️ 自己的服务器（Oracle 永久免费）

把后端从 Supabase 搬到自己的服务器：资料库、后端、照片全部在一台服务器上，照片空间看硬盘多大（免费最多 200 GB）。
网页（GitHub Pages）不用搬。

```
selfhost/
  install.sh            一键安装（在服务器上执行）
  docker-compose.yml    四个箱子：资料库、后端、HTTPS、每日备份
  Dockerfile  后端（NestJS，程式在 server/；定时工作在 server/src/scheduler.ts）
  Caddyfile             HTTPS 自动证书
  init/                 资料库第一次启动的设定
  scripts/
    migrate.sh          从 Supabase 搬资料（资料库 + 照片），会核对每个表格的数量
    update.sh           更新到最新版（每天早上 5 点自动执行）
    apply-migrations.sh 执行新的资料库变更
    backup-loop.sh      每天早上 4 点备份资料库，保留 30 天
  data/                 （服务器上才有）资料库、照片、备份都在这里
```

---

## 一、开 Oracle 免费服务器

1. 到 **oracle.com/cloud/free** 注册。
   - **Home Region 选 Singapore**（以后不能改）。
   - 要绑信用卡做验证，免费额度内不扣钱。
2. （建议）右上角 **Upgrade → Pay As You Go**。免费额度一样不收钱，但服务器不会因为「太闲」被收回。
   再到 **Billing → Budgets** 设一个 1 美元的提醒，万一超出免费额度会先发邮件。
3. **Compute → Instances → Create instance**
   - Image：**Ubuntu 24.04**
   - Shape：**Ampere → VM.Standard.A1.Flex**，2 OCPU、12 GB 内存
   - Boot volume：**150 GB**
   - **Save private key**（下载钥匙文件，收好，不要给别人）
   - 如果显示 *Out of capacity*（被抢光），过几小时再试，或换一个 Availability Domain。
4. 打开网页端口：实例页面 → **Subnet → Security List → Add Ingress Rules**
   - Source `0.0.0.0/0`，TCP，Destination port **80**
   - 再加一条 **443**
5. 记下实例的 **Public IP**。

## 二、安装（贴一行指令）

1. 连进服务器：
   - **Windows**：打开 PowerShell
     ```bash
     ssh -i 下载的钥匙文件.key ubuntu@你的PublicIP
     ```
   - **Mac**：打开「终端机」，先 `chmod 600 钥匙文件.key`，再用上面同一行。
2. 贴上：
   ```bash
   curl -fsSL https://raw.githubusercontent.com/tris35/Shared-calendar-schedule-mode/main/selfhost/install.sh | bash
   ```
3. 照着问题回答：
   - 服务器网址：直接按 Enter（会用 `你的IP.sslip.io`，免费、自动 HTTPS）
   - Google / Gmail 设定：有就贴上，没有先按 Enter
   - 要不要从 Supabase 搬资料：Y
4. 搬资料时需要 3 样东西（Supabase 后台 → 你的项目）：
   - **Connect → Session pooler** 的连线字串（把 `[YOUR-PASSWORD]` 换成资料库密码）
   - **Project URL**
   - **Project Settings → API Keys → Secret key**

   这 3 样只在服务器上输入，不会存起来。

最后看到「搬家完成 🎉」就好了。

## 三、切换（交给 Claude）

告诉 Claude「搬好了」，它会：
- 把 App 的后端网址（`docs/js/config.js`）改成新服务器
- 关掉 Supabase 上的定时同步，避免两边同时同步 Google 日历
- Supabase 先保留 1–2 个月，确定没问题再关

你要做的一件事：**Google Cloud → API 和服务 → 凭证 → OAuth 用户端 → 已授权的重新导向 URI**，加上
`https://你的网址/api/google/callback`

---

## 平常

| 什么 | 怎么做 |
|---|---|
| 安全更新 | 自动（需要重开机时，早上 4:30 自动重开） |
| 程式更新 | 自动（每天早上 5 点检查 GitHub） |
| 当机 | 自动重开 |
| HTTPS 证书 | 自动更新 |
| 资料库备份 | 每天早上 4 点，`data/backups/`，保留 30 天 |
| 照片 | `data/photos/`（备份在 `data/photos/backup/`） |

⚠️ 现在的备份还在**同一台服务器**上。服务器整台坏掉的话，备份也会跟着不见。下一步要设定把备份复制到 Google Drive。

## 常用指令（在 `~/calendar/selfhost` 里）

```bash
docker compose ps                 # 四个箱子是不是都在跑
docker compose logs api --tail 50 # 后端最近的记录
scripts/update.sh --force         # 马上更新
```
