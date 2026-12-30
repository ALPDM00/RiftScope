# 观峡 · RiftScope

面向《英雄联盟》国服玩家的 Windows 桌面战绩工具。连接本机客户端后，可以查看近期表现、局内阵容和赛后数据。

## 下载 1.0.1

Windows x64，两个版本任选其一。

| 版本 | 适用场景 |
| --- | --- |
| [安装版 EXE](https://github.com/ALPDM00/RiftScope/releases/download/v1.0.1/RiftScope-1.0.1-x64-setup.exe) | 日常使用，可选择安装目录和快捷方式 |
| [独立版 EXE](https://github.com/ALPDM00/RiftScope/releases/download/v1.0.1/RiftScope-1.0.1-x64-portable.exe) | 无需安装，下载后直接运行，会在本机保存设置和缓存 |

[最新版本和 SHA-256 校验文件](https://github.com/ALPDM00/RiftScope/releases/latest) · [反馈问题](https://github.com/ALPDM00/RiftScope/issues)

## 界面预览

截图来自 1.0 的模拟对局，玩家和战绩均为演示数据。点击图片可查看原图。

[![个人主页，展示近 20 场胜率、评分、战绩和排位信息](docs/screenshots/home.png)](docs/screenshots/home.png)

| 局内速查 · 队友近十场表现 | 对局详情 · 伤害构成与全场排行 |
| --- | --- |
| [![局内速查](docs/screenshots/live.png)](docs/screenshots/live.png) | [![对局详情](docs/screenshots/match.png)](docs/screenshots/match.png) |

<details>
<summary>查看主题、赛事配色与日夜模式</summary>

[![主题设置](docs/screenshots/themes.png)](docs/screenshots/themes.png)

</details>

## 使用指南

1. 登录英雄联盟国服客户端，打开观峡，等待自动连接。
2. 在主页用“上一页”和“下一页”查看战绩，每页最多 20 场。筛选模式后可以用“加载更多”补齐当前页。翻页只改变对局列表，胜率和评分仍按当前模式最近 20 场计算。点击单局查看十人数据、装备、强化和伤害排行。
3. 在设置中自定义评级名称、评分权重和启动窗口。缩到托盘后，空闲约 12 秒会释放主窗口，保留对局监听和提醒。双击托盘图标即可恢复。

默认开启节省内存模式。如果动画不够流畅，可在设置中选择硬件加速，完全退出后重新启动。

局内速查把好友纳入同队判断。近 10 局至少两次同队才推测为一组，缺少共同战绩时本人只显示“我”。完整五人阵容中，如果推测出两组双排或一组四排，剩余的普通玩家标为“单排”。这些标签均为推测。

建议安装在内置盘。安装版和独立版默认在 `%APPDATA%\RiftScope` 保存设置、记录与缓存。启动动画关闭后才连接客户端并准备资源。最小化到任务栏会保留窗口，缩到托盘后空闲时会释放窗口。两种方式均保留对局监听和赛后记录。移除安装盘前，请从托盘完全退出观峡。

## 更新与校验

在设置中检查软件更新。更新之前先从托盘退出观峡，再运行新版安装包或替换独立版。装备和强化数据优先从本机客户端同步，可用时由公开数据源补充。下架的缓存资源保留 7 天。

当前 EXE 未做代码签名。可在下载目录打开 PowerShell，使用以下命令计算哈希值，与发布页对应的 `.sha256` 文件核对。

```powershell
Get-FileHash .\RiftScope-1.0.1-x64-*.exe -Algorithm SHA256
```

## 源码与构建

下载 [v1.0.1 对应源码](https://github.com/ALPDM00/RiftScope/archive/refs/tags/v1.0.1.zip)，或浏览 [main 分支](https://github.com/ALPDM00/RiftScope/tree/main) 查看最新开发进度。运行程序请使用上面的 EXE。

| 目录 | 内容 |
| --- | --- |
| `main.js`、`preload.js`、`src/main/` | 桌面窗口、客户端连接、战绩处理和更新检查 |
| `ui/` | 页面、主题、评分、图表与战报 |
| `test/` | 自动化测试与模拟对局 |
| `tools/` | 安装器、打包脚本与性能测试 |
| `seed/` | 随包提供的公开游戏数据和图标 |

### 本地运行

使用 Windows x64、Node.js 24 和 PowerShell 7。将 [Electron 41.10.7](https://github.com/electron/electron/releases/tag/v41.10.7) 的 Windows x64 运行时解压到 `runtime/`，确认存在 `runtime/electron.exe`。在全新检出的项目根目录运行以下命令。

```powershell
node --test test/*.test.js
New-Item -ItemType Directory -Force -Path data/ddragon,dist,.build | Out-Null
Copy-Item -Path seed/* -Destination data/ddragon -Recurse
node tools/seed.cjs
./启动.bat
```

如需离线预览，用 `node tools/bench.cjs screens 1 25` 替换最后一行。模拟界面截图会写入独立的 `.build/bench-*` 目录。首次准备资源只需复制一次，后续运行保留自己的数据目录。

### 构建 Windows 版本

安装 NSIS 3，确保 `makensis.exe` 在 PATH 中。安装版还需要 Windows .NET Framework 4.x 的 64 位 C# 编译器和 WPF。完成上面的资源准备后执行以下命令，输出位于 `dist/`。

```powershell
./tools/build-setup.ps1 -Compiler (Get-Command makensis.exe).Source
makensis.exe /INPUTCHARSET UTF8 /DVERSION=1.0.1 /DOUTPUT_NAME=RiftScope-1.0.1-x64-portable.exe tools/portable.nsi
```

## 反馈与致谢

请勿在 Issue 或提交中附带客户端凭据、真实战绩、私人备注或本机数据目录。游戏资源、赛事视觉和第三方组件权利归各自权利人所有。参见 [视觉素材来源](ui/assets/worlds-credits.txt) 和 [加载动画许可](ui/LDRS-LICENSE.txt)。

观峡是独立开发的第三方工具，与 Riot Games 及腾讯无隶属关系。
