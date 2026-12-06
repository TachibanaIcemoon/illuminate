# 开发、科学运行时与发布

## 开发环境

使用 Windows x64、Node.js 24 和 npm。在仓库根目录执行以下命令。

```powershell
npm ci
npm run build
npm run dev
```

\`npm run build\` 执行 TypeScript 检查、Vitest 测试、Vite 前端构建和 Electron 主进程编译。\`npm start\` 在构建后启动桌面应用，\`npm run preview:web\` 启动本地 HPLC 网页。

## 科学运行时

公开 Windows 版随附 Python Worker、CPython 3.13.9 和科学计算依赖。构建脚本通过 Python.org 恢复 Windows x64 嵌入式 Python，按 [哈希锁文件](../resources/atomic-modeling/requirements-windows-x64.txt) 从 PyPI 安装 42 个 wheel，并从校验过的归档恢复 Multiwfn 与 Bader。第三方许可和引擎来源见 [第三方许可与组件来源](../THIRD_PARTY_NOTICES.md)。

为开发准备科学环境时，可以在干净检出中用带 pip 的 Python 运行以下命令。Python 只用来安装源码构建阶段所需的依赖，发行包内的 Worker 使用随附解释器。

```powershell
pwsh -File scripts/restore-release-runtime.ps1
npm run dist:win:public
```

使用已准备好的旧科学归档时，可执行 \`pwsh -File scripts/restore-runtime.ps1 -PortableZip C:\Downloads\scientific-runtime.zip -CheckOnly\` 校验，再去掉 \`-CheckOnly\` 恢复本地运行时。对外发布采用上述公开构建脚本。原有本地工作簿通过 [本地工作簿配置](../resources/hplc-workbooks/README.md) 使用。

## 版本和 GitHub 发布

日常修改通过提交或 PR 合并到 \`main\`。CI 会恢复依赖、运行类型检查和测试，并构建桌面应用。

1. 更新 \`package.json\` 和 \`package-lock.json\` 中的版本号，在 [CHANGELOG.md](../CHANGELOG.md) 首节记录对应更新。
2. 将发布提交推送到 \`main\`。可以先在 GitHub Actions 手动运行 **Windows Release**，执行构建和安装验证。
3. 给正式发布的提交创建同名 Git 标签并推送。Alpha 用于早期预览，Beta 用于公开测试，正式版使用 \`vMAJOR.MINOR.PATCH\`。补丁修正错误，次版本增加功能，主版本承载重大升级。
4. 标签推送启动 Windows x64 构建。启动、安装卸载、Worker、HPLC 与持久化验证通过后，GitHub 会发布安装程序、完整免安装 ZIP 和 \`SHA256SUMS.txt\`。Alpha 与 Beta 发布为 Pre-release。

发布 \`v0.2.0-alpha\` 的标签命令示例。

```powershell
git tag -a v0.2.0-alpha -m "illuminate v0.2.0-alpha"
git push origin v0.2.0-alpha
```

## 下载和更新方式

公开版在启动后检查 GitHub Releases，也可使用 **帮助 → 检查更新**。可用版本同时提供安装程序与免安装 ZIP。更新程序按语义化版本选择发行版，下载并校验文件的大小和 SHA-256，再重启应用。测试版可发现更新的测试版和正式版，正式版使用正式发行渠道。

安装版沿用 NSIS 应用标识和原安装位置。免安装 ZIP 自带应用清单，更新时保留程序旁的其他文件。两种方式继续使用当前 Windows 用户原有的 `%APPDATA%\illuminate` 资料目录与配置。

v0.1.0-alpha 需要一次手动升级。运行新版安装程序，或把新版免安装 ZIP 完整解压到单独目录后再启动。v0.2.0-alpha 起可以使用应用内更新。旧版本的安装包和标签保留在对应发布页。
