import {
  atom,
  bond,
  newDrawing,
  uid,
  validateDrawing,
  type ChemicalDrawing,
  type DrawAnnotation,
} from "./types";
import { connected, kekuleOrders } from "./editing";
import { ELEMENTS, xmlEscape } from "./fileUtilities";
import { LEGACY_DOCUMENT_BRAND } from "../../shared/legacy-format";

function drawingAttribute(element: Element, suffix: string) {
  return element.getAttribute("Illuminate" + suffix) ?? element.getAttribute(LEGACY_DOCUMENT_BRAND + suffix);
}
import { assertExchangeCompatible, exchangeIDs, originalExchange, rememberExchange } from "./exchangeSource";
import { mergeCDXMLSource, expandCDXMLFragments } from "./cdxmlPreservation";
import { queryBondFromCDXML, queryBondToCDXML } from "./queryBonds";
export function writeCDXML(doc: ChemicalDrawing) {
  validateDrawing(doc);
  assertExchangeCompatible(doc, "cdxml");
  const original = originalExchange(doc, "cdxml");
  if (original !== undefined) return original;
  const { ids, allocate } = exchangeIDs(doc), bondIDs = ids, noteIDs = ids;
  const orders = kekuleOrders(doc);
  const attrs = (values: Record<string, string | number | undefined>) =>
    Object.entries(values)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => " " + k + '="' + xmlEscape(String(v)) + '"')
      .join("");
  const atomXML = (a: ChemicalDrawing["atoms"][number]) =>
    "<n" +
    attrs({
      id: ids.get(a.id),
      p: a.x + " " + a.y,
      Element: a.element === "X" ? 6 : ELEMENTS.indexOf(a.element) + 1,
      NodeType: a.query ? (a.query.elements ? "ElementList" : "Unspecified") : a.element === "X" ? "ElementList" : undefined,
      ElementList: a.query?.elements ? `${a.query.negated ? "NOT " : ""}${a.query.elements.join(" ")}` : a.element === "X" && !a.query ? "9 17 35 53 85 117" : undefined,
      Charge: a.charge || undefined,
      Isotope: a.isotope,
      AtomMap: a.mapNumber,
      NumHydrogens: a.hydrogenCount,
      AS: a.cipStereo,
      EnhancedStereoGroupNum: a.enhancedStereoGroup,
      EnhancedStereoType:
        a.enhancedStereo === "absolute"
          ? "Absolute"
          : a.enhancedStereo === "and" ? "And" : a.enhancedStereo === "or" ? "Or" : a.enhancedStereo ? "Unspecified" : undefined,
      Radical: a.radical
        ? a.radical[0].toUpperCase() + a.radical.slice(1)
        : undefined,
      IlluminateGroup: a.groupID,
    }) +
    (a.query ? '><t><s font="32766" size="12">' + xmlEscape(a.query.label) + "</s></t></n>" : "/>");
  const bondXML = (b: ChemicalDrawing["bonds"][number]) =>
    "<b" +
    attrs({
      id: bondIDs.get(b.id),
      B: ids.get(b.begin),
      E: ids.get(b.end),
      Order: b.queryOrder ? queryBondToCDXML(b.queryOrder) : (b.order === 4 ? (orders.get(b.id) ?? 1) : b.order),
      BS: b.cipStereo,
      IlluminateAromatic: b.order === 4 ? "1" : undefined,
      Display: {
        plain: "Solid",
        wedge: "WedgeBegin",
        hash: "WedgedHashBegin",
        wavy: "Wavy",
      }[b.stereo],
    }) +
    "/>";
  const noteXML = (a: DrawAnnotation) => {
    const group = { IlluminateGroup: a.groupID };
    if (a.kind === "text")
      return (
        "<t" +
        attrs({ id: noteIDs.get(a.id), p: a.x + " " + a.y, ...group }) +
        '><s font="32766" size="12">' +
        xmlEscape(a.text) +
        "</s></t>"
      );
    if (a.kind === "plus")
      return (
        "<graphic" +
        attrs({
          id: noteIDs.get(a.id),
          GraphicType: "Symbol",
          SymbolType: "Plus",
          BoundingBox: [a.x, a.y, a.x, a.y].join(" "),
          ...group,
        }) +
        "/>"
      );
    return (
      "<graphic" +
      attrs({
        id: noteIDs.get(a.id),
        GraphicType: "Line",
        BoundingBox: [a.endX, a.endY, a.x, a.y].join(" "),
        ArrowType: {
          full: "FullHead",
          equilibrium: "Equilibrium",
          retro: "RetroSynthetic",
          none: "NoHead",
        }[a.arrowStyle],
        ...group,
      }) +
      "/>"
    );
  };
  const fragments: Array<{ xml: string; group?: string }> = [],
    seen = new Set<string>();
  for (const atom of doc.atoms) {
    if (seen.has(atom.id)) continue;
    const members = connected(doc, atom.id);
    members.forEach((id) => seen.add(id));
    const atoms = doc.atoms.filter((a) => members.has(a.id));
    const group = atoms.every((a) => a.groupID === atoms[0].groupID)
      ? atoms[0].groupID
      : undefined;
    const bonds = doc.bonds.filter(
      (b) => members.has(b.begin) && members.has(b.end),
    );
    fragments.push({
      group,
      xml:
        '<fragment id="' +
        allocate() +
        '">' +
        atoms.map(atomXML).join("") +
        bonds.map(bondXML).join("") +
        "</fragment>",
    });
  }
  const parts: string[] = [],
    emitted = new Set<string>();
  const groupXML = (group: string) => {
    if (emitted.has(group)) return;
    emitted.add(group);
    parts.push(
      "<group" +
        attrs({ id: allocate(), IlluminateGroup: group }) +
        ">" +
        fragments
          .filter((f) => f.group === group)
          .map((f) => f.xml)
          .join("") +
        doc.annotations
          .filter((a) => a.groupID === group)
          .map(noteXML)
          .join("") +
        "</group>",
    );
  };
  for (const fragment of fragments) {
    if (fragment.group) groupXML(fragment.group);
    else parts.push(fragment.xml);
  }
  for (const note of doc.annotations) {
    if (note.groupID) groupXML(note.groupID);
    else parts.push(noteXML(note));
  }
  const r = doc.reaction;
  if (r) {
    const above = r.agentAtomIDs.map((id) => ids.get(id));
    const conditionID = allocate();
    if (r.conditions) {
      const a = doc.annotations.find((a) => a.id === r.arrowID),
        x = a ? (a.x + a.endX) / 2 : 0,
        y = a ? (a.y + a.endY) / 2 - 20 : -40;
      parts.push(
        '<t id="' + conditionID + '" p="' +
          x +
          " " +
          y +
          '"><s font="32766" size="12">' +
          xmlEscape(r.conditions) +
          "</s></t>",
      );
      above.push(conditionID);
    }
    parts.push(
      '<scheme id="' + allocate() + '"><step' +
        attrs({
          id: allocate(),
          ReactionStepReactants: r.reactantAtomIDs
            .map((id) => ids.get(id))
            .join(" "),
          ReactionStepProducts: r.productAtomIDs
            .map((id) => ids.get(id))
            .join(" "),
          ReactionStepObjectsAboveArrow: above.join(" "),
          ReactionStepArrows: r.arrowID ? noteIDs.get(r.arrowID) : undefined,
          IlluminateConditions: r.conditions,
        }) +
        "/></scheme>",
    );
  }
  const generated = (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">\n<CDXML' +
    attrs({ Name: doc.title, BondLength: 36 }) +
    '><fonttable><font id="32766" charset="utf-8" name="Arial"/></fonttable><page id="' + allocate() + '">' +
    parts.join("") +
    "</page></CDXML>"
  );
  return doc.exchange?.format === "cdxml" ? mergeCDXMLSource(doc.exchange.content, generated) : generated;
}
export function readCDXML(text: string, title: string) {
  if (/<!ENTITY/i.test(text)) throw Error("CDXML含自定义实体，不能作为化学结构解析。");
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.querySelector("parsererror") || !xml.querySelector("CDXML"))
    throw Error("CDXML不是有效XML。");
  const doc = newDrawing(title),
    ids = new Map<string, string>(),
    fragments = new Map<string, string[]>(),
    noteIDs = new Map<string, string>();
  const highestID = Math.max(0, ...Array.from(xml.querySelectorAll("[id]")).map((n) => Number(n.id)).filter(Number.isFinite));
  expandCDXMLFragments(xml, doc.warnings);
  const nums = (s: string | null) => (s ?? "").trim() ? (s ?? "").trim().split(/\s+/).map(Number) : [],
    groups = new Map<Element, string>();
  for (const n of xml.querySelectorAll("n")) {
    if (n.parentElement?.closest("n")) continue;
    const p = nums(n.getAttribute("p"));
    if (p.length !== 2) {
      doc.warnings.push("缺少坐标的节点未导入。");
      continue;
    }
    const type = n.getAttribute("NodeType"),
      element =
        type === "ElementList" &&
        nums(n.getAttribute("ElementList"))
          .sort((a, b) => a - b)
          .join() === "9,17,35,53,85,117"
          ? "X"
          : ELEMENTS[Number(n.getAttribute("Element") ?? 6) - 1];
    const a = atom(p[0], p[1], element);
    a.exchangeID = n.id || undefined;
    if (n.id && ids.has(n.id)) throw Error("CDXML原子ID重复。");
    if (type && type !== "Element" && !(type === "ElementList" && element === "X")) {
      const list = (n.getAttribute("ElementList") ?? "").replace(/^NOT\s+/i, "").trim().split(/\s+/).filter(Boolean).map(Number);
      a.element = "X";
      a.query = { type, label: Array.from(n.querySelectorAll("t")).map((t) => t.textContent ?? "").join("") || (list.length ? `[${list.map((i) => ELEMENTS[i-1]).join(",")}]` : "?"), elements: list.length ? list : undefined, negated: /^NOT\s+/i.test(n.getAttribute("ElementList") ?? "") };
      doc.warnings.push("查询/未定义缩写按标签保留，不作为确定分子参与计算。");
    }
    a.charge = Number(n.getAttribute("Charge") ?? 0);
    a.isotope = Number(n.getAttribute("Isotope")) || undefined;
    a.mapNumber = Number(n.getAttribute("AtomMap")) || undefined;
    a.cipStereo = n.getAttribute("AS") ?? undefined;
    a.hydrogenCount = n.hasAttribute("NumHydrogens") ? Number(n.getAttribute("NumHydrogens")) : undefined;
    a.enhancedStereoGroup = n.hasAttribute("EnhancedStereoGroupNum") ? Number(n.getAttribute("EnhancedStereoGroupNum")) : undefined;
    a.radical = n.getAttribute("Radical")?.toLowerCase();
    a.enhancedStereo = n.getAttribute("EnhancedStereoType")?.toLowerCase();
    if (["unspecified", "none"].includes(a.enhancedStereo ?? "")) a.enhancedStereo = "unknown";
    const group = n.closest("group");
    if (group) {
      if (!groups.has(group))
        groups.set(group, drawingAttribute(group, "Group") ?? uid());
      a.groupID = groups.get(group);
    } else
      a.groupID =
        drawingAttribute(n, "Group") ??
        n.getAttribute("TSGroup") ??
        undefined;
    doc.atoms.push(a);
    ids.set(n.id, a.id);
    let parent = n.parentElement;
    while (parent) {
      if (parent.tagName === "fragment" || parent.tagName === "group")
        fragments.set(parent.id, [...(fragments.get(parent.id) ?? []), a.id]);
      parent = parent.parentElement;
    }
  }
  for (const b of xml.querySelectorAll("b")) {
    let a = ids.get(b.getAttribute("B") ?? ""),
      c = ids.get(b.getAttribute("E") ?? "");
    if (!a || !c) {
      doc.warnings.push("连接未支持节点的键未导入。");
      continue;
    }
    const display = b.getAttribute("Display") ?? "Solid";
    if (display.endsWith("End")) [a, c] = [c, a];
    const stereo = /WedgedHash/.test(display)
      ? "hash"
      : /Wedge/.test(display)
        ? "wedge"
        : /Wavy/.test(display)
          ? "wavy"
          : "plain";
    doc.bonds.push(
      bond(
        a,
        c,
        b.getAttribute("TSAromatic") === "yes" ||
          drawingAttribute(b, "Aromatic") === "1" ||
          b.getAttribute("Order") === "1.5"
          ? 4
          : [1,2,3].includes(Number(b.getAttribute("Order") ?? 1)) ? Number(b.getAttribute("Order") ?? 1) : 1,
        stereo,
      ),
    );
    const added = doc.bonds.at(-1)!;
    added.exchangeID = b.id || undefined;
    added.cipStereo = b.getAttribute("BS") ?? undefined;
    if (b.hasAttribute("Order") && !["1","2","3","1.5"].includes(b.getAttribute("Order")!)) added.queryOrder = queryBondFromCDXML(b.getAttribute("Order")!);
  }
  for (const n of xml.querySelectorAll("t, graphic, arrow")) {
    if (n.closest("n")) continue;
    if (n.hasAttribute("SupersededBy")) continue;
    const p = nums(n.getAttribute("p")),
      bb = nums(n.getAttribute("BoundingBox"));
    let note: DrawAnnotation | undefined;
    if (n.tagName === "t" && p.length === 2)
      note = {
        id: uid(),
        kind: "text",
        text: n.textContent ?? "",
        x: p[0],
        y: p[1],
        endX: 0,
        endY: 0,
        arrowStyle: "full",
      };
    else if (n.getAttribute("SymbolType") === "Plus" && bb.length === 4)
      note = {
        id: uid(),
        kind: "plus",
        text: "",
        x: bb[0],
        y: bb[1],
        endX: 0,
        endY: 0,
        arrowStyle: "full",
      };
    else if (bb.length === 4 && n.hasAttribute("ArrowType")) {
      const style = n.getAttribute("ArrowType");
      note = {
        id: uid(),
        kind: "arrow",
        text: "",
        x: bb[2],
        y: bb[3],
        endX: bb[0],
        endY: bb[1],
        arrowStyle:
          style === "Equilibrium"
            ? "equilibrium"
            : style === "RetroSynthetic"
              ? "retro"
              : style === "NoHead"
                ? "none"
                : "full",
      };
    } else if (n.tagName === "arrow") {
      const tail = nums(n.getAttribute("Tail3D")),
        head = nums(n.getAttribute("Head3D"));
      if (tail.length >= 2 && head.length >= 2)
        note = {
          id: uid(),
          kind: "arrow",
          text: "",
          x: tail[0],
          y: tail[1],
          endX: head[0],
          endY: head[1],
          arrowStyle: /equilibrium/i.test(n.getAttribute("ArrowheadType") ?? "") ? "equilibrium" : /retro/i.test(n.getAttribute("ArrowheadType") ?? "") ? "retro" : /^none$/i.test(n.getAttribute("ArrowheadHead") ?? "") ? "none" : "full",
        };
    }
    if (note) {
      note.exchangeID = n.id || undefined;
      const group = n.closest("group");
      if (group) {
        if (!groups.has(group))
          groups.set(group, drawingAttribute(group, "Group") ?? uid());
        note.groupID = groups.get(group);
      } else
        note.groupID =
          drawingAttribute(n, "Group") ??
          n.getAttribute("TSGroup") ??
          undefined;
      doc.annotations.push(note);
      noteIDs.set(n.id, note.id);
    }
  }
  for (const n of xml.querySelectorAll("graphic")) {
    const replacement = n.getAttribute("SupersededBy");
    if (replacement && noteIDs.has(replacement)) noteIDs.set(n.id,noteIDs.get(replacement)!);
  }
  const step = xml.querySelector("step");
  if (step) {
    const resolve = (name: string) => [
      ...new Set(
        (step.getAttribute(name) ?? "")
          .split(/\s+/)
          .flatMap(
            (id) => fragments.get(id) ?? (ids.has(id) ? [ids.get(id)!] : []),
          ),
      ),
    ];
    const reactants = resolve("ReactionStepReactants"),
      products = resolve("ReactionStepProducts"),
      occupied = new Set([...reactants, ...products]);
    doc.reaction = {
      id: uid(),
      reactantAtomIDs: reactants,
      productAtomIDs: products,
      agentAtomIDs: [...new Set([...resolve("ReactionStepObjectsAboveArrow"), ...resolve("ReactionStepObjectsBelowArrow")])].filter(
        (id) => !occupied.has(id),
      ),
      conditions:
        drawingAttribute(step, "Conditions") ??
        step.getAttribute("TSConditions") ??
        "",
      arrowID: (step.getAttribute("ReactionStepArrows") ?? "")
        .split(/\s+/)
        .map((id) => noteIDs.get(id))
        .find(Boolean),
    };
    {
      const referenced = new Set<string>();
      for (const id of `${step.getAttribute("ReactionStepObjectsAboveArrow") ?? ""} ${step.getAttribute("ReactionStepObjectsBelowArrow") ?? ""}`
        .trim()
        .split(/\s+/)) {
        const root = Array.from(xml.querySelectorAll("[id]")).find(
          (n) => n.id === id,
        );
        if (root) {
          referenced.add(id);
          root.querySelectorAll("[id]").forEach((n) => referenced.add(n.id));
        }
      }
      const conditionNotes = Array.from(xml.querySelectorAll("t")).filter(
        (n) => referenced.has(n.id) && !n.closest("n"),
      );
      if (
        drawingAttribute(step, "Conditions") === null &&
        !step.hasAttribute("TSConditions")
      )
        doc.reaction.conditions = conditionNotes
          .map((n) => n.textContent ?? "")
          .filter(Boolean)
          .join("\n");
      const consumed = new Set(conditionNotes.map((n) => noteIDs.get(n.id)));
      doc.annotations = doc.annotations.filter((n) => !consumed.has(n.id));
    }
  }
  const result = rememberExchange(validateDrawing(doc), "cdxml", text, highestID);
  const opaque = Array.from(xml.querySelectorAll("embeddedobject,curve,table,bracketedgroup,altgroup,spectrum")).map((n) => n.tagName);
  if (opaque.length) { result.exchange!.opaque = [...new Set(opaque)]; result.warnings.push("部分原生图形未显示；同格式保存保留这些对象。"); }
  return result;
}
