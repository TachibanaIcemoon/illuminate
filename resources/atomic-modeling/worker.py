#!/usr/bin/env python3
"""illuminate's bounded local atomistic worker. JSON in, JSON out; no shell execution.

ASE Atoms is the algorithm data model. Stable UUIDs and constraint coordinate
bases are carried as arrays through operations, never inferred from atom indices
after a geometry-changing operation.
"""
from __future__ import annotations

import contextlib
import importlib.metadata
import io
import json
import math
import sys
import uuid
import warnings

# Keep the embedded runtime's existing search roots, including when DLL names
# extend a deep Windows installation directory beyond MAX_PATH.
if sys.platform == "win32" and len(sys.executable) > 110:
    sys.path[:] = ["\\\\?\\" + p if p[1:3] == ":\\" else p for p in sys.path]

import numpy as np
from ase import Atoms
from ase.build import bulk, make_supercell, surface
from ase.constraints import FixAtoms, FixCartesian, FixScaled
from ase.data import atomic_numbers
from ase.geometry import find_mic
from ase.io import read, write
from ase.neighborlist import natural_cutoffs, neighbor_list
from ase.spacegroup import crystal

MAX_ATOMS = 5000
MAX_BYTES = 16 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def vector(value, name, length=3, integer=False):
    require(isinstance(value, (list, tuple)) and len(value) == length, f"{name} 必须有 {length} 个分量。")
    result = np.asarray(value, dtype=float)
    require(np.all(np.isfinite(result)) and np.all(np.abs(result) < 1e7), f"{name} 含无效或过大的数值。")
    if integer:
        require(np.all(np.equal(result, np.rint(result))), f"{name} 必须是整数。")
        return result.astype(int)
    return result


def numeric(value, name, low, high):
    number = float(value)
    require(math.isfinite(number) and low <= number <= high, f"{name} 需在 {low}–{high} 范围内。")
    return number


def integer(value, name, low, high):
    number = numeric(value, name, low, high)
    require(number == int(number), f"{name} 必须是整数。")
    return int(number)


def new_id():
    return str(uuid.uuid4())


def check_id(value):
    require(isinstance(value,str), "原子 ID 必须为 UUID 字符串。")
    uuid.UUID(value)
    return value  # Swift UUID().uuidString is uppercase. IDs are opaque, case-sensitive references.


def to_ase(doc):
    require(isinstance(doc, dict), "缺少结构数据。")
    rows = doc.get("atoms", [])
    require(0 < len(rows) <= MAX_ATOMS, f"结构需有 1–{MAX_ATOMS} 个真实原子。")
    ids = [check_id(row["id"]) for row in rows]
    require(len({uuid.UUID(identity) for identity in ids}) == len(ids), "原子 ID 重复，未执行操作。")
    symbols = [row["element"] for row in rows]
    require(all(symbol in atomic_numbers and atomic_numbers[symbol] > 0 for symbol in symbols), "含未知元素或查询符号，不能用于原子建模。")
    positions = [vector(row["position"], "原子坐标") for row in rows]
    cell = np.asarray([vector(row, "晶格向量") for row in doc.get("cell", [[0]*3]*3)])
    require(cell.shape == (3, 3), "晶胞需为 3×3 行向量矩阵。")
    pbc = doc.get("pbc", [False]*3)
    require(len(pbc) == 3 and all(type(x) is bool for x in pbc), "周期边界需包含三个布尔值。")
    require(not any(pbc) or abs(np.linalg.det(cell)) > 1e-8, "周期结构的晶胞必须可逆。")
    masks = np.asarray([row.get("fixed", [False]*3) for row in rows], dtype=bool)
    require(masks.shape == (len(rows), 3), "原子约束需包含三个轴。")
    bases = [row.get("constraintBasis", "cartesian") for row in rows]
    require(all(x in ("cartesian", "fractional") for x in bases), "约束坐标基底无效。")
    require(abs(np.linalg.det(cell)) > 1e-8 or not any(bases[i] == "fractional" and any(masks[i]) for i in range(len(rows))), "分数坐标约束需要有效晶胞。")
    atoms = Atoms(symbols, positions=positions, cell=cell, pbc=pbc)
    atoms.new_array("ts_id", np.asarray(ids, dtype="U36"))
    atoms.new_array("ts_fixed", masks)
    atoms.new_array("ts_basis", np.asarray(bases, dtype="U10"))
    atoms.set_initial_charges([numeric(row.get("charge", 0), "原子电荷", -100, 100) for row in rows])
    atoms.set_tags([integer(row.get("tag", 0), "原子标签", -2147483648, 2147483647) for row in rows])
    constraints = []
    for index, (mask, basis) in enumerate(zip(masks, bases)):
        if any(mask):
            constraints.append((FixScaled if basis == "fractional" else FixCartesian)([index], mask=mask))
    atoms.set_constraint(constraints)
    atoms.info["IlluminateTitle"] = str(doc.get("title", "结构"))[:200]
    atoms.info["IlluminateMetadata"] = json.dumps(doc.get("metadata", {}), ensure_ascii=False)
    atoms.info["IlluminateBonds"] = json.dumps(doc.get("bonds", []), ensure_ascii=False)
    return atoms


def constraint_arrays(atoms):
    n = len(atoms)
    masks = np.zeros((n, 3), dtype=bool)
    bases = np.full(n, "cartesian", dtype="U10")
    if "ts_fixed" in atoms.arrays:
        masks[:] = atoms.arrays["ts_fixed"]
        bases[:] = atoms.arrays.get("ts_basis", bases)
    for constraint in atoms.constraints:
        indices = constraint.get_indices()
        require(isinstance(constraint, (FixAtoms, FixCartesian, FixScaled)), f"不支持约束 {type(constraint).__name__}；为防止约束丢失，未导入。")
        mask = [True]*3 if isinstance(constraint, FixAtoms) else constraint.mask
        basis = "fractional" if isinstance(constraint, FixScaled) else "cartesian"
        for index in indices:
            if any(masks[index]) and bases[index] != basis and not all(mask) and not all(masks[index]):
                raise ValueError("同一原子的混合笛卡尔/分数轴约束无法无损表示。")
            masks[index] |= mask
            if not all(masks[index]):
                bases[index] = basis
    return masks, bases


def inferred_bonds(atoms, ids):
    # S is the lattice shift of the END atom: displacement = r[j] - r[i] + S @ cell.
    i, j, shifts = neighbor_list("ijS", atoms, natural_cutoffs(atoms, mult=1.15), self_interaction=False)
    bonds, seen = [], set()
    for a, b, shift in zip(i, j, shifts):
        begin, end = ids[int(a)], ids[int(b)]
        image = tuple(int(x) for x in shift)
        if begin > end or (begin == end and image > tuple(-x for x in image)):
            begin, end, image = end, begin, tuple(-x for x in image)
        key = (begin, end, image)
        if key in seen:
            continue
        seen.add(key)
        bonds.append({"id": str(uuid.uuid5(uuid.NAMESPACE_URL, repr(key))), "begin": begin, "end": end, "order": 1, "image": list(image)})
        require(len(bonds) <= 40000, "推断键过多，请检查晶胞密度或原子重叠。")
    return bonds


def from_ase(atoms, source=None, title=None, bonds=None, metadata=None):
    require(0 < len(atoms) <= MAX_ATOMS, f"结果原子数超出 1–{MAX_ATOMS}。")
    require(np.all(np.isfinite(atoms.positions)), "结果含非有限坐标，未应用。")
    require(not any(atoms.pbc) or abs(atoms.cell.volume) > 1e-8, "结果周期晶胞无效。")
    source = source or {}
    original_ids = atoms.arrays.get("ts_id", [])
    ids, seen = [], set()
    for index in range(len(atoms)):
        identity = str(original_ids[index]) if len(original_ids) == len(atoms) else new_id()
        try:
            identity = check_id(identity)
        except (ValueError, TypeError, AttributeError):
            identity = new_id()
        if identity in seen:
            identity = new_id()
        ids.append(identity)
        seen.add(identity)
    masks, bases = constraint_arrays(atoms)
    meta = dict(source.get("metadata", {}))
    try:
        meta.update(json.loads(atoms.info.get("IlluminateMetadata", atoms.info.get("TimStudyMetadata", "{}"))))
    except (ValueError, TypeError):
        pass
    if metadata:
        meta.update(metadata)
    document = {
        "id": source.get("id", new_id()),
        "title": str(title or source.get("title") or atoms.info.get("IlluminateTitle") or atoms.info.get("TimStudyTitle") or "结构")[:200],
        "atoms": [{"id": ids[i], "element": atom.symbol, "position": [float(x) for x in atom.position],
                   "fixed": [bool(x) for x in masks[i]], "constraintBasis": str(bases[i]),
                   "charge": float(atoms.get_initial_charges()[i]), "tag": int(atoms.get_tags()[i])}
                  for i, atom in enumerate(atoms)],
        "bonds": inferred_bonds(atoms, ids) if bonds is None else bonds,
        "cell": atoms.cell.array.tolist(), "pbc": [bool(x) for x in atoms.pbc],
        "metadata": {str(k): str(v) for k, v in meta.items()},
    }
    return document


def require_nonperiodic(atoms):
    require(not any(atoms.pbc), "分子力场不用于周期晶体/金属表面；请导出到适用的周期计算程序。")


def rdkit_molecule(doc):
    from rdkit import Chem
    atoms = to_ase(doc)
    require_nonperiodic(atoms)
    rw = Chem.RWMol()
    lookup = {}
    for index, row in enumerate(doc["atoms"]):
        atom = Chem.Atom(row["element"])
        charge = row.get("charge", 0)
        require(abs(charge-round(charge)) < 1e-7, "分子力场要求整数形式电荷；当前电荷为非整数。")
        atom.SetFormalCharge(int(round(charge)))
        rw.AddAtom(atom)
        lookup[row["id"]] = index
    orders = {1: Chem.BondType.SINGLE, 2: Chem.BondType.DOUBLE, 3: Chem.BondType.TRIPLE, 4: Chem.BondType.AROMATIC}
    for bond in doc.get("bonds", []):
        require(bond.get("image", [0, 0, 0]) == [0, 0, 0], "分子力场不支持周期跨胞键。")
        require(bond["begin"] in lookup and bond["end"] in lookup and bond["order"] in orders, "分子键引用或键级无效。")
        rw.AddBond(lookup[bond["begin"]], lookup[bond["end"]], orders[bond["order"]])
    mol = rw.GetMol()
    Chem.SanitizeMol(mol)
    conf = Chem.Conformer(len(atoms))
    for i, point in enumerate(atoms.positions):
        conf.SetAtomPosition(i, tuple(point))
    mol.AddConformer(conf)
    return mol, atoms


def rdkit_to_document(mol, atoms=None, source=None):
    if atoms is None:
        atoms = Atoms([atom.GetSymbol() for atom in mol.GetAtoms()])
    else:
        old_count = len(atoms)
        if mol.GetNumAtoms() > old_count:
            old_ids = list(atoms.arrays.get("ts_id", [new_id() for _ in atoms]))
            old_tags = atoms.get_tags().copy()
            masks, bases = constraint_arrays(atoms)
            atoms = Atoms([atom.GetSymbol() for atom in mol.GetAtoms()], cell=atoms.cell, pbc=False)
            atoms.new_array("ts_id", np.asarray(old_ids+[new_id() for _ in range(mol.GetNumAtoms()-old_count)], dtype="U36"))
            atoms.new_array("ts_fixed", np.vstack([masks, np.zeros((mol.GetNumAtoms()-old_count, 3), dtype=bool)]))
            atoms.new_array("ts_basis", np.asarray(list(bases)+["cartesian"]*(mol.GetNumAtoms()-old_count), dtype="U10"))
            atoms.set_tags(list(old_tags)+[0]*(mol.GetNumAtoms()-old_count))
    atoms.set_positions(mol.GetConformer().GetPositions(), apply_constraint=False)
    atoms.set_initial_charges([atom.GetFormalCharge() for atom in mol.GetAtoms()])
    document = from_ase(atoms, source=source, bonds=[])
    existing = {(b["begin"], b["end"]): b["id"] for b in (source or {}).get("bonds", [])}
    ids = [row["id"] for row in document["atoms"]]
    for bond in mol.GetBonds():
        a, b = ids[bond.GetBeginAtomIdx()], ids[bond.GetEndAtomIdx()]
        # RDKit can flag a ring triple bond as aromatic. Preserve its order.
        order = 3 if bond.GetBondTypeAsDouble() == 3 else 4 if bond.GetIsAromatic() else int(round(bond.GetBondTypeAsDouble()))
        document["bonds"].append({"id": existing.get((a, b), existing.get((b, a), new_id())), "begin": a, "end": b, "order": order, "image": [0, 0, 0]})
    return document


def minimize_molecule(mol, parameters, source=None):
    from rdkit.Chem import AllChem
    force_field = parameters.get("force_field", "MMFF94")
    require(force_field in ("MMFF94", "UFF"), "力场只支持 MMFF94 或 UFF。")
    steps = integer(parameters.get("steps", 250), "优化步数", 1, 2000)
    if force_field == "MMFF94":
        require(AllChem.MMFFHasAllMoleculeParams(mol), "MMFF94 缺少此结构的参数；可尝试 UFF 或导出专用计算程序。")
        props = AllChem.MMFFGetMoleculeProperties(mol)
        field = AllChem.MMFFGetMoleculeForceField(mol, props)
    else:
        require(AllChem.UFFHasAllMoleculeParams(mol), "UFF 缺少此结构的参数，未修改坐标。")
        field = AllChem.UFFGetMoleculeForceField(mol)
    require(field is not None, "无法建立分子力场。")
    for index, atom in enumerate((source or {}).get("atoms", [])):
        fixed = atom.get("fixed", [False]*3)
        require(not any(fixed) or all(fixed), "此分子优化器仅支持整原子固定；部分坐标约束请用外部优化器。")
        if all(fixed):
            field.AddFixedPoint(index)
    field.Initialize()
    before = float(field.CalcEnergy())
    code = field.Minimize(maxIts=steps)
    require(code in (0, 1), "力场初始化/优化失败，未修改结构。")
    return {"force_field": force_field, "converged": str(code == 0).lower(), "energy_before_kcal_mol": str(before),
            "energy_after_kcal_mol": str(float(field.CalcEnergy())), "max_steps": str(steps)}


def format_name(name):
    value = str(name).lower().lstrip(".")
    formats = {"xyz": "extxyz", "extxyz": "extxyz", "cif": "cif", "poscar": "vasp", "contcar": "vasp", "vasp": "vasp", "pdb": "proteindatabank"}
    require(value in formats, "文件格式仅支持 CIF、XYZ、POSCAR/CONTCAR、PDB。")
    return formats[value]


def import_file(request):
    fmt = format_name(request.get("format", "xyz"))
    content = request.get("content", "")
    require(isinstance(content, str) and 0 < len(content.encode()) <= MAX_BYTES, "结构文件为空或超过 16 MB。")
    parser_warning = []
    try:
        frames = read(io.StringIO(content), format=fmt, index=":")
    except Exception:
        if fmt != "cif":
            raise
        # Published CIFs can use legacy Hermann–Mauguin spellings unsupported
        # by ASE's database while supplying valid explicit symmetry operations.
        from pymatgen.io.cif import CifParser
        structures = CifParser.from_str(content).parse_structures(primitive=False, on_error="raise")
        require(all(structure.is_ordered for structure in structures), "CIF 含部分占位或混合占位，当前建模器仅接受有序结构。")
        frames = [Atoms([site.specie.symbol for site in structure], positions=structure.cart_coords,
                        cell=structure.lattice.matrix, pbc=True) for structure in structures]
        parser_warning.append("ASE 未能解析此 CIF，已由 pymatgen 按文件对称操作展开，再转为 ASE 结构。")
    require(len(frames) > 0, "文件中没有可读取结构。")
    atoms = frames[0]
    charge_source = "ASE initial_charges" if atoms.has("initial_charges") else "unspecified (zero default)"
    # ASE puts standard extxyz charge/charges fields in SinglePointCalculator
    # results, while the editing snapshot uses initial_charges. Preserve those
    # imported values when there is no explicit initial_charges array; never
    # overwrite an explicit initial array or modify the user's original file.
    if fmt == "extxyz" and not atoms.has("initial_charges") and atoms.calc is not None:
        imported_charges = atoms.calc.results.get("charges")
        if imported_charges is not None:
            imported_charges = np.asarray(imported_charges, dtype=float)
            require(imported_charges.shape == (len(atoms),) and np.all(np.isfinite(imported_charges)),
                    "扩展XYZ原子电荷数组的长度或数值无效。")
            atoms.set_initial_charges(imported_charges)
            charge_source = "extxyz SinglePointCalculator.charges"
    warning = parser_warning+([f"文件包含 {len(frames)} 帧；建模工作区仅导入第一帧。"] if len(frames) > 1 else [])
    if fmt == "cif":
        occupancy = atoms.info.get("occupancy", {})
        require(all(len(v) == 1 and abs(float(next(iter(v.values())))-1) < 1e-6 for v in occupancy.values()), "CIF 含部分占位或混合占位；当前有序建模器不会静默选取主元素，请先生成明确的有序结构。")
    doc = from_ase(atoms, title=request.get("parameters", {}).get("title", "导入结构"))
    encoded = atoms.info.get("IlluminateBonds", atoms.info.get("TimStudyBonds"))
    if fmt == "extxyz" and encoded is not None:
        bonds = json.loads(encoded) if isinstance(encoded,str) else encoded
        ids = {a["id"] for a in doc["atoms"]}
        require(isinstance(bonds,list) and len(bonds) <= 40000 and all(b["begin"] in ids and b["end"] in ids for b in bonds), "XYZ 内的自定义键表与原子 ID 不一致，未导入。")
        doc["bonds"] = bonds
    else:
        warning.append("文件未提供完整键级；显示键按共价半径和周期距离推断，请核对连接与键级。")
    if fmt == "proteindatabank":
        serials = [int(line[6:11]) for line in content.splitlines() if line.startswith(("ATOM  ", "HETATM"))]
        if len(serials) == len(atoms):
            counts = {}
            for line in content.splitlines():
                if not line.startswith("CONECT"):
                    continue
                fields = [line[i:i+5].strip() for i in range(6, len(line), 5)]
                if not fields or not fields[0]:
                    continue
                for value in set(fields[1:]):
                    if value and int(fields[0]) in serials and int(value) in serials:
                        key = tuple(sorted((serials.index(int(fields[0])), serials.index(int(value)))))
                        if key[0] != key[1]:
                            counts[key] = max(counts.get(key, 0), min(3, fields[1:].count(value)))
            if counts:
                doc["bonds"] = [{"id": new_id(), "begin": doc["atoms"][a]["id"], "end": doc["atoms"][b]["id"], "order": order, "image": [0, 0, 0]} for (a, b), order in counts.items()]
        warning.append("PDB 无明确周期边界标志；有 CRYST1 时按三维周期读入，请核对 PBC。")
    return {"structure": doc, "warnings": warning, "report": {"format": fmt, "frames": str(len(frames)), "charge_source": charge_source}}


def export_file(request):
    doc = request["structure"]
    atoms = to_ase(doc)
    fmt = format_name(request.get("format", "xyz"))
    warning = []
    if fmt == "vasp":
        require(atoms.cell.rank == 3, "POSCAR 导出需要完整可逆晶胞。")
        for row in doc["atoms"]:
            fixed = row.get("fixed", [False]*3)
            if row.get("constraintBasis", "cartesian") == "cartesian" and any(fixed) and not all(fixed):
                require(np.allclose(atoms.cell.array, np.diag(np.diag(atoms.cell.array)), atol=1e-9), "斜晶胞的部分笛卡尔轴约束不能准确写成 POSCAR 分数轴标志，请使用分数轴约束或 XYZ。")
        # ASE's VASP writer does not serialize FixCartesian, even for F/F/F.
        # Full fixation is basis-independent; the accepted partial Cartesian
        # case above is axis-aligned, so its flags are equivalent to FixScaled.
        vasp_constraints = []
        for index, row in enumerate(doc["atoms"]):
            mask = row.get("fixed", [False]*3)
            if all(mask):
                vasp_constraints.append(FixAtoms(indices=[index]))
            elif any(mask):
                vasp_constraints.append(FixScaled([index], mask=mask))
        atoms.set_constraint(vasp_constraints)
        if not all(atoms.pbc):
            warning.append("POSCAR 不记录非周期轴；导入时默认三维周期，请在计算程序中核对真空层与边界。")
        if any(abs(row.get("charge", 0)) > 1e-8 for row in doc["atoms"]):
            warning.append("POSCAR 不保存逐原子电荷。")
    if fmt in ("cif", "proteindatabank"):
        if any(any(row.get("fixed", [False]*3)) for row in doc["atoms"]):
            warning.append("此格式不保存原子坐标约束；原生工作区仍保留完整约束。")
        if fmt == "cif":
            require(atoms.cell.rank == 3, "CIF 导出需要完整晶胞；非周期分子请使用 XYZ/PDB。")
        if not all(atoms.pbc) and atoms.cell.rank == 3:
            warning.append("此格式不能准确记录部分周期边界，重新导入后请核对 PBC。")
    if fmt in ("cif", "vasp") and doc.get("bonds"):
        warning.append("此格式不保存化学键级和键表；重导入时按距离重建显示键，原生档案保留原键。")
    stream = io.StringIO()
    if fmt == "vasp":
        write(stream, atoms, format=fmt, direct=True, sort=False, vasp5=True)
    elif fmt == "extxyz":
        # ASE's generic move_mask is Cartesian and cannot express FixScaled.
        # The ts_fixed/ts_basis arrays retain the exact masks; do not additionally
        # create a contradictory Cartesian constraint on reimport.
        if any(row.get("constraintBasis") == "fractional" and any(row.get("fixed", [])) for row in doc["atoms"]):
            warning.append("分数轴约束使用 Extended XYZ 的 illuminate 扩展字段保存；其他软件可能忽略这些字段。")
        atoms.set_constraint([])
        write(stream, atoms, format=fmt, write_results=False)
    elif fmt == "cif":
        binary = io.BytesIO()
        write(binary, atoms, format=fmt)
        stream.write(binary.getvalue().decode())
    else:
        write(stream, atoms, format=fmt)
        serial = {row["id"]: index+1 for index, row in enumerate(doc["atoms"])}
        connects = []
        for bond in doc.get("bonds", []):
            if not any(bond.get("image", [0]*3)):
                order = min(3, bond["order"]) if bond["order"] != 4 else 1
                connects.append("CONECT"+f"{serial[bond['begin']]:5d}"+f"{serial[bond['end']]:5d}"*order)
        if connects:
            # Export is one structure, so omit MODEL/ENDMDL wrappers: some readers
            # stop at ENDMDL before reaching the global CONECT records.
            lines = [line for line in stream.getvalue().splitlines() if line.strip() != "END" and not line.startswith(("MODEL", "ENDMDL"))]
            stream = io.StringIO("\n".join(lines+connects+["END"])+"\n")
        if any(b["order"] == 4 for b in doc.get("bonds", [])):
            warning.append("PDB CONECT 无芳香键标记；芳香键按连接关系导出。")
    return {"text": stream.getvalue(), "warnings": warning, "report": {"format": fmt, "atoms": str(len(atoms))}}


def pymatgen_structure(atoms):
    from pymatgen.core import Lattice, Structure
    return Structure(Lattice(atoms.cell.array, pbc=tuple(bool(x) for x in atoms.pbc)), atoms.get_chemical_symbols(), atoms.positions,
                     coords_are_cartesian=True, to_unit_cell=False)


def adsorption_sites(atoms, height):
    require(atoms.pbc[0] and atoms.pbc[1] and not atoms.pbc[2], "吸附位点分析需要 a、b 周期而 c 非周期的 Slab。")
    try:
        from pymatgen.core.adsorption import AdsorbateSiteFinder
    except ImportError:
        from pymatgen.analysis.adsorption import AdsorbateSiteFinder
    normal = np.cross(atoms.cell[0], atoms.cell[1])
    normal /= np.linalg.norm(normal)
    if normal[2] < 0:
        normal *= -1
    finder = AdsorbateSiteFinder(pymatgen_structure(atoms), height=0.9, mi_vec=normal.tolist())
    sites = finder.find_adsorption_sites(distance=height, positions=("ontop", "bridge", "hollow"), symm_reduce=0.01)
    result = []
    for source, kind in (("ontop", "top"), ("bridge", "bridge"), ("hollow", "hollow")):
        for point in sites.get(source, []):
            result.append({"kind": kind, "position": [float(x) for x in point]})
    require(len(result) > 0, "未找到可用吸附位点，请检查 Slab 厚度、真空层和表面方向。")
    return result, normal


def dispatch(request):
    require(isinstance(request, dict), "请求必须为 JSON 对象。")
    op = request.get("operation")
    p = request.get("parameters") or {}
    if op == "capabilities":
        return {"report": {name: importlib.metadata.version(name) for name in ("ase", "numpy", "pymatgen", "spglib", "rdkit")}}
    if op == "read":
        return import_file(request)
    if op == "write":
        return export_file(request)
    if op == "molecule":
        from rdkit import Chem
        from rdkit.Chem import AllChem
        smiles = p.get("smiles", "")
        require(isinstance(smiles, str) and 0 < len(smiles) <= 4000, "请输入有效 SMILES（最多 4000 字符）。")
        mol = Chem.MolFromSmiles(smiles)
        require(mol is not None, "SMILES 无法解析。")
        mol = Chem.AddHs(mol)
        require(mol.GetNumAtoms() <= 500, "分子构象生成最多支持 500 个原子。")
        settings = AllChem.ETKDGv3()
        settings.randomSeed = 0x5415
        embedded = AllChem.EmbedMolecule(mol, settings)
        relaxed_ring = embedded < 0 and any(
            bond.IsInRing() and bond.GetBondType() == Chem.BondType.TRIPLE for bond in mol.GetBonds())
        if relaxed_ring:
            # Linear sp-angle preferences can be incompatible with a small ring.
            # Keep connectivity, stereochemistry, distance bounds and the seed.
            settings.useBasicKnowledge = False
            embedded = AllChem.EmbedMolecule(mol, settings)
        require(embedded == 0, "RDKit 无法生成此分子的合理初始构象。")
        report = minimize_molecule(mol, p) if p.get("optimize", True) else {"converged": "false", "method": "ETKDGv3 initial geometry"}
        require(np.isfinite(mol.GetConformer().GetPositions()).all(), "三维构象含无效坐标，未保存。")
        doc = rdkit_to_document(mol)
        doc["title"] = p.get("title", smiles)[:200]
        notices = [] if report.get("converged") == "true" else ["初始构象已生成，但未达到力场收敛标准。"]
        if relaxed_ring:
            report["embedding"] = "ETKDGv3 (ring triple bond, useBasicKnowledge=False)"
            doc["metadata"]["embedding"] = report["embedding"]
            notices.append("环内三键使用放宽键角偏好的距离几何构象，仅用于结构预览。")
        return {"structure": doc, "report": report, "warnings": notices}
    if op == "bulk":
        element = p.get("element", "Cu")
        require(element in atomic_numbers and atomic_numbers[element] > 0, "体相元素无效。")
        kind = p.get("crystal", "fcc").lower()
        require(kind in ("fcc", "bcc", "hcp"), "体相类型仅支持 FCC、BCC、HCP。")
        a = numeric(p.get("a", 3.6), "晶格常数 a", 0.5, 1000)
        c = numeric(p.get("c", a*math.sqrt(8/3)), "晶格常数 c", 0.5, 1000) if kind == "hcp" else None
        atoms = bulk(element, crystalstructure=kind, a=a, c=c, cubic=bool(p.get("cubic", True)) if kind != "hcp" else False)
        return {"structure": from_ase(atoms, title=f"{element} {kind.upper()}", metadata={"builder": "ASE bulk"}), "report": {"crystal": kind}}
    if op == "crystal":
        lengths = vector(p.get("lengths", [5, 5, 5]), "晶格常数")
        angles = vector(p.get("angles", [90, 90, 90]), "晶胞角")
        require(np.all(lengths > 0.1) and np.all(lengths <= 1000), "晶格常数需为正数且不超过 1000 Å。")
        require(np.all(angles > 0) and np.all(angles < 180), "晶胞角需在 0° 与 180° 之间。")
        group = integer(p.get("spacegroup", 1), "空间群", 1, 230)
        symbols = p.get("species", [])
        coordinates = p.get("fractional", [])
        require(0 < len(symbols) == len(coordinates) <= 500, "元素与分数坐标数量需相同（1–500 个不等价位点）。")
        require(all(symbol in atomic_numbers and atomic_numbers[symbol] > 0 for symbol in symbols), "晶体元素无效。")
        basis = [vector(point, "分数坐标") for point in coordinates]
        atoms = crystal(symbols=symbols, basis=basis, spacegroup=group, cellpar=list(lengths)+list(angles), onduplicates="error")
        return {"structure": from_ase(atoms, title=p.get("title", f"空间群 {group} 晶体"), metadata={"spacegroup_input": str(group)}), "report": {"spacegroup_input": str(group)}}
    doc = request.get("structure")
    atoms = to_ase(doc)
    if op == "infer_bonds":
        return {"structure": from_ase(atoms, source=doc), "report": {"method": "ASE covalent radii × 1.15; periodic image-aware"}}
    if op in ("add_hydrogens", "optimize"):
        from rdkit import Chem
        mol, atoms = rdkit_molecule(doc)
        require(mol.GetNumAtoms() <= 500, "分子力场最多支持 500 个原子。")
        report = {}
        if op == "add_hydrogens":
            mol = Chem.AddHs(mol, addCoords=True)
            require(mol.GetNumAtoms() <= 500, "补氢后超过 500 个原子。")
        else:
            require(all(atom.GetNumImplicitHs() == 0 for atom in mol.GetAtoms()), "优化前请先自动补氢；避免力场遗漏隐式氢。")
            report = minimize_molecule(mol, p, source=doc)
        return {"structure": rdkit_to_document(mol, atoms, source=doc), "report": report,
                "warnings": ["达到最大步数，几何未收敛，请继续优化或导出计算。"] if report.get("converged") == "false" else []}
    if op == "symmetry":
        import spglib
        require(all(atoms.pbc), "三维空间群分析要求三个方向都周期。")
        tolerance = numeric(p.get("symprec", 0.001), "对称性容差", 1e-7, 0.5)
        dataset = spglib.get_symmetry_dataset((atoms.cell.array, atoms.get_scaled_positions(), atoms.numbers), symprec=tolerance)
        require(dataset is not None, "spglib 未找到有效对称性，请检查结构和容差。")
        return {"report": {"spacegroup_number": str(dataset.number), "international": dataset.international, "hall": dataset.hall,
                           "pointgroup": dataset.pointgroup, "operations": str(len(dataset.rotations)), "symprec_A": str(tolerance)}}
    if op in ("supercell", "transform_cell"):
        require(any(atoms.pbc), "超胞生成需要至少一个周期方向。")
        matrix = np.asarray([vector(row, "超胞矩阵", integer=True) for row in p.get("matrix", [[2,0,0],[0,2,0],[0,0,2]])])
        require(matrix.shape == (3, 3), "超胞矩阵需为 3×3。")
        determinant = int(round(np.linalg.det(matrix)))
        require(determinant != 0 and len(atoms)*abs(determinant) <= MAX_ATOMS, "超胞矩阵奇异或结果超过 5000 原子。")
        for axis, periodic in enumerate(atoms.pbc):
            if not periodic:
                identity = np.eye(3,dtype=int)[axis]
                require(np.array_equal(matrix[axis],identity) and np.array_equal(matrix[:,axis],identity), "超胞矩阵不能重复或混合非周期方向。")
        masks, bases = constraint_arrays(atoms)
        partial_fractional = [i for i in range(len(atoms)) if bases[i] == "fractional" and any(masks[i]) and not all(masks[i])]
        if partial_fractional:
            monomial = np.all(np.count_nonzero(matrix,axis=0) == 1) and np.all(np.count_nonzero(matrix,axis=1) == 1)
            require(monomial, "非对角晶胞变换无法无损保留部分分数轴约束，请先转为整原子固定或解除该约束。")
            permutation = np.argmax(np.abs(matrix),axis=1)
            for i in partial_fractional:
                masks[i] = masks[i][permutation]
            atoms.set_array("ts_fixed",masks)
        atoms.set_constraint([])  # Arrays, rather than index-bound ASE constraints, carry every replicated atom's mask.
        result = make_supercell(atoms, matrix, order="cell-major", wrap=True)
        return {"structure": from_ase(result, source=doc, metadata={"last_supercell": json.dumps(matrix.tolist())}), "report": {"determinant": str(determinant)},
                "warnings": ["晶胞变换后显示键按周期距离重建；自定义键级/删除的显示键需重新核对。"]}
    if op == "slab":
        require(all(atoms.pbc), "切面需要完整三维周期体相晶胞。")
        miller = vector(p.get("miller", [1, 1, 1]), "Miller 指数", integer=True)
        require(any(miller) and np.max(np.abs(miller)) <= 8, "Miller 指数不可全零，绝对值最多 8。")
        layers = integer(p.get("layers", 4), "表面等价层数", 1, 100)
        vacuum = numeric(p.get("vacuum", 15), "总真空间隙", 1, 200)
        repeats = vector(p.get("repeat", [1, 1]), "面内超胞", length=2, integer=True)
        require(np.all(repeats >= 1) and np.all(repeats <= 30), "面内超胞为 1–30 的整数。")
        require(len(atoms)*layers*int(np.prod(repeats)) <= MAX_ATOMS, "Slab 结果超过 5000 原子。")
        masks, _ = constraint_arrays(atoms)
        require(not any(any(mask) and not all(mask) for mask in masks), "切面会旋转晶胞，当前不能无损变换部分轴约束；请先解除或改为整原子固定。")
        result = surface(atoms, tuple(miller), layers, vacuum=vacuum/2, periodic=False)
        result = result.repeat((int(repeats[0]), int(repeats[1]), 1))
        result.set_pbc([True, True, False])
        return {"structure": from_ase(result, source=doc, title=doc.get("title", "表面")+f" ({','.join(map(str,miller))}) Slab",
                                       metadata={"miller": json.dumps(miller.tolist()), "vacuum_gap_A": str(vacuum), "builder": "ASE surface: equivalent lattice layers"}),
                "report": {"layers": str(layers), "vacuum_gap_A": str(vacuum), "pbc": "a,b periodic; c nonperiodic"},
                "warnings": ["layers 指等价晶格层数，并不总等于逐原子平面数；请检查表面终止和层数。", "切面后的显示键按周期距离重建，原体相自定义键级需重新核对。"]}
    if op in ("sites", "adsorb"):
        height = numeric(p.get("height", 2), "吸附高度", 0.5, 30)
        sites, normal = adsorption_sites(atoms, height)
        if op == "sites":
            return {"report": {"sites": json.dumps(sites), "normal": json.dumps(normal.tolist())}}
        fragment = p.get("fragment")
        adsorbate = to_ase(fragment)
        require_nonperiodic(adsorbate)
        require(not any(a.get("constraintBasis", "cartesian") == "fractional" and any(a.get("fixed", [False]*3)) and not all(a.get("fixed", [False]*3)) for a in fragment["atoms"]),
                "吸附片段的部分分数轴约束属于原晶胞，不能直接迁移到表面晶胞；请先解除或改为整原子固定。")
        require(len(atoms)+len(adsorbate) <= MAX_ATOMS, "吸附体系超过 5000 原子。")
        kind = p.get("kind", "top")
        choices = [site for site in sites if site["kind"] == kind]
        require(len(choices) > 0, f"此表面未找到 {kind} 位点。")
        chosen = choices[integer(p.get("site_index", 0), "位点序号", 0, len(choices)-1)]
        anchor = integer(p.get("anchor", 0), "分子锚定原子", 0, len(adsorbate)-1)
        rotations = vector(p.get("rotation", [0, 0, 0]), "旋转角")
        offset = vector(p.get("offset", [0, 0, 0]), "吸附平移")
        # Place the selected anchor exactly at the site+height, rotate around that anchor.
        origin = adsorbate.positions[anchor].copy()
        for angle, axis in zip(rotations, ("x", "y", "z")):
            adsorbate.rotate(float(angle), axis, center=origin, rotate_cell=False)
        adsorbate.translate(np.asarray(chosen["position"])+offset-adsorbate.positions[anchor])
        # Constraints are carried per atom; UUID collisions are fixed by from_ase.
        masks_a, basis_a = constraint_arrays(atoms)
        masks_b, basis_b = constraint_arrays(adsorbate)
        ids_a = list(atoms.arrays.get("ts_id", [new_id() for _ in atoms]))
        ids_b = [new_id() for _ in adsorbate]
        combined = atoms+adsorbate
        combined.set_constraint([])
        for name, values in (("ts_id", np.asarray(ids_a+ids_b, dtype="U36")), ("ts_fixed", np.vstack([masks_a,masks_b])), ("ts_basis", np.asarray(list(basis_a)+list(basis_b),dtype="U10"))):
            combined.set_array(name, values)
        # Reject atom overlap using the correct minimum image in the slab plane.
        for point in adsorbate.positions:
            _, distances = find_mic(atoms.positions-point, atoms.cell, pbc=atoms.pbc)
            require(float(np.min(distances)) >= 0.5, "吸附分子与表面原子过近，请增大高度或调整位点。")
        result = from_ase(combined, source=doc, metadata={"adsorption_site": kind, "adsorption_height_A": str(height)})
        # Preserve molecular bond orders; do not guess metal–adsorbate chemistry from distance.
        result["bonds"] = [dict(b) for b in doc.get("bonds", [])]
        mapping = {old["id"]: result["atoms"][len(atoms)+i]["id"] for i,old in enumerate(fragment["atoms"])}
        for bond in fragment.get("bonds", []):
            result["bonds"].append({**bond, "id": new_id(), "begin": mapping[bond["begin"]], "end": mapping[bond["end"]]})
        return {"structure": result, "report": {"site": kind, "height_A": str(height), "anchor": str(anchor)}, "warnings": ["吸附构型仅为初始几何，未计算吸附能或表面弛豫。"]}
    raise ValueError(f"不支持操作：{op}")


def run(request):
    log = io.StringIO()
    with warnings.catch_warnings(record=True) as caught, contextlib.redirect_stdout(log):
        warnings.simplefilter("always")
        result = dispatch(request)
    result.setdefault("warnings", [])
    messages = (str(item.message)[:400] for item in caught
                if not issubclass(item.category, (DeprecationWarning, FutureWarning)))
    result["warnings"].extend(list(dict.fromkeys(messages))[:8])
    if log.getvalue():
        result.setdefault("report", {})["engine_log"] = log.getvalue()[-1000:]
    return result


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES+1)
        require(len(raw) <= MAX_BYTES, "建模请求超过 16 MB。")
        result = run(json.loads(raw))
        output = json.dumps(result, ensure_ascii=False, allow_nan=False)
    except Exception as error:
        output = json.dumps({"error": f"{type(error).__name__}: {error}"}, ensure_ascii=False)
    print(output)


if __name__ == "__main__":
    main()
