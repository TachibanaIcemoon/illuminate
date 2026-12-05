# 贡献指南

1. 从最新的 `main` 创建分支，说明修改的需求或复现条件。
2. 在 Windows x64 上使用 Node.js 24 和 `npm ci` 恢复锁定依赖。
3. 运行 `npm run build`。涉及桌面入口、文件导入或工作区联动时，运行对应的桌面测试。
4. 提交针对 `main` 的 Pull Request，列出影响范围、验证结果以及使用的测试样例。
5. 新增依赖、代码、图像或数据时，在 [第三方许可与组件来源](THIRD_PARTY_NOTICES.md) 或相应资源目录记录来源和许可。

使用合成或获准公开的样例。API Key、SSH 凭据、资料库、真实实验原件和导出结果留在本机。发布版本的 `package.json`、`package-lock.json` 和 [更新日志](CHANGELOG.md) 使用同一个版本号。
