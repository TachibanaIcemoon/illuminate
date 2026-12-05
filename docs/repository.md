# 开发与打包

## 工具链

使用 Windows x64、Node.js 24 和项目的 npm 锁文件。

```powershell
npm ci
npm run build
npm run dev
```

`npm run build` 包括 TypeScript 检查、Vitest 测试、Vite 前端构建和 Electron 主进程编译。`npm start` 在构建后打开桌面应用。`npm run preview:web` 在本地启用 HPLC 网页预览。

## 可选的科学运行时

桌面界面、HPLC、文献和对话可直接构建。原子建模与电子结构计算需要相应的本地 Python 或原生引擎。有效的 Windows x64 科学运行时归档可以用以下命令恢复。

```powershell
pwsh -File scripts/restore-runtime.ps1 -PortableZip C:\Downloads\scientific-runtime.zip -CheckOnly
pwsh -File scripts/restore-runtime.ps1 -PortableZip C:\Downloads\scientific-runtime.zip
```

脚本按 `resources/runtime-package.json` 核对归档的大小和 SHA-256，再将运行时写入项目的 `resources`。Multiwfn 和 Bader 也可在对应工作区选择已有引擎。组件来源与许可见 [第三方许可与组件来源](../THIRD_PARTY_NOTICES.md)。Bader 可选数值回归的参考输入见 [测试说明](../tests/fixtures/bader/README.md)。

## 验证与生成安装包

```powershell
npm run test:electron
npm run test:hplc:desktop
npm run dist:win
```

安装程序、`win-unpacked` 和更新日志在全部生成后放入 `release/v<版本号>`。开发用单独打包可运行 `pwsh -File scripts/build-windows.ps1 -Target Installer` 或使用 `-Target Portable`。完整科学版可以加 `-PortableZip` 在打包前恢复运行时。

对外分发使用干净检出。需要在本机预览个人工作簿时，可使用 [本地工作簿目录](../resources/hplc-workbooks/README.md) 或在界面选择文件。
