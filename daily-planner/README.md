# 每日计划

一个服务端数据源的私人 PWA，每天快速写计划，并保留按日期回看的历史记录。

## 当前实现

- 今天页：快速添加任务、完成、移除、归档、删除、查看历史。
- 今日建议：旧日期未完成任务会进入建议，加入今天时创建新的 `dailyPlanItems` 记录，不覆盖原日期。
- 日历页：月视图、每日任务数量、完成数量、未完成数量。
- 日期详情：查看某一天的完整计划记录，区分当天新建和顺延任务。
- 任务历史：查看任务在每个日期的计划结果。
- 登录系统：默认用户 `root`，默认密码 `123456`。
- 服务端 CRUD：前端登录后直接调用服务端 `/api/actions`，服务端是唯一真实数据源。
- 数据落盘：后台数据保存到 `data/state.json`。
- JSON 导出：登录后可通过界面导出，或调用 `/api/export`。
- PWA：通过 HTTP 访问时支持离线缓存和添加到主屏幕。
- 默认深色模式：适合长期打开和夜间复盘。

## 运行

推荐用 Node 后台运行，这样才能跨设备同步：

```bash
cd daily-planner
node server.js
```

默认地址：

```text
http://127.0.0.1:4173
```

如果要给同一局域网里的 iPhone 或 iPad 访问，启动时绑定到局域网：

```bash
HOST=0.0.0.0 PORT=4173 node server.js
```

然后在 iPhone/iPad Safari 打开：

```text
http://你的 Mac 局域网 IP:4173
```

打开后可以选择“添加到主屏幕”。

也可以直接打开 `index.html` 或把前端发布到 Netlify。此时登录页里的“后台地址”需要填写你的公司电脑后端公网地址，例如：

```text
https://daily-api.example.com
```

后端仍然运行在公司电脑或你自己的服务器上，前端只是客户端。

## 后台账号

首次启动会自动创建：

```text
username: root
password: 123456
```

公网使用前建议立刻改成环境变量：

```bash
ROOT_USERNAME=root ROOT_PASSWORD='换成强密码' HOST=0.0.0.0 PORT=4173 node server.js
```

当显式设置 `ROOT_PASSWORD` 时，服务启动会更新 `data/users.json` 里的 root 密码哈希。

账号数据保存到：

```text
daily-planner/data/users.json
```

## 安全边界

当前版本已有账号密码，但默认密码 `123456` 只适合本地验证。公网使用至少需要：

- 改掉默认密码
- 使用 HTTPS
- 尽量放在 Cloudflare Tunnel、Tailscale Funnel、Nginx 反向代理等受控入口后面
- 定期备份 `data/state.json`

## 设计约束

视觉方向记录在 `DESIGN_NOTES.md`。当前版本参考了本机 `clean` 和 `premium` 设计 skill：深色工作台、蓝色主操作、8px 圆角、明确焦点态、44px 触控目标。

## 数据模型

前端只在 localStorage 保存登录 token 和后台地址：

```text
daily-planner-auth-token
daily-planner-api-base
```

服务端保存完整计划数据：

```text
daily-planner/data/state.json
```

结构：

```js
{
  version,
  revision,
  updatedAt,
  state: {
    tasks: [],
    dailyPlanItems: [],
    carryoverSuggestions: []
  }
}
```

`tasks` 保存任务本体，`dailyPlanItems` 保存某一天的计划记录。任务被顺延时只新增当天计划记录，不修改旧日期记录。

导出 JSON 的关键字段包括：

```text
date
task_created_at
task_detail
```

其中 `date` 使用 `YYMMDD` 格式，例如 `260610`。
