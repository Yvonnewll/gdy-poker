# ♠️ 干瞪眼牌局俱乐部

极简扑克记账器 · 卡通动物头像 · 牌友群管理 · 同阵容历史战绩总计 · 散场一键平账 · 毒舌锐评。

在线访问：https://yvonnewll.github.io/gdy-poker/

打开页面会先读本机 `localStorage` 里的 `gdy_room_*`，再拉取 `data/history.json` 合并。记分、改名、删局先写本机，再自动提交到云端账本。浏览器里不用填 GitHub 令牌。

## 云端写入

GitHub 写入密钥只放在 Cloudflare Worker 的 secret 里，不写进网页，也不写进仓库。写接口只接受对本账本的合并：请求必须带房间口令，并且拒绝指定任意文件路径。

开桌时生成房间口令，同桌页面可见。历史桌如果还没有口令哈希，第一次带口令写入会登记该桌口令。

### 需要的 secret / 变量

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `GITHUB_TOKEN` | secret | Fine-grained token，仅 `Yvonnewll/gdy-poker`，Contents 读写 |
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
npx wrangler deploy
```

当前 Worker 地址：`https://gdy-ledger.yvonne2336.workers.dev`。把它填进 `index.html` 里的 `LEDGER_WORKER_URL`。留空时保存仍先写本机，并提示这次只留在本机。

本地可先跑合并规则测试：

```sh
node worker/merge.test.mjs
```
