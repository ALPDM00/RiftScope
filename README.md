# 观峡 · RiftScope

面向《英雄联盟》国服玩家的 Windows 桌面战绩工具。连接本机客户端后，可以查看近期表现、局内阵容和赛后数据。

## 下载 1.0

Windows x64，两个版本任选其一。

| 版本 | 适用场景 |
| --- | --- |
| [安装版 EXE](https://github.com/ALPDM00/RiftScope-/releases/download/v1.0.0/RiftScope-1.0.0-x64-setup.exe) | 日常使用，可选择安装目录和快捷方式 |
| [独立版 EXE](https://github.com/ALPDM00/RiftScope-/releases/download/v1.0.0/RiftScope-1.0.0-x64-portable.exe) | 无需安装，下载后直接运行，会在本机保存设置和缓存 |

[最新版本和 SHA-256 校验文件](https://github.com/ALPDM00/RiftScope-/releases/latest) · [反馈问题](https://github.com/ALPDM00/RiftScope-/issues)

## 使用指南

1. 登录英雄联盟国服客户端，打开观峡，等待自动连接。
2. 在个人主页查看近期战绩，点击单局查看十人数据、装备、强化和伤害排行。局内速查可识别客户端好友。组队标签根据近期同队记录推测，可能有误。
3. 在设置中自定义评级名称、评分权重和启动窗口。缩到托盘后，空闲约 12 秒会释放主窗口，保留对局监听和提醒。双击托盘图标即可恢复。

默认开启节省内存模式。如果动画不够流畅，可在设置中选择硬件加速，完全退出后重新启动。

## 更新与校验

在设置中检查软件更新。更新之前先从托盘退出观峡，再运行新版安装包或替换独立版。装备和强化数据优先从本机客户端同步，可用时由公开数据源补充。下架的缓存资源保留 7 天。

当前 EXE 未做代码签名。可在下载目录打开 PowerShell，使用以下命令计算哈希值，与发布页对应的 `.sha256` 文件核对。

```powershell
Get-FileHash .\RiftScope-1.0.0-x64-*.exe -Algorithm SHA256
```

本仓库用于分发版本和收集反馈。GitHub 自动生成的 Source code 压缩包不包含可运行程序。反馈时请隐去账号、凭据和个人信息。

观峡是独立开发的第三方工具，与 Riot Games 及腾讯无隶属关系。
