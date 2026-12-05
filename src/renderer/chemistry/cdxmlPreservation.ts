/** Expand only the connectivity actually stored inside a nickname, including ordered external attachment points. */
export function expandCDXMLFragments(xml: Document, warnings: string[]) {
  const numbers = (text: string | null) => (text ?? "").trim().split(/\s+/).filter(Boolean).map(Number);
  for (const wrapper of Array.from(xml.querySelectorAll("n")).reverse()) {
    const fragment = Array.from(wrapper.children).find((n) => n.tagName === "fragment");
    if (!fragment || !["Nickname", "Fragment"].includes(wrapper.getAttribute("NodeType") ?? "")) continue;
    const internal = Array.from(fragment.querySelectorAll("n"));
    const points = internal.filter((n) => n.getAttribute("NodeType") === "ExternalConnectionPoint");
    const pointIDs = (fragment.getAttribute("ConnectionOrder") ?? "").trim().split(/\s+/).filter(Boolean);
    const ordered = pointIDs.length ? pointIDs.map((id) => points.find((n) => n.id === id)).filter((n): n is Element => !!n) : points;
    const edges = Array.from(fragment.querySelectorAll("b"));
    const targets = ordered.map((point) => {
      const edge = edges.find((b) => [b.getAttribute("B"), b.getAttribute("E")].includes(point.id));
      if (!edge) return undefined;
      return internal.find((n) => n.id === (edge.getAttribute("B") === point.id ? edge.getAttribute("E") : edge.getAttribute("B")));
    });
    const outgoing = Array.from(xml.querySelectorAll("b")).filter((b) => !fragment.contains(b) && [b.getAttribute("B"), b.getAttribute("E")].includes(wrapper.id));
    const order = (wrapper.getAttribute("BondOrdering") ?? "").trim().split(/\s+/).filter(Boolean);
    if (!targets.length || targets.some((n) => !n) || (targets.length > 1 && outgoing.some((b) => !order.includes(b.id)))) {
      warnings.push("缩写没有明确连接顺序，按查询标签保留。"); continue;
    }
    for (const edge of outgoing) {
      const target = targets[targets.length === 1 ? 0 : order.indexOf(edge.id)]!;
      for (const key of ["B", "E"]) if (edge.getAttribute(key) === wrapper.id) edge.setAttribute(key, target.id);
      target.removeAttribute("NumHydrogens");
    }
    const anchor = numbers(targets[0]!.getAttribute("p")), position = numbers(wrapper.getAttribute("p"));
    if (anchor.length === 2 && position.length === 2)
      for (const node of internal) {
        const p = numbers(node.getAttribute("p"));
        if (p.length === 2) node.setAttribute("p", `${p[0] + position[0] - anchor[0]} ${p[1] + position[1] - anchor[1]}`);
      }
    for (const point of points) {
      edges.filter((b) => [b.getAttribute("B"), b.getAttribute("E")].includes(point.id)).forEach((b) => b.remove()); point.remove();
    }
    // Scheme references to the nickname now refer to the actual atoms, without inventing a graph from its label.
    for (const step of xml.querySelectorAll("step"))
      for (const attr of ["ReactionStepReactants", "ReactionStepProducts", "ReactionStepObjectsAboveArrow", "ReactionStepObjectsBelowArrow"])
        if (step.hasAttribute(attr)) step.setAttribute(attr, step.getAttribute(attr)!.split(/\s+/).flatMap((id) => id === wrapper.id ? internal.filter((n) => !points.includes(n)).map((n) => n.id) : [id]).join(" "));
    wrapper.replaceWith(...Array.from(fragment.children));
  }
}

const atomFields = new Set(["id","p","xyz","Element","NodeType","ElementList","Charge","Isotope","AtomMap","NumHydrogens","AS","EnhancedStereoType","EnhancedStereoGroupNum","Radical","IlluminateGroup",LEGACY_DOCUMENT_BRAND + "Group","TSGroup","BondOrdering"]);
const bondFields = new Set(["id","B","E","Order","Display","BS","IlluminateAromatic",LEGACY_DOCUMENT_BRAND + "Aromatic","TSAromatic"]);
/** Rebuild the editable graph while preserving unrelated native objects and unfamiliar per-atom/bond attributes. */
export function mergeCDXMLSource(source: string, generated: string): string {
  const parser = new DOMParser(), old = parser.parseFromString(source,"application/xml"), fresh = parser.parseFromString(generated,"application/xml");
  const originals = new Map(Array.from(old.querySelectorAll("[id]")).map((n) => [n.id,n]));
  for (const node of fresh.querySelectorAll("n,b")) {
    const original = originals.get(node.id); if (!original || original.tagName !== node.tagName) continue;
    const known = node.tagName === "n" ? atomFields : bondFields;
    for (const attr of Array.from(original.attributes)) if (!known.has(attr.name) && !node.hasAttribute(attr.name)) node.setAttribute(attr.name,attr.value);
    for (const child of Array.from(original.children)) if (!["n","b","fragment","t"].includes(child.tagName)) node.appendChild(fresh.importNode(child,true));
  }
  const page = old.querySelector("page"), next = fresh.querySelector("page");
  if (!page || !next) return generated;
  const pages = Array.from(old.querySelectorAll("page"));
  const owners = new Map(Array.from(old.querySelectorAll("[id]")).map((n) => [n.id,n.closest("page")]));
  const opaque: Array<{node:Element;page:Element}> = [];
  const collect = (node: Element, owner: Element) => {
    if (["page","group","fragment"].includes(node.tagName)) Array.from(node.children).forEach((n) => collect(n,owner));
    else if (!["n","b","t","arrow","scheme","step"].includes(node.tagName)) {
      if (node.tagName !== "graphic" || !["Line","Symbol"].includes(node.getAttribute("GraphicType") ?? "")) opaque.push({node,page:owner});
    }
  };
  for (const originalPage of pages) { collect(originalPage,originalPage); while (originalPage.firstChild) originalPage.firstChild.remove(); }
  for (const node of Array.from(next.children)) {
    const owner = [node,...Array.from(node.querySelectorAll("[id]"))].map((n) => owners.get(n.id)).find(Boolean) ?? page;
    owner.appendChild(old.importNode(node,true));
  }
  for (const entry of opaque) entry.page.appendChild(old.importNode(entry.node,true));
  for (const font of fresh.querySelectorAll("fonttable font")) {
    let table = old.querySelector("fonttable");
    if (!table) { table = old.createElement("fonttable"); old.documentElement.insertBefore(table, page); }
    if (!Array.from(table.children).some((f) => f.id === font.id)) table.appendChild(old.importNode(font,true));
  }
  old.documentElement.setAttribute("Name",fresh.documentElement.getAttribute("Name") ?? "");
  return new XMLSerializer().serializeToString(old);
}
import { LEGACY_DOCUMENT_BRAND } from "../../shared/legacy-format";

