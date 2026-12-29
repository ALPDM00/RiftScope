# 观峡 Windows 发布

安装版使用 Electron、WPF 和 NSIS。Tauri 目录为历史实验，不参与打包。

## 首次发布

1. 创建公开 GitHub 仓库，可只放发布说明和安装包。不要把工作目录整体上传，其中包含本机数据、用户记录和测试截图。
2. 在项目根目录用 PowerShell 7 运行下方命令，把 OWNER/REPO 替换成实际仓库。脚本会写入 package.json 的 releaseRepo 和 version，运行测试，构建安装包并生成 SHA-256 校验文件。脚本不会推送、上传或发布。

    ./tools/prepare-release.ps1 -Repo OWNER/REPO -Version 1.1.7

3. 在脚本打印的 GitHub Releases 地址创建正式版本，标签 v1.1.7。附上 dist/RiftScope-1.1.7-x64-setup.exe 和同名 .sha256，填写变更说明，完成上传后发布并设为 Latest。文件名与标签里的版本号应一致。
4. 首次分发请使用已经写入仓库名的安装包。未配置仓库的 1.1.6 需手动下载一次新版本。
5. 后续发布递增版本号。用上一个已配置的版本打开「设置 → 版本更新 → 检查更新」，核对版本号和链接。

## 更新方式

手动查询 https://api.github.com/repos/OWNER/REPO/releases/latest ，仅接受正式三段版本号和对应的安装版附件。检查时只访问 GitHub，不发送召唤师信息。用户在浏览器下载后从托盘退出旧版，双击安装包，在原位置更新。卸载默认保留 %APPDATA%\RiftScope 下的用户数据。便携版不会被就地替换。

当前安装包未做 Authenticode 签名。校验文件可用于检查下载完整性。将来如需后台下载或自动安装，先建立代码签名和发布者校验流程。
