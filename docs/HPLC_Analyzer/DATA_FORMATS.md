# HPLC 数据格式

| 输入 | 提取内容 |
| --- | --- |
| ChemStation Area Percent Report PDF | 内部样品名、进样时间及体积、信号波长、峰号、RT、类型、峰宽、面积、峰高、面积百分比。支持跨页峰表和明确的无峰报告。 |
| ChemStation External Standard Report PDF | 样品元数据、RT、峰类型、峰面积、Amt/Area、Amount、单位和物质名。内嵌曲线保存斜率、截距、相关系数、残差 SD、RT 与可读出的范围。 |
| XLSX、XLS、CSV | 通用峰表、标准点表或资料预览。识别带单位的表头，保留未识别语义的工作表前 30 行。 |
| 扫描 PDF、PNG、JPG / JPEG | Tesseract OCR 识别文字；能识别的系数或标准点进入待核验曲线。未识别出完整数值时保留原件及识别文字。 |
| RAR、RAR5、ZIP | 展开带有原路径的成员，读取上述支持格式，记录加密、损坏或无法展开的条目。 |

ChemStation 报告内的 `Sample Name` 为原始样品身份。标题提示 `Sample Amount is 0!` 不影响峰表里的实测 `Amount`。`No peaks found` 和外标表的横线行分别记为无峰和未检出。`mg/mL` 作为规范浓度单位，`µg/mL` 和 `mg/L` 可按质量浓度换算。未知单位保留报告原文。

## 通用表格示例

峰表使用 `RT (min)` 与 `Peak Area`，可加 `Sample Name`、`Compound`、`Concentration (mg/mL)`。

```csv
Sample Name,Compound,RT (min),Peak Area,Concentration (mg/mL)
Run-01,Standard A,2.010,106.180,0.010
```

标准点表使用 `Compound`、`Concentration (mg/mL)` 和 `Peak Area`。同一个化合物的后续行可留空名称。带 RT 的校准表加 `Level` 列来区分标准点与普通色谱峰数据。

```csv
Compound,Concentration (mg/mL),Peak Area
Standard A,0.010,106.180
,0.050,544.130
,0.100,1063.000
```

归档条目与数据读取有大小保护。每批最多 1,000 个条目和 256 MiB 可读内容，单件最多 64 MiB。单个 PDF 最多 120 页。单份工作表最多 20,000 行。超限原因会显示在导入状态中。

## 输出

- Excel 包含 Overview、Sample Results、Peak Data、Calibration、Reaction Parameters、Group Statistics、QC Warnings。
- CSV 使用 UTF-8 BOM，包含逐样品及逐化合物的定量表和批次修订。
- PDF 含样品定量表、QC 类型计数及需处理的严重异常。
- PNG 和 SVG 导出当前显示的图表页。

报告版式参考 [Agilent ChemStation Quick Start](https://www.agilent.com/cs/library/usermanuals/public/G1960-90103_ChemStation_QuickStart.pdf) 与 [Agilent ChemStation Concepts and Workflows](https://www.agilent.com/cs/library/usermanuals/public/CS-LTS_01.11_Concepts_en.pdf)。
