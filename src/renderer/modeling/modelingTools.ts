import {
  booleanValue,
  enumValue,
  knownKeys,
  toolObject,
  type WorkspaceTools,
} from "../ai/toolContracts";
import {
  flags,
  forceFieldParameters,
  ids,
  integer,
  number,
  receipt,
  text,
  triple,
} from "../chemistry/assistantArguments";
import { uid } from "../chemistry/types";
import {
  add,
  adjustMeasurement,
  cartesian,
  checkOverlaps,
  constrainedPosition,
  measurement,
  modelAtom,
  rotatePoint,
  volume,
  type AtomicStructure,
  type Cell,
} from "./types";

export interface ModelingToolsAdapter {
  projectID: string;
  current(): AtomicStructure | undefined;
  documents(): AtomicStructure[];
  selected(): string[];
  assert(signal: AbortSignal): void;
  busy(): boolean;
  apply(edit: (drawing: AtomicStructure) => AtomicStructure): void;
  run(
    operation: string,
    parameters: Record<string, unknown>,
    newDocument: boolean,
    signal: AbortSignal,
  ): Promise<string>;
  select(ids: string[]): void;
  travel(kind: "undo" | "redo"): void;
  canTravel(kind: "undo" | "redo"): boolean;
  save(): void;
  flush(): Promise<void>;
}

export const modelingToolSpecification = `你操作当前项目绑定的真实三维结构。ID只能来自上下文和工具回执；不能根据元素猜ID。坐标/晶胞行向量/距离为Å，角度为度，力场能量kcal/mol，分数坐标无单位。固定白名单工具如下，禁止额外参数：
list_models {}：本项目已保存结构；model_context {offset?:0,limit?:80}：当前原子/键分页，返回真实ID与约束；get_capabilities {}：真实本地计算能力由上下文提供。
build_model {kind:molecule/bulk/crystal,parameters:{...}}：建立新结构并跟随。
  molecule参数{smiles,title?,optimize?:true,force_field?:MMFF94/UFF,steps?:250}，真实RDKit ETKDGv3；bulk参数{element,crystal:fcc/bcc/hcp,a,c?,cubic?:true}；crystal参数{lengths:[a,b,c],angles:[α,β,γ],spacegroup:1..230,species:[元素],fractional:[[x,y,z]],title?}，真实ASE空间群展开。
compute_model {operation,parameters?:{...}}：仅可使用以下操作（修改当前结构，symmetry/sites只分析）：
 add_hydrogens {}, optimize {force_field?:MMFF94/UFF,steps?:250}（非周期分子）；infer_bonds {}（按ASE共价半径×1.15重建显示键）；supercell/transform_cell {matrix:3×3整数矩阵}；slab {miller:[h,k,l],layers:1..100,repeat:[nx,ny],vacuum:总真空Å}；symmetry {symprec?:0.001}；sites {height?:2}；adsorb {fragment_id:本项目已保存非周期分子ID,kind:top/bridge/hollow,site_index:从0开始,anchor:分子原子从0开始,height?:2,rotation?:[x,y,z]度,offset?:[x,y,z]Å}。
rename {title}；add_atom {element,position:[x,y,z],charge?,tag?}；set_atom {atom_id,element?,position?,fractional?,fixed?:[bool,bool,bool],constraint_basis?:cartesian/fractional,charge?,tag?}；delete_atoms {atom_ids}。
set_cell {cell:[[ax,ay,az],[bx,by,bz],[cx,cy,cz]],pbc:[bool,bool,bool]}：保持笛卡尔原子坐标不变；set_bond {begin,end,order:1/2/3/4,image?:[整数,整数,整数]}；delete_bond {bond_id}。
select_atoms {atom_ids}；transform_atoms {atom_ids,translation?:[x,y,z],center?:[x,y,z],axis?:[x,y,z],degrees?:0}：遵守固定坐标并检查重叠。
measure {atom_ids:按顺序2/3/4个}：最小像距离/角/二面角；adjust_measurement {atom_ids:2/3/4个,value}：移动非环非周期一侧片段，遵守约束。
undo {}；redo {}；save {}。每次修改等待真实保存回执。没有量化、表面弛豫、吸附能计算、任意Python/文件路径/系统命令执行能力。`;

export function modelingContext(
  projectID: string,
  d: AtomicStructure | undefined,
  selected: string[],
  capabilities: unknown,
) {
  return receipt({
    projectID,
    kind: "modeling",
    units: {
      coordinates: "Å",
      cell: "Å，行向量",
      angles: "degree",
      force_field_energy: "kcal/mol",
    },
    capabilities,
    current: d
      ? {
          id: d.id,
          title: d.title,
          updatedAt: d.updatedAt,
          atomCount: d.atoms.length,
          bondCount: d.bonds.length,
          cell: d.cell,
          pbc: d.pbc,
          metadata: d.metadata,
          atoms: d.atoms.slice(0, 80),
          bonds: d.bonds.slice(0, 100),
          warnings: d.warnings,
        }
      : null,
    selected,
    more: "使用model_context分页，list_models查询本项目真实吸附分子。结构是初始几何，不能据此宣称稳定性或吸附能。",
  });
}

function parameters(
  operation: string,
  value: unknown,
  documents: AtomicStructure[],
  current?: AtomicStructure,
) {
  const p = toolObject(value ?? {}, "parameters");
  switch (operation) {
    case "molecule":
      knownKeys(p, ["smiles", "title", "optimize", "force_field", "steps"]);
      return {
        smiles: text(p.smiles, "smiles", 4000),
        optimize: booleanValue(p.optimize ?? true, "optimize"),
        ...forceFieldParameters(p),
        ...(p.title === undefined ? {} : { title: text(p.title, "title") }),
      };
    case "bulk": {
      knownKeys(p, ["element", "crystal", "a", "c", "cubic"]);
      return {
        element: text(p.element, "element", 3),
        crystal: enumValue(p.crystal, ["fcc", "bcc", "hcp"], "crystal"),
        a: number(p.a, "a", 0.5, 1000),
        ...(p.c === undefined ? {} : { c: number(p.c, "c", 0.5, 1000) }),
        cubic: booleanValue(p.cubic ?? true, "cubic"),
      };
    }
    case "crystal": {
      knownKeys(p, [
        "lengths",
        "angles",
        "spacegroup",
        "species",
        "fractional",
        "title",
      ]);
      const lengths = triple(p.lengths, "lengths"),
        angles = triple(p.angles, "angles");
      if (lengths.some((v) => v <= 0) || angles.some((v) => v <= 0 || v >= 180))
        throw Error("晶格常数应为正，晶胞角应在0到180度之间。");
      if (
        !Array.isArray(p.species) ||
        !Array.isArray(p.fractional) ||
        !p.species.length ||
        p.species.length > 200 ||
        p.species.length !== p.fractional.length
      )
        throw Error("species/fractional须包含相同数量的1至200个不等价位点。");
      return {
        lengths,
        angles,
        spacegroup: integer(p.spacegroup, "spacegroup", 1, 230),
        species: p.species.map((v) => text(v, "species", 3)),
        fractional: p.fractional.map((v) => triple(v, "fractional")),
        ...(p.title === undefined ? {} : { title: text(p.title, "title") }),
      };
    }
    case "add_hydrogens":
    case "infer_bonds":
      knownKeys(p, []);
      return {};
    case "optimize":
      knownKeys(p, ["force_field", "steps"]);
      return forceFieldParameters(p);
    case "supercell":
    case "transform_cell": {
      knownKeys(p, ["matrix"]);
      if (!Array.isArray(p.matrix) || p.matrix.length !== 3)
        throw Error("matrix须为3×3整数矩阵。");
      return {
        matrix: p.matrix.map((v) =>
          triple(v, "matrix").map((n) => integer(n, "matrix", -50, 50)),
        ),
      };
    }
    case "slab": {
      knownKeys(p, ["miller", "layers", "repeat", "vacuum"]);
      if (!Array.isArray(p.repeat) || p.repeat.length !== 2)
        throw Error("repeat须含两个面内重复数。");
      return {
        miller: triple(p.miller, "miller").map((v) =>
          integer(v, "miller", -8, 8),
        ),
        layers: integer(p.layers, "layers", 1, 100),
        repeat: p.repeat.map((v) => integer(v, "repeat", 1, 30)),
        vacuum: number(p.vacuum, "vacuum", 1, 200),
      };
    }
    case "symmetry":
      knownKeys(p, ["symprec"]);
      return { symprec: number(p.symprec ?? 0.001, "symprec", 0.0000001, 0.5) };
    case "sites":
      knownKeys(p, ["height"]);
      return { height: number(p.height ?? 2, "height", 0.5, 30) };
    case "adsorb": {
      knownKeys(p, [
        "fragment_id",
        "kind",
        "site_index",
        "anchor",
        "height",
        "rotation",
        "offset",
      ]);
      const id = text(p.fragment_id, "fragment_id", 80),
        fragment = documents.find((d) => d.id === id);
      if (
        !fragment ||
        fragment.id === current?.id ||
        fragment.pbc.some(Boolean) ||
        !fragment.atoms.length
      )
        throw Error("fragment_id必须为本项目另一个真实非周期分子结构。");
      return {
        fragment: { ...fragment, originals: undefined },
        kind: enumValue(p.kind, ["top", "bridge", "hollow"], "kind"),
        site_index: integer(p.site_index ?? 0, "site_index", 0, 4999),
        anchor: integer(p.anchor ?? 0, "anchor", 0, fragment.atoms.length - 1),
        height: number(p.height ?? 2, "height", 0.5, 30),
        rotation: triple(p.rotation ?? [0, 0, 0], "rotation"),
        offset: triple(p.offset ?? [0, 0, 0], "offset"),
      };
    }
    default:
      throw Error("此计算操作不在白名单中。");
  }
}

export function createModelingTools(
  a: ModelingToolsAdapter,
  capabilities: unknown,
): WorkspaceTools {
  return {
    specification: modelingToolSpecification,
    async execute(call, signal) {
      a.assert(signal);
      const p = call.arguments;
      const current = () => {
        const d = a.current();
        if (!d) throw Error("请先建立或选择三维结构。");
        return d;
      };
      const atomIDs = (value: unknown) => {
        const list = ids(value),
          d = current();
        if (list.some((id) => !d.atoms.some((v) => v.id === id)))
          throw Error("atom_ids包含不存在的原子。");
        return list;
      };
      if (call.tool === "list_models") {
        knownKeys(p, []);
        return receipt(
          a
            .documents()
            .map((d) => ({
              id: d.id,
              title: d.title,
              atoms: d.atoms.length,
              pbc: d.pbc,
              current: d.id === a.current()?.id,
            })),
        );
      }
      if (call.tool === "get_capabilities") {
        knownKeys(p, []);
        return receipt(
          capabilities ?? {
            available: false,
            message: "尚未查询到本地能力，不得假定运行时可用。",
          },
        );
      }
      if (call.tool === "model_context") {
        knownKeys(p, ["offset", "limit"]);
        const offset = integer(p.offset ?? 0, "offset", 0, 60000),
          limit = integer(p.limit ?? 80, "limit", 1, 500),
          d = current();
        return receipt({
          ...d,
          originals: d.originals?.map((f) => f.name),
          atoms: d.atoms.slice(offset, offset + limit),
          bonds: d.bonds.slice(offset, offset + limit),
          offset,
          limit,
          totalAtoms: d.atoms.length,
          totalBonds: d.bonds.length,
          selected: a.selected(),
        });
      }
      if (call.tool === "measure") {
        knownKeys(p, ["atom_ids"]);
        const values = atomIDs(p.atom_ids);
        if (values.length < 2 || values.length > 4)
          throw Error("测量需要按顺序给出2到4个原子。");
        return receipt({
          atom_ids: values,
          value: measurement(current(), values),
          unit: values.length === 2 ? "Å" : "degree",
          minimum_image: current().pbc.some(Boolean),
        });
      }
      if (a.busy()) throw Error("结构正在计算，请等待或停止后再试。");
      let detail: unknown;
      switch (call.tool) {
        case "build_model": {
          knownKeys(p, ["kind", "parameters"]);
          const operation = enumValue(
            p.kind,
            ["molecule", "bulk", "crystal"],
            "kind",
          );
          return a.run(
            operation,
            parameters(operation, p.parameters, a.documents()),
            true,
            signal,
          );
        }
        case "compute_model": {
          knownKeys(p, ["operation", "parameters"]);
          const operation = enumValue(
            p.operation,
            [
              "add_hydrogens",
              "optimize",
              "infer_bonds",
              "supercell",
              "transform_cell",
              "slab",
              "symmetry",
              "sites",
              "adsorb",
            ],
            "operation",
          );
          const d = current();
          return a.run(
            operation,
            parameters(operation, p.parameters, a.documents(), d),
            false,
            signal,
          );
        }
        case "rename":
          knownKeys(p, ["title"]);
          a.apply((d) => ({ ...d, title: text(p.title, "title") }));
          break;
        case "add_atom": {
          knownKeys(p, ["element", "position", "charge", "tag"]);
          const v = modelAtom(
            text(p.element, "element", 3),
            triple(p.position, "position"),
          );
          v.charge = number(p.charge ?? 0, "charge", -100, 100);
          v.tag = integer(p.tag ?? 0, "tag", -2147483648, 2147483647);
          a.apply((d) => {
            d.atoms.push(v);
            checkOverlaps(d, new Set([v.id]));
            return d;
          });
          detail = { atom: v };
          break;
        }
        case "set_atom": {
          knownKeys(p, [
            "atom_id",
            "element",
            "position",
            "fractional",
            "fixed",
            "constraint_basis",
            "charge",
            "tag",
          ]);
          const id = text(p.atom_id, "atom_id", 80);
          atomIDs([id]);
          if (p.position !== undefined && p.fractional !== undefined)
            throw Error("position与fractional只可指定一项。");
          a.apply((d) => {
            const v = d.atoms.find((v) => v.id === id)!;
            if (p.element !== undefined)
              v.element = text(p.element, "element", 3);
            if (p.fixed !== undefined) v.fixed = flags(p.fixed, "fixed");
            if (p.constraint_basis !== undefined)
              v.constraintBasis = enumValue(
                p.constraint_basis,
                ["cartesian", "fractional"],
                "constraint_basis",
              );
            if (p.charge !== undefined)
              v.charge = number(p.charge, "charge", -100, 100);
            if (p.tag !== undefined)
              v.tag = integer(p.tag, "tag", -2147483648, 2147483647);
            if (p.position !== undefined || p.fractional !== undefined) {
              if (
                p.fractional !== undefined &&
                Math.abs(volume(d.cell)) <= 1e-8
              )
                throw Error("分数坐标需要非退化三维晶胞。");
              const target =
                p.position !== undefined
                  ? triple(p.position, "position")
                  : cartesian(triple(p.fractional, "fractional"), d.cell);
              v.position = constrainedPosition(target, v, d);
              checkOverlaps(d, new Set([id]));
            }
            return d;
          });
          break;
        }
        case "delete_atoms": {
          knownKeys(p, ["atom_ids"]);
          const selected = atomIDs(p.atom_ids);
          if (!selected.length) throw Error("请给出要删除的真实原子ID。");
          a.apply((d) => ({
            ...d,
            atoms: d.atoms.filter((v) => !selected.includes(v.id)),
            bonds: d.bonds.filter(
              (v) => !selected.includes(v.begin) && !selected.includes(v.end),
            ),
          }));
          a.select([]);
          detail = { deleted: selected };
          break;
        }
        case "set_cell": {
          knownKeys(p, ["cell", "pbc"]);
          if (!Array.isArray(p.cell) || p.cell.length !== 3)
            throw Error("cell须为3×3行向量矩阵。");
          const cell = p.cell.map((v) => triple(v, "cell")) as Cell,
            pbc = flags(p.pbc, "pbc");
          a.apply((d) => ({ ...d, cell, pbc }));
          detail = { cartesianPositionsUnchanged: true };
          break;
        }
        case "set_bond": {
          knownKeys(p, ["begin", "end", "order", "image"]);
          const begin = text(p.begin, "begin", 80),
            end = text(p.end, "end", 80);
          atomIDs([...new Set([begin, end])]);
          const order = integer(p.order, "order", 1, 4),
            image = triple(p.image ?? [0, 0, 0], "image").map((v) =>
              integer(v, "image", -128, 128),
            ) as [number, number, number];
          a.apply((d) => {
            const existing = d.bonds.find(
              (v) =>
                (v.begin === begin &&
                  v.end === end &&
                  v.image.every((n, i) => n === image[i])) ||
                (v.begin === end &&
                  v.end === begin &&
                  v.image.every((n, i) => n === -image[i])),
            );
            if (existing) existing.order = order;
            else d.bonds.push({ id: uid(), begin, end, order, image });
            return d;
          });
          break;
        }
        case "delete_bond": {
          knownKeys(p, ["bond_id"]);
          const id = text(p.bond_id, "bond_id", 80);
          if (!current().bonds.some((v) => v.id === id))
            throw Error("化学键ID不存在。");
          a.apply((d) => ({ ...d, bonds: d.bonds.filter((v) => v.id !== id) }));
          break;
        }
        case "select_atoms": {
          knownKeys(p, ["atom_ids"]);
          const selected = atomIDs(p.atom_ids);
          a.select(selected);
          return receipt({ selected });
        }
        case "transform_atoms": {
          knownKeys(p, [
            "atom_ids",
            "translation",
            "center",
            "axis",
            "degrees",
          ]);
          const selected = atomIDs(p.atom_ids);
          if (!selected.length) throw Error("请选择要移动的原子。");
          const delta = triple(p.translation ?? [0, 0, 0], "translation"),
            center = triple(p.center ?? [0, 0, 0], "center"),
            axis = triple(p.axis ?? [0, 0, 1], "axis"),
            degrees = number(p.degrees ?? 0, "degrees", -3600, 3600);
          a.apply((d) => {
            d.atoms.forEach((v) => {
              if (selected.includes(v.id))
                v.position = constrainedPosition(
                  add(rotatePoint(v.position, center, axis, degrees), delta),
                  v,
                  d,
                );
            });
            checkOverlaps(d, new Set(selected));
            return d;
          });
          break;
        }
        case "adjust_measurement": {
          knownKeys(p, ["atom_ids", "value"]);
          const values = atomIDs(p.atom_ids);
          if (values.length < 2 || values.length > 4)
            throw Error("几何调整需要2到4个连续原子。");
          const value = number(p.value, "value");
          a.apply((d) => adjustMeasurement(d, values, value));
          break;
        }
        case "undo":
        case "redo":
          knownKeys(p, []);
          if (!a.canTravel(call.tool)) throw Error("当前没有可用历史。");
          a.travel(call.tool);
          break;
        case "save":
          knownKeys(p, []);
          current();
          a.save();
          break;
        default:
          throw Error(`不支持的三维工具：${call.tool}。`);
      }
      a.assert(signal);
      await a.flush();
      a.assert(signal);
      const d = current();
      return receipt({
        saved: true,
        projectID: a.projectID,
        id: d.id,
        title: d.title,
        updatedAt: d.updatedAt,
        atoms: d.atoms.length,
        bonds: d.bonds.length,
        detail,
      });
    },
  };
}
