# 书签小宠 · 迷你版（WebView2 内核）

同样是那只帮你收网站的绿色小龙，只是把外壳从自带 Chromium 的 Electron 换成了 **Windows 自带的 WebView2**，所以整个包只有 **约 3 MB**（完整版是 223 MB）。

## 和完整版的关系

- **完整版**：`dist/书签小宠/书签小宠.exe`，自带 Chromium 运行时，223 MB，任何 Windows 都能跑。
- **迷你版**：本目录，约 3 MB，复用系统的 Edge WebView2 运行时（Windows 10 2004+ / Windows 11 默认自带）。
- 两个版本**共用同一份数据**：`%APPDATA%\bookmark-pet\bookmarks.json` 和 `config.json`，设置、书签、置顶状态互通；同时只建议开一个。

## 运行

1. 解压整个文件夹（保持 `mini`、`src`、`shared`、`assets` 的相对位置）。
2. 双击 `启动迷你版.vbs`（无控制台窗口）。
   排查问题时可改用 `启动迷你版-调试.cmd`，控制台会打印日志。
3. 日志在 `%APPDATA%\bookmark-pet\mini.log`。

要求：系统已安装 **WebView2 Runtime**（Win11 和大部分 Win10 都自带；没有的话装一次 "Microsoft Edge WebView2 Runtime" 即可）。

## 功能

与完整版一致：

- 拖网址到宠物身上收藏；拖入浏览器导出的书签 HTML 批量导入；
- 双击宠物打开搜索面板；右键宠物或托盘图标打开菜单；
- 智能分类（域名 / 网页关键词 / 英译中）、手动改分类会记住域名规则；
- 管理面板的增删改、拖拽改分类、单条识别、批量识别、导入导出；
- 视频抽帧动画、金句气泡、置顶开关；
- 闲置 40 秒自动躺下睡觉，任何互动（鼠标移到身上、拖动、双击、右键、拖入网址）立刻醒来。

## 实现差异（为什么能小这么多）

| | 完整版 | 迷你版 |
|---|---|---|
| 外壳 | Electron（自带 Chromium ~180 MB） | PowerShell + 系统 WebView2 |
| 宠物窗 | 透明 Electron 窗口 + Canvas | **WPF 原生窗口**（逐像素透明、原生拖放） |
| 面板窗 | Electron 窗口加载 panel.html | WinForms 窗口承载 WebView2，加载同一份 `src/panel.html` |
| 业务逻辑 | Node 主进程 | 复用 `shared/*.js` + `app/prelude.js`，注入页面运行；读写文件、抓网页由宿主代劳 |
| 数据 | `%APPDATA%\bookmark-pet` | 同左（互通） |

取舍与限制：

- 面板窗口用圆角 Region 裁剪，边缘没有抗锯齿，也没有外阴影（Electron 版有）。
- 面板拖动由页面顶栏通过消息驱动窗口移动，拖动时不如 Electron 那么"跟手"。
- 透明区域点击穿透：WPF 分层窗口按 alpha 命中，效果与完整版相当。
- 启动需要 PowerShell 初始化，首帧比完整版慢约 1 秒。
- 依赖系统 WebView2 运行时（缺失时日志会写明）；完整版无此依赖。

## 目录

```
main.ps1        宿主：单实例、WPF 宠物窗、WinForms+WebView2 面板、消息桥、托盘、金句
lib/            WebView2 SDK 托管程序集（Core / WinForms / Loader）
app/
  prelude.js    注入页面的 petAPI 与业务逻辑（复用 shared/*.js）
  extra.js      顶栏拖动、托盘转发、搜索框聚焦、样式微调
src/           面板页面（直接复用完整版的 panel.html/css/js）
shared/        分类器、关键词抓取、书签 HTML 解析、URL 工具（与完整版同一份代码）
assets/        动画帧、金句库、图标
启动迷你版.vbs       静默启动（推荐）
启动迷你版-调试.cmd  带控制台启动，便于看报错
```

## 自测

```powershell
# 在项目根目录，带 -Smoke 会自动截图并退出
powershell -NoProfile -ExecutionPolicy Bypass -File mini\main.ps1 -Smoke
```

截图输出在 `mini/tests/out/`（`pet.png` 宠物窗渲染、`panel.png` 面板渲染）。
