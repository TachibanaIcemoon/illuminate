# Windows结构工作区

移植依据：更新Swift源的`ChemicalDrawing/Editing/Formats/Keyboard/Selection/AromaticMatching`、`AtomicStructure`、`AtomicModeling*`及原始ASE worker。没有更改原项目。

- 二维图的x/y是绘图点；MOL转换使用24点/Å并反转y。`position`及三维晶胞行向量始终为Å，不把二维平面当成生成后的三维构象。
- 芳香键在数据中保留order=4；画布用最大匹配生成一致的Kekulé显示。编辑原子/键时清除旧三维构象。拖动一次只写一个撤销快照。
- 三维真实原子由UUID标识。周期键`image`表示末端晶格平移，显示复制像不是新原子。测量采用有界最近晶格向量搜索，适用于倾斜晶胞和部分周期方向。POSCAR选择性动力学标记使用晶格基；无法无损表示的部分笛卡尔轴约束会被拒绝。
- 项目资料存入公共IndexedDB持久层的drawing/modeling空间；导入原文件保存在Blob中。计算结果校验项目、文档及源版本，取消或过期结果不覆盖新资料。

## 本地引擎

纯编辑、图形、原生MOL/SDF/CDXML/CDX/XYZ/POSCAR/PDB/JSON入口不启动Python。CIF空间群展开、FCC/BCC/HCP、任意整数超胞、Miller切面、吸附位点、对称性及周期重建键调用原始ASE worker。

桌面包应包含Windows x64可执行Python及numpy、ASE、RDKit、spglib、pymatgen。主进程通过受限的JSON标准输入/输出调用worker，浏览器预览没有该权限；模块会明确报告缺失引擎。主agent已准备独立便携运行时，使用该运行时真实验证了库导入和本次化学worker。

`resources/atomic-modeling/chemistry_worker.py`使用RDKit执行SMILES读取/规范异构SMILES、Compute2DCoords、ETKDGv3和MMFF94/UFF。分子计算限500原子，力场能量为kcal/mol，报告实际收敛状态。未计算电子结构、吸附能或周期表面弛豫；没有替代力场的自写优化。

## 格式边界

导入高级ChemDraw查询/缩写、嵌入对象时报告未支持对象，并保留原文件；不会把MeCN文字自动推断成一个已确认的分子。支持普通原子、键、楔键、同位素/电荷、编组及单步反应角色/条件；高级排版不宣称完整保真。MOL/SDF不保存反应排版；需要完整 illuminate 编辑状态时用JSON。CIF交给实际ASE解析，避免省略空间群或部分占位。

LASP、Gaussian、LAMMPS、PLUMED的求解器未接入；VASP只导出POSCAR几何。没有显示可运行但实际空转的求解器按钮。
