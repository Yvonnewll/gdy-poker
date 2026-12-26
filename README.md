# ♠️ 干瞪眼牌局俱乐部

极简扑克记账器 · 卡通动物头像 · 牌友群管理 · 同阵容历史战绩总计 · 散场一键平账 · 毒舌锐评。

在线访问：https://yvonnewll.github.io/gdy-poker/

打开页面先用牌友名字和密码登录。登录态留在本机，换浏览器需重新登录。登录后只看自己参与过的局，保存后自动写云端。浏览器里不用填 GitHub 令牌，也不再使用房间口令。

## 登录与云端写入

GitHub 写入密钥和牌友登录密码只放在 Cloudflare Worker 的 secret 里，不写进网页，也不写进仓库。写接口和读完整账本都要带有效登录，并且拒绝指定任意文件路径。

四位牌友：定定、夹子、小丽、小吴。未登录不能看完整牌局账本，也不能写云端。

### 需要的 secret / 变量

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `GITHUB_TOKEN` | secret | Fine-grained token，仅 `Yvonnewll/gdy-poker`，Contents 读写 |
| `PLAYER_PASSWORD` | secret | 四位牌友共用的登录密码 |
| `GITHUB_OWNER` | var | 默认 `Yvonnewll` |
| `GITHUB_REPO` | var | 默认 `gdy-poker` |
| `GITHUB_BRANCH` | var | 默认 `main` |
| `LEDGER_PATH` | var | 固定 `data/history.json` |
| `ALLOWED_ORIGINS` | var | 允许的网页来源，默认含 `https://yvonnewll.github.io` |

### 部署 Worker

Worker 已部署。如需重新发布，由仓库主人执行：

```sh
cd worker
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put PLAYER_PASSWORD
npx wrangler deploy
```

当前 Worker 地址：`https://gdy-ledger.yvonne2336.workers.dev`。把它填进 `index.html` 里的 `LEDGER_WORKER_URL`。留空时保存仍先写本机，并提示这次只留在本机。

本地可先跑合并规则测试：

```sh
node worker/merge.test.mjs
node worker/handler.test.mjs
```
