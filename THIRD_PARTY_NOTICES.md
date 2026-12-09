# 第三方许可与组件来源

- **Reactio Draw 1.16**。内嵌离线编辑器及其适配器使用 MPL-2.0。源码、上游版本和原始发行包校验值见 [源码来源](vendor/reactio-draw/SOURCE.md)，第三方代码和数据的许可见 [原始声明](vendor/reactio-draw/THIRD-PARTY-NOTICES.md) 和 [许可目录](vendor/reactio-draw/LICENSES)。
- **7-Zip 26.06**。用于 HPLC 的压缩文件读取。保留 Windows x64 程序、动态库及 [原始许可](resources/hplc-archive/License.txt)。匹配版本的 [对应源代码归档](resources/hplc-archive/7z2606-src.7z) 来自 [7-Zip 官方发行](https://github.com/ip7z/7zip/releases/tag/26.06)。
- **Multiwfn 与 Henkelman Bader**。许可、引用、版本和来源见 [引擎声明](resources/wavefunction-engine/NOTICE.txt)。Bader 的 [GPL 许可](resources/wavefunction-engine/bader/COPYING)、[对应源代码](resources/wavefunction-engine/bader/Bader-source.zip)、构建脚本和编译运行库声明在同一目录。
- **科学 Python 运行时**。来源与随附许可位置见 [科学运行时说明](resources/atomic-modeling/NOTICE.md)。安装环境保留各个分发包的许可和元数据。
- **测试用参考数据**。Open Babel CDX 样例、pymatgen 和 IOData 体数据的来源及许可分别位于 [化学格式测试目录](src/renderer/chemistry/fixtures/chemdraw) 和 [波函数参考目录](src/renderer/wavefunction/reference)。
- **Node.js 依赖**。确定版本、来源及摘要见 [npm 锁文件](package-lock.json)，依赖发行包随附各自的许可证。
- **PaperSearch（外部可选命令行工具，适配验证版本 v0.9.1，commit `9f51ddc439790b7e1d074da55a1602d4b28c77de`，AGPL-3.0-only）**。上游项目地址为 [dr-dumpling/PaperSearch](https://github.com/dr-dumpling/PaperSearch)。PaperSearch 是由用户自行安装的可选外部命令行程序，Illuminate 仅在独立子进程（out-of-process）中通过标准命令行参数调用并读取其标准输出 JSON 结果；Illuminate 不内嵌、不修改、不捆绑也不再分发 PaperSearch 的任何源代码或二进制文件。任何对 PaperSearch 本身进行修改或再分发的用户与分发者须遵守 AGPL-3.0 许可证要求。

各组件的原始版权、许可条件和数据归属由相应文件规定。
