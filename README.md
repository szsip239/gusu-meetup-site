# Grok Bot Meetup 苏州站

活动官网、报名与签到 API、名帖互动和内容管理后台。本地预览使用虚拟来宾和临时 SQLite 数据库，不发送短信。

## 本地开发

使用 Node.js 24.2 或更高版本和 npm。上传转码与完整测试需要 ImageMagick 7、FFmpeg 和 ffprobe。

从仓库根目录启动官网和管理后台。

```sh
cd event-service/site
npm ci
node dev.mjs
```

- 打开 [官网](http://127.0.0.1:18861)，用终端显示的虚拟账号请求验证码，再输入预览验证码。
- 打开 [管理后台](http://127.0.0.1:18862)，填写虚拟操作员名称，用终端提示的临时文件中的口令登录。按 Ctrl+C 结束预览并删除本次数据。
- 只看官网与 API 可单独运行 `node preview.mjs`。它会保留终端显示的临时目录。
- 在同一目录运行 `node --test`。安装 Python fontTools 后可运行 `python3 acceptance/titles.py` 检查标题字形。

## 代码结构

下文的 site 目录指 `event-service/site/`。

- `event-service/site/public/` 包含页面、脚本、样式、图片、字体和字体许可。默认内容在 `js/content.mjs`。
- `site/` 下的 `app.mjs`、`http.mjs` 和各业务模块处理 API，`console/` 与 `console-server.mjs` 提供独立管理入口。
- `worker.mjs`、`wrangler.jsonc` 和 `mac.mjs` 提供边缘中继示例与网关。配置文件仅供参考，本地预览不依赖云账号。
- `event-service/store.mjs`、`data/seats.json`、`bot-portraits/` 和 `shantang/city/bot-look/` 提供造型、席位几何和头像队列。未运行渲染服务时使用内置头像。

## 可选静态资源

默认同源。可在仓库根目录复制 `.env.example` 为 `.env`，从 site 目录运行 `node --env-file=../../.env dev.mjs`。端口可通过 GUSU_SITE_PORT 和 SITE_ADMIN_PORT 调整。

GUSU_SITE_ASSET_PREFIX 留空即可。使用自己的静态服务时，填写 HTTPS 目录并配置跨域读取。预览会使用该目录下的图片。安装 pyftsubset 后运行 `node --env-file=../../.env production/build-assets.mjs`，生成含脚本、样式、图片和字体的 .release-assets 目录。构建不会上传文件，外部资源需自行按生成路径托管。

## 隐私协作

只用虚拟数据复现问题。请勿提交报名表、用户资料、联系方式、后台导出、上传原件、生成头像、数据库、截图、日志、云资源标识或凭据。将本地资料保存在仓库外。提交前检查 `git status --short` 和 `git diff --cached`，不要强制添加忽略项。发起合并请求时检查图片内容、元数据和授权，讨论问题时同样隐去个人信息。
