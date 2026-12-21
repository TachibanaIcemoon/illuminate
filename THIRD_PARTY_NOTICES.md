# 第三方许可与组件来源

## 一、随包与内嵌组件

- **Model Context Protocol TypeScript SDK 1.29.0**，MIT，Copyright (c) 2024 Anthropic, PBC。用于本机标准输入输出服务的连接、工具发现和调用。许可原文见本文件附录。
- **Ajv 8.20.0**，MIT，Copyright (c) 2015-2021 Evgeny Poberezkin。用于按工具声明验证输入。许可原文见本文件附录。

- **LangGraph.js**。应用使用 [LangGraph.js](https://github.com/langchain-ai/langgraphjs) 1.8.1 与 [@langchain/core](https://github.com/langchain-ai/langchainjs) 1.5.6。随包依赖包括 LangGraph Checkpoint、LangGraph SDK、LangChain Protocol 和 LangSmith JS。相关 MIT 许可如下。

The MIT License

Copyright (c) 2024 LangChain
Copyright (c) LangChain, Inc.
Copyright (c) 2024 LangChain, Inc.
Copyright (c) 2026 LangChain, Inc.
Copyright 2026 langChain

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

- **本地语音识别**。Windows x64 版使用 [sherpa-onnx 2.0.4](https://github.com/k2-fsa/sherpa-onnx)（[Apache 2.0](resources/speech-models/sherpa-license.txt)）和 Microsoft ONNX Runtime（[MIT](resources/speech-models/onnxruntime-license.txt)）。SenseVoice 量化模型源自 ASLP-lab 的 WSYue-ASR，基于 Alibaba Group 的 FunAudioLLM / SenseVoiceSmall。[模型来源说明](resources/speech-models/README.md)、[许可原文](resources/speech-models/funasr-license.txt)与校验信息见 `resources/speech-models`。模型及词表未经修改。
- **Reactio Draw 1.16**。内嵌离线编辑器及其适配器使用 `MPL-2.0`。源码、上游版本和原始发行包校验值见 [源码来源](vendor/reactio-draw/SOURCE.md)，第三方代码和数据的许可见 [原始声明](vendor/reactio-draw/THIRD-PARTY-NOTICES.md) 和 [许可目录](vendor/reactio-draw/LICENSES)。
- **7-Zip 26.06**。用于 Spectrum / HPLC 的压缩文件读取。保留 Windows x64 程序、动态库及 [原始许可](resources/hplc-archive/License.txt)。匹配版本的 [对应源代码归档](resources/hplc-archive/7z2606-src.7z) 来自 [7-Zip 官方发行](https://github.com/ip7z/7zip/releases/tag/26.06)。
- **Multiwfn 与 Henkelman Bader**。许可、引用、版本和来源见 [引擎声明](resources/wavefunction-engine/NOTICE.txt)。Bader 的 [GPL 许可](resources/wavefunction-engine/bader/COPYING)、[对应源代码](resources/wavefunction-engine/bader/Bader-source.zip)、构建脚本和编译运行库声明在同一目录。
- **科学 Python 运行时**。来源与随附许可位置见 [科学运行时说明](resources/atomic-modeling/NOTICE.md)（包含 `NumPy`、`SciPy`、`Pandas`、`PyTorch`、`ASE`、`Pillow` 等兼容 `BSD-3-Clause` / `MIT` 发行包）。安装环境保留各个分发包的许可和元数据。
- **测试用参考数据**。Open Babel CDX 样例、pymatgen 和 IOData 体数据的来源及许可分别位于 [化学格式测试目录](src/renderer/chemistry/fixtures/chemdraw) 和 [波函数参考目录](src/renderer/wavefunction/reference)。
- **Node.js 依赖**。确定版本、来源及摘要见 [npm 锁文件](package-lock.json)，依赖发行包随附各自的许可证。

## 二、外部可选命令行与独立 Python 隔离引擎

- **EDBO+（Doyle Group 化学反应贝叶斯优化引擎，`MIT License`）**。上游项目地址为 [doyle-lab-ucla/edboplus](https://github.com/doyle-lab-ucla/edboplus)（参考论文：Shields et al., *Nature* 2021, `10.1038/s41586-021-03213-y`；Torres et al., *J. Am. Chem. Soc.* 2022, `10.1021/jacs.2c08592`）。Illuminate 通过独立子进程 JSON 桥接器 `electron/bo-python-bridge.ts`（环境变量 `ILLUMINATE_EDBOPLUS_PYTHON`）在独立 Python 环境中调用 EDBO+，不与 Atlas 或主程序混合任何内部代码。
- **Atlas（The Matter Lab 混合变量与未知约束贝叶斯优化引擎，`MIT License`）**。上游项目地址为 [the-matter-lab/atlas](https://github.com/the-matter-lab/atlas) 与 [the-matter-lab/olympus](https://github.com/the-matter-lab/olympus)。Illuminate 通过独立子进程 JSON 桥接器 `electron/bo-python-bridge.ts`（环境变量 `ILLUMINATE_ATLAS_PYTHON`）在独立 Python 环境中调用 Atlas，严格保持与 EDBO+ 的进程与依赖隔离。

## 三、科学算法参考项目与净室实现声明（Clean-Room & Open-Source Attribution）

- **MOCCA2（[Bayer-Group/MOCCA](https://github.com/Bayer-Group/MOCCA)，`MIT License`）**。`Spectrum` 模块（`src/shared/unified-skills/spectrum-pipeline.ts`）参照其公开算法文献（Eilers & Boelens AsLS 非对称最小二乘基线、SNIP 基线、Savitzky-Golay 导数自动寻峰、二维 UV-DAD 余弦谱图峰纯度 $\cos\theta$ 及重叠峰高斯/指数修正高斯 EMG 解卷积）使用 TypeScript 独立编写确定性管线，未复制上游 Python 源码。
- **OpenReadout（[openreadout/openreadout](https://github.com/openreadout/openreadout)，`MIT OR Apache-2.0` 双许可）**。`Spectrum` 模块的多厂商色谱/光谱文件格式识别与标准化转换层支持 Agilent ChemStation、Waters Empower、Shimadzu LabSolutions、Thermo Chromeleon、JASCO、PerkinElmer、JCAMP-DX 与通用 CSV/TSV 文本格式解析，并与 Illuminate 原生 HPLC PDF/RAR/Excel 解析器协同工作。
- **PyDOE & SciPy QMC（[pydoe/pydoe](https://github.com/pydoe/pydoe) & [scipy.stats.qmc](https://docs.scipy.org/doc/scipy/reference/stats.qmc.html)，`BSD-3-Clause License`）**。`Design` 模块（`src/shared/unified-skills/doe-engine.ts`）参照 Box-Hunter 最小低阶混杂生成元、Plackett & Burman (1946) Hadamard 正交表、Maximin 拉丁超立方采样与 Joe-Kuo Sobol 方向数公开数学规范，以纯 TypeScript 实现确定性实验设计矩阵引擎。
- **Discovery of Column Chromatography（[woshixuhao/Discovery_of_column_chromatography](https://github.com/woshixuhao/Discovery_of_column_chromatography)，`Apache-2.0 License`）与 RDKit（[rdkit/rdkit](https://github.com/rdkit/rdkit)，`BSD-3-Clause License`）**。`Separate` 模块（`src/shared/unified-skills/separate-engine.ts`）基于 Crippen 原子贡献 $\log P$、Ertl 拓扑极性表面积（TPSA）、Snyder 溶剂洗脱强度参数 $\varepsilon^0$ 与 Still (*J. Org. Chem.* 1978) 快速柱层析工程准则实现极性估算、带适用域与 $\pm\sigma_{R_f}$ 不确定度区间的洗脱剂推荐及分段收集规划。
- **TLC2.0 许可证合规排除声明（[boxuan-zhao/TLC2.0](https://github.com/boxuan-zhao/TLC2.0)，无开源许可证 / All Rights Reserved）**。经许可证审计，上游 `boxuan-zhao/TLC2.0` 仓库未声明标准开源许可证。为严格遵守著作权与开源合规要求，**Illuminate 未下载、未引用、未衍生亦未复制 `TLC2.0` 的任何一行代码、模型权重或资源文件（0 字节引入）**；`Separate` 中的 TLC 板基线、溶剂前沿、斑点质心识别与人工拖拽 $R_f$ 校准完全由团队基于经典数字图像处理原理（水平亮度梯度投影与局部对比度连通域质心检测）以 TypeScript 净室（Clean-Room）独立实现。

各组件的原始版权、许可条件和数据归属由相应文件规定。


## @modelcontextprotocol/sdk · MIT License

MIT License

Copyright (c) 2024 Anthropic, PBC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


## ajv · MIT License

The MIT License (MIT)

Copyright (c) 2015-2021 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
