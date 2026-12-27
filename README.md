# ♠️ 干瞪眼牌局俱乐部

极简扑克记账器 · 卡通动物头像 · 牌友群管理 · 同阵容历史战绩总计 · 散场一键平账 · 毒舌锐评。

在线访问：https://yvonnewll.github.io/gdy-poker/

打开页面先用用户名和密码登录。登录态留在本机，换浏览器需重新登录。登录后只看自己参与过的局，保存后自动写云端。浏览器里不用填 GitHub 令牌，也不再使用房间口令。完整牌局只保存在 Worker 私有存储里，公开仓库和 GitHub Pages 不再提供完整账本。

## 登录与云端账本

登录页只保留用户名和密码，不再点选固定牌友。Worker 首次读写用户表时会写入库里已有的四位用户：定定、夹子、小丽、小吴。新用户可以自行注册；注册密码必须是约定口令。读完整账本和写云端都要带有效登录，并且拒绝指定任意文件路径。页面登录后只通过 Worker 读账本，不再请求公开的 `data/history.json`。每人只能看到自己参与过的局。

未登录不能看完整牌局账本，也不能写云端。会话签名仍使用 Worker secret，不写进网页。

### 需要的 secret / 变量

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `PLAYER_PASSWORD` | secret | 登录会话签名密钥 |
| `LEDGER` | KV 绑定 | Worker 私有账本和用户表 |
| `ALLOWED_ORIGINS` | var | 允许的网页来源，默认含 `https://yvonnewll.github.io` |

### 部署 Worker

Worker 已部署。如需重新发布，由仓库主人执行：

```sh
cd worker
npx wrangler secret put PLAYER_PASSWORD
npx wrangler deploy
```

当前 Worker 地址：`https://gdy-ledger.yvonne2336.workers.dev`。把它填进 `index.html` 里的 `LEDGER_WORKER_URL`。留空时保存仍先写本机，并提示这次只留在本机。本机用 `127.0.0.1` 或 `localhost` 打开页面时，会改连 `http://127.0.0.1:8787` 上的本地 Worker，便于在不部署的情况下验证登录和注册。

打开 GitHub Pages 线上页面时，登录和注册都发到已部署的 Worker，不需要在自己电脑上一直开着 Cloudflare 控制台、Wrangler 或本地 `8787`。浏览器必须能访问 `gdy-ledger.yvonne2336.workers.dev`。如果当前网络访问这个地址会卡住，登录和注册都会在等待后提示超时。

本地可先跑合并规则测试：

```sh
node worker/merge.test.mjs
node worker/handler.test.mjs
```
