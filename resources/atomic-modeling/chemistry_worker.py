#!/usr/bin/env python3
"""Windows chemical drawing bridge. One bounded JSON request and one JSON response.

Request: {operation:'chemistry', parameters:{action:'read_smiles'|'write_smiles'|
 'clean2d'|'build3d'|'minimize', smiles?:str, drawing?:ChemicalDrawing,
 force_field?:'MMFF94'|'UFF', steps?:int}}.
Response: {drawing?:ChemicalDrawing,text?:str,report?:dict,warnings?:list,error?:str}.
Coordinates in drawing x/y are screen points (24 points per angstrom, y down).
position/conformer coordinates are real angstroms, never inferred from the 2D canvas.
Requires RDKit with compiled ETKDG/MMFF/UFF support; no downloaded model/data.
"""
from __future__ import annotations
import contextlib
import copy
import datetime
import io
import json
import math
import sys
import uuid

# Keep the embedded runtime's existing search roots, including when DLL names
# extend a deep Windows installation directory beyond MAX_PATH.
if sys.platform == "win32" and len(sys.executable) > 110:
    sys.path[:] = ["\\\\?\\" + p if p[1:3] == ":\\" else p for p in sys.path]

MAX_BYTES = 16 * 1024 * 1024


def require(ok, message):
    if not ok:
        raise ValueError(message)


def uid():
    return str(uuid.uuid4())


def drawing_molecule(drawing, spatial=False):
    from rdkit import Chem
    from rdkit.Geometry import Point3D
    require(isinstance(drawing, dict), "缺少二维结构。")
    source = (drawing.get("conformer") or drawing) if spatial else drawing
    require(isinstance(source, dict), "请先生成三维构象。")
    atoms, bonds = source.get("atoms", []), source.get("bonds", [])
    require(0 < len(atoms) <= 500 and len(bonds) <= 1500, "化学引擎支持1–500个原子。")
    require(not any(a.get("query") is not None for a in atoms + drawing.get("atoms", [])),
            "结构含查询原子或未展开缩写；请先展开或替换为明确原子，未将查询当作确定分子计算。")
    require(not any(b.get("queryOrder") is not None for b in bonds + drawing.get("bonds", [])),
            "结构含查询键或特殊键，未将其降为普通单键计算。")
    molecule, ids = Chem.RWMol(), {}
    aromatic_ids = {b[k] for b in bonds if b.get("order") == 4 for k in ("begin", "end")}
    for a in atoms:
        require(a.get("id") not in ids, "存在重复原子ID。")
        require(a.get("element") != "X", "X是查询符号，请先替换为具体元素。")
        atom = Chem.Atom(a["element"])
        charge = a.get("charge", 0)
        require(isinstance(charge, int) and -8 <= charge <= 8, "原子电荷无效。")
        atom.SetFormalCharge(charge)
        if a.get("hydrogenCount") is not None:
            count = a["hydrogenCount"]
            require(type(count) is int and 0 <= count <= 8, "显式氢数无效。")
            neighbors = {b["end"] if b["begin"] == a["id"] else b["begin"] for b in bonds if a["id"] in (b["begin"], b["end"])}
            materialized = sum(other.get("element") == "H" and other.get("id") in neighbors for other in atoms)
            atom.SetNumExplicitHs(max(0, count-materialized))
            atom.SetNoImplicit(True)
        if a.get("isotope"):
            atom.SetIsotope(int(a["isotope"]))
        if a.get("mapNumber"):
            atom.SetAtomMapNum(int(a["mapNumber"]))
        radical = a.get("radical")
        if radical:
            require(radical in ("doublet", "triplet"), "单重态自由基不能由当前RDKit桥接无损表示。")
            atom.SetNumRadicalElectrons(1 if radical == "doublet" else 2)
        atom.SetProp("ts_id", a["id"])
        atom.SetIsAromatic(a["id"] in aromatic_ids)
        ids[a["id"]] = molecule.AddAtom(atom)
    types = {1: Chem.BondType.SINGLE, 2: Chem.BondType.DOUBLE, 3: Chem.BondType.TRIPLE, 4: Chem.BondType.AROMATIC}
    for b in bonds:
        require(b.get("begin") in ids and b.get("end") in ids and b.get("order") in types, "化学键无效。")
        a, c = ids[b["begin"]], ids[b["end"]]
        molecule.AddBond(a, c, types[b["order"]])
        edge = molecule.GetBondBetweenAtoms(a, c)
        edge.SetProp("ts_id", b["id"])
        stereo = b.get("stereo", "plain")
        if stereo == "wedge":
            edge.SetBondDir(Chem.BondDir.BEGINWEDGE)
        elif stereo == "hash":
            edge.SetBondDir(Chem.BondDir.BEGINDASH)
        elif stereo == "wavy":
            edge.SetBondDir(Chem.BondDir.UNKNOWN)
    mol = molecule.GetMol()
    Chem.SanitizeMol(mol)
    conformer = Chem.Conformer(len(atoms))
    conformer.Set3D(spatial)
    for i, a in enumerate(atoms):
        p = a.get("position") if spatial else [a["x"] / 24, -a["y"] / 24, 0]
        require(isinstance(p, list) and len(p) == 3 and all(isinstance(v, (float, int)) and math.isfinite(v) for v in p), "原子坐标无效。")
        conformer.SetAtomPosition(i, Point3D(*p))
    mol.AddConformer(conformer, assignId=True)
    if spatial:
        Chem.AssignStereochemistryFrom3D(mol)
    else:
        Chem.AssignChiralTypesFromBondDirs(mol)
        Chem.SetBondStereoFromDirections(mol)
    Chem.AssignStereochemistry(mol, cleanIt=True, force=True, flagPossibleStereoCenters=True)
    # E/Z is part of the chemical graph. Wedge/hash only describe tetrahedral
    # centers; they cannot restore a double bond's two reference substituents.
    # RDKit's E/Z enum uses the highest-CIP-ranked substituent at each end.
    # Compute those ranks after atom chirality is assigned, then restore the
    # saved descriptor explicitly rather than guessing it from 2D placement.
    for source_bond in bonds:
        descriptor = source_bond.get("cipStereo")
        if source_bond["order"] != 2 or descriptor not in ("E", "Z"):
            continue
        begin, end = ids[source_bond["begin"]], ids[source_bond["end"]]
        edge = mol.GetBondBetweenAtoms(begin, end)
        references = []
        for center, partner in ((begin, end), (end, begin)):
            neighbors = [a for a in mol.GetAtomWithIdx(center).GetNeighbors() if a.GetIdx() != partner]
            require(neighbors and all(a.HasProp("_CIPRank") for a in neighbors), "双键E/Z缺少有效参照取代基，未作有损转换。")
            ranked = sorted(neighbors, key=lambda a: a.GetIntProp("_CIPRank"), reverse=True)
            require(len(ranked) == 1 or ranked[0].GetIntProp("_CIPRank") != ranked[1].GetIntProp("_CIPRank"),
                    "双键端的等价取代基不能指定E/Z，未作有损转换。")
            references.append(ranked[0].GetIdx())
        edge.SetStereoAtoms(*references)
        edge.SetStereo(Chem.BondStereo.STEREOE if descriptor == "E" else Chem.BondStereo.STEREOZ)
    Chem.SetDoubleBondNeighborDirections(mol)
    Chem.AssignStereochemistry(mol, cleanIt=False, force=True)
    # A saved CIP descriptor is chemistry even when a source format omitted a wedge.
    for a in atoms:
        if a.get("cipStereo") not in ("R", "S"):
            continue
        center = mol.GetAtomWithIdx(ids[a["id"]])
        if center.GetChiralTag() == Chem.ChiralType.CHI_UNSPECIFIED:
            center.SetChiralTag(Chem.ChiralType.CHI_TETRAHEDRAL_CW)
        Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
        require(center.HasProp("_CIPCode"), "标注R/S的原子不是可确认的四面体手性中心，未作有损转换。")
        if center.GetProp("_CIPCode") != a["cipStereo"]:
            center.InvertChirality()
            Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
        require(center.GetProp("_CIPCode") == a["cipStereo"], "无法保留原子R/S构型。")
    grouped = {}
    for a in atoms:
        kind = a.get("enhancedStereo")
        if kind not in ("absolute", "and", "or"):
            continue
        require(mol.GetAtomWithIdx(ids[a["id"]]).GetChiralTag() != Chem.ChiralType.CHI_UNSPECIFIED,
                "增强立体组需要明确的成员手性标注；请补全楔线或R/S，未猜测立体构型。")
        number = a.get("enhancedStereoGroup", 1) if kind != "absolute" else 0
        require(type(number) is int and 0 <= number <= 65535, "增强立体组号无效。")
        grouped.setdefault((kind, number), []).append(ids[a["id"]])
    if grouped:
        mutable = Chem.RWMol(mol)
        kinds = {"absolute": Chem.StereoGroupType.STEREO_ABSOLUTE, "and": Chem.StereoGroupType.STEREO_AND, "or": Chem.StereoGroupType.STEREO_OR}
        mutable.SetStereoGroups([Chem.CreateStereoGroup(kinds[kind], mutable, members, readId=number) for (kind, number), members in grouped.items()])
        mol = mutable.GetMol()
    return mol


def graph(mol, source=None, three_d=False):
    from rdkit import Chem
    source = source or {}
    previous_atoms = {a["id"]: a for a in source.get("atoms", [])}
    previous_bonds = {b["id"]: b for b in source.get("bonds", [])}
    atoms, bonds = [], []
    groups = {}
    kinds = {Chem.StereoGroupType.STEREO_ABSOLUTE: "absolute", Chem.StereoGroupType.STEREO_AND: "and", Chem.StereoGroupType.STEREO_OR: "or"}
    for index, group in enumerate(mol.GetStereoGroups()):
        kind = kinds[group.GetGroupType()]
        number = group.GetReadId() or index+1
        for member in group.GetAtoms():
            groups[member.GetIdx()] = (kind, number)
    conf = mol.GetConformer()
    for i, rd_atom in enumerate(mol.GetAtoms()):
        ident = rd_atom.GetProp("ts_id") if rd_atom.HasProp("ts_id") else uid()
        p = conf.GetAtomPosition(i)
        old = previous_atoms.get(ident, {})
        a = {**old, "id": ident, "element": rd_atom.GetSymbol(), "charge": rd_atom.GetFormalCharge(), "x": old.get("x", p.x * 24), "y": old.get("y", -p.y * 24)}
        if rd_atom.GetIsotope():
            a["isotope"] = rd_atom.GetIsotope()
        if rd_atom.GetAtomMapNum():
            a["mapNumber"] = rd_atom.GetAtomMapNum()
        if three_d:
            a["position"] = [p.x, p.y, p.z]
        else:
            a["x"], a["y"] = p.x * 24, -p.y * 24
        if rd_atom.HasProp("_CIPCode"):
            a["cipStereo"] = rd_atom.GetProp("_CIPCode")
        if i in groups:
            a["enhancedStereo"], a["enhancedStereoGroup"] = groups[i]
        atoms.append(a)
    for b in mol.GetBonds():
        ident = b.GetProp("ts_id") if b.HasProp("ts_id") else uid()
        old = previous_bonds.get(ident, {})
        stereo = {Chem.BondDir.BEGINWEDGE: "wedge", Chem.BondDir.BEGINDASH: "hash", Chem.BondDir.UNKNOWN: "wavy"}.get(b.GetBondDir(), "plain")
        order = 3 if b.GetBondTypeAsDouble() == 3 else 4 if b.GetIsAromatic() else int(b.GetBondTypeAsDouble())
        edge = {**old, "id": ident, "begin": atoms[b.GetBeginAtomIdx()]["id"], "end": atoms[b.GetEndAtomIdx()]["id"], "order": order, "stereo": old.get("stereo", stereo)}
        if b.GetStereo() in (Chem.BondStereo.STEREOE, Chem.BondStereo.STEREOZ):
            edge["cipStereo"] = "E" if b.GetStereo() == Chem.BondStereo.STEREOE else "Z"
        bonds.append(edge)
    return atoms, bonds


def optimize(mol, parameters):
    from rdkit.Chem import AllChem
    name = parameters.get("force_field", "MMFF94")
    steps = parameters.get("steps", 250)
    require(name in ("MMFF94", "UFF") and isinstance(steps, int) and 1 <= steps <= 2000, "力场或步数无效。")
    if name == "MMFF94":
        require(AllChem.MMFFHasAllMoleculeParams(mol), "MMFF94缺少此分子的参数，请选择UFF或外部计算。")
        properties = AllChem.MMFFGetMoleculeProperties(mol, mmffVariant="MMFF94")
        ff = AllChem.MMFFGetMoleculeForceField(mol, properties)
    else:
        require(AllChem.UFFHasAllMoleculeParams(mol), "UFF缺少此分子的参数。")
        ff = AllChem.UFFGetMoleculeForceField(mol)
    require(ff is not None, "无法建立力场。")
    before = ff.CalcEnergy()
    status = ff.Minimize(maxIts=steps)
    after = ff.CalcEnergy()
    return {"method": name, "converged": str(status == 0).lower(), "steps_limit": str(steps), "energy_before_kcal_mol": str(before), "energy_after_kcal_mol": str(after)}


def dispatch(request):
    from rdkit import Chem
    from rdkit.Chem import AllChem
    p = request.get("parameters", {})
    action = p.get("action")
    if action == "read_smiles":
        smiles = p.get("smiles", "")
        require(isinstance(smiles, str) and 0 < len(smiles) <= 4000, "SMILES需为1–4000字符。")
        mol = Chem.MolFromSmiles(smiles)
        require(mol is not None and 0 < mol.GetNumAtoms() <= 500, "SMILES无法解析或超过500个原子。")
        # Bracket hydrogen counts (notably aromatic [nH]) are chemistry, not a label.
        # Materialize those H atoms so the drawing graph can roundtrip them exactly.
        mol = Chem.AddHs(mol, explicitOnly=True)
        require(mol.GetNumAtoms() <= 500, "显式补氢后超过500个原子。")
        AllChem.Compute2DCoords(mol)
        Chem.WedgeMolBonds(mol, mol.GetConformer())
        atoms, bonds = graph(mol)
        return {"drawing": {"id": uid(), "title": p.get("title", smiles)[:200], "updatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "atoms": atoms, "bonds": bonds, "annotations": [], "warnings": []}, "report": {"method": "RDKit SMILES + Compute2DCoords"}}
    source = p.get("drawing")
    require(isinstance(source, dict), "缺少原始结构。")
    if action in ("write_smiles", "build3d", "minimize"):
        require(not any(a.get("enhancedStereo") == "unknown" for a in source.get("atoms", [])),
                "此图含未知增强立体标注，请保留CDXML/JSON或先明确立体关系，未猜测绝对构型。")
    mol = drawing_molecule(source, spatial=action == "minimize")
    if action == "write_smiles":
        enhanced = bool(mol.GetStereoGroups())
        params = Chem.SmilesWriteParams()
        params.canonical = True
        params.doIsomericSmiles = True
        result = Chem.MolToCXSmiles(mol, params, Chem.CXSmilesFields.CX_ENHANCEDSTEREO) if enhanced else Chem.MolToSmiles(mol, isomericSmiles=True)
        return {"text": result, "report": {"method": "RDKit canonical CXSMILES (enhanced stereo groups)" if enhanced else "RDKit canonical isomeric SMILES"}}
    result = copy.deepcopy(source)
    if action == "clean2d":
        AllChem.Compute2DCoords(mol)
        lookup = {a["id"]: a for a in graph(mol, source)[0]}
        for a in result["atoms"]:
            a["x"], a["y"] = lookup[a["id"]]["x"], lookup[a["id"]]["y"]
        return {"drawing": result, "report": {"method": "RDKit Compute2DCoords"}}
    require(action in ("build3d", "minimize"), "不支持的化学操作。")
    if action == "build3d":
        mol = Chem.AddHs(mol)
        require(mol.GetNumAtoms() <= 500, "补氢后超过500个原子。")
        settings = AllChem.ETKDGv3()
        settings.randomSeed = 0x5415
        embedded = AllChem.EmbedMolecule(mol, settings)
        if embedded < 0 and any(b.IsInRing() and b.GetBondType() == Chem.BondType.TRIPLE for b in mol.GetBonds()):
            settings.useBasicKnowledge = False
            embedded = AllChem.EmbedMolecule(mol, settings)
        require(embedded == 0, "RDKit无法生成此结构的初始构象。")
    elif any(a.GetNumImplicitHs() for a in mol.GetAtoms()):
        mol = Chem.AddHs(mol, addCoords=True)
        require(mol.GetNumAtoms() <= 500, "补氢后超过500个原子。")
    report = optimize(mol, p)
    spatial_source = source.get("conformer", source) if action == "minimize" else source
    atoms, bonds = graph(mol, spatial_source, three_d=True)
    points = {a["id"]: a["position"] for a in atoms}
    for a in result["atoms"]:
        require(a["id"] in points, "原子映射丢失，未覆盖原结构。")
        a["position"] = points[a["id"]]
    result["conformer"] = {"atoms": atoms, "bonds": bonds, "forceField": report["method"], "log": json.dumps(report, ensure_ascii=False), "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    warnings = [] if report["converged"] == "true" else ["达到最大步数，力场未收敛；保留当前构象，建议继续优化或导出外部计算。"]
    if any(a.get("enhancedStereo") in ("and", "or") for a in source.get("atoms", [])):
        warnings.append("增强立体组与组号已保留；三维构象是组内一个代表，不能据此确定样品的绝对构型或混合比例。")
    return {"drawing": result, "report": report, "warnings": warnings}


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, "请求超过16 MB。")
        request = json.loads(raw.decode("utf-8"))
        require(isinstance(request, dict) and request.get("operation") == "chemistry", "化学请求无效。")
        with contextlib.redirect_stdout(io.StringIO()):
            result = dispatch(request)
        result.setdefault("warnings", [])
    except Exception as exc:
        result = {"error": str(exc), "warnings": []}
    sys.stdout.write(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
