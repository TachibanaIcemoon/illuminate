import type { Concept } from "../../shared/models";

export const MAX_GRAPH_NODES = 200;
export const DEFAULT_CORE_LIMIT = 60;

export interface GraphEdge {
  source: string;
  target: string;
}

export type GraphPosition = readonly [x: number, y: number, z: number];
export type GraphPosition2D = readonly [x: number, y: number];

export interface ConceptFilterOptions {
  query?: string;
  aliases?: ReadonlyMap<string,readonly string[]>;
  coreOnly?: boolean;
  coreLimit?: number;
  maxNodes?: number;
  /** Used by the 2D reading view, which can faithfully show the full union. */
  allowBeyondGraphLimit?: boolean;
}

const compareNames = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const clampInteger = (value: number, minimum: number, maximum: number): number =>
  Math.min(maximum, Math.max(minimum, Math.round(value)));

/**
 * Returns a clean, stable concept list without mutating persisted library data.
 * Duplicate records are merged because several papers can contribute relations
 * to the same concept.
 */
export function normalizeConcepts(concepts: readonly Concept[]): Concept[] {
  const merged = new Map<string, Concept>();

  for (const concept of concepts) {
    const name = concept.name.trim();
    if (!name) continue;

    const definition = concept.definition.trim();
    const related = (concept.related_concepts ?? [])
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item !== name);
    const existing = merged.get(name);

    if (!existing) {
      merged.set(name, {
        name,
        definition,
        related_concepts: [...new Set(related)].sort(compareNames),
      });
      continue;
    }

    const relations = new Set([...(existing.related_concepts ?? []), ...related]);
    merged.set(name, {
      name,
      definition: existing.definition || definition,
      related_concepts: [...relations].sort(compareNames),
    });
  }

  return [...merged.values()];
}

/** Generates unique undirected edges whose two endpoints are visible. */
export function generateGraphEdges(concepts: readonly Concept[]): GraphEdge[] {
  const names = new Set(concepts.map((concept) => concept.name));
  const edges = new Map<string, GraphEdge>();

  for (const concept of concepts) {
    for (const relatedName of concept.related_concepts ?? []) {
      if (!names.has(relatedName) || relatedName === concept.name) continue;
      const source = compareNames(concept.name, relatedName) <= 0 ? concept.name : relatedName;
      const target = source === concept.name ? relatedName : concept.name;
      edges.set(`${source}\u0000${target}`, { source, target });
    }
  }

  return [...edges.values()].sort((left, right) =>
    compareNames(left.source, right.source) || compareNames(left.target, right.target),
  );
}

export function calculateDegrees(
  concepts: readonly Concept[],
  edges: readonly GraphEdge[] = generateGraphEdges(concepts),
): Map<string, number> {
  const degrees = new Map<string, number>(concepts.map((concept) => [concept.name, 0]));
  for (const edge of edges) {
    if (!degrees.has(edge.source) || !degrees.has(edge.target)) continue;
    degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1);
  }
  return degrees;
}

export function buildAdjacency(
  concepts: readonly Concept[],
  edges: readonly GraphEdge[] = generateGraphEdges(concepts),
): Map<string, ReadonlySet<string>> {
  const mutable = new Map<string, Set<string>>(
    concepts.map((concept) => [concept.name, new Set<string>()]),
  );
  for (const edge of edges) {
    mutable.get(edge.source)?.add(edge.target);
    mutable.get(edge.target)?.add(edge.source);
  }
  return new Map(mutable);
}

/**
 * Matches the macOS behaviour: search returns matches plus both incoming and
 * outgoing neighbours, while the core view ranks by undirected degree.
 */
export function filterConcepts(
  concepts: readonly Concept[],
  options: ConceptFilterOptions = {},
): Concept[] {
  const all = normalizeConcepts(concepts);
  const maximum = options.allowBeyondGraphLimit ? Number.MAX_SAFE_INTEGER : MAX_GRAPH_NODES;
  const maxNodes = clampInteger(options.maxNodes ?? MAX_GRAPH_NODES, 1, maximum);
  const query = (options.query ?? "").trim().toLowerCase();

  if (query) {
    const matches = all.filter(
      (concept) =>
        concept.name.toLowerCase().includes(query) ||
        concept.definition.toLowerCase().includes(query) ||
        options.aliases?.get(concept.name)?.some(alias=>alias.toLowerCase().includes(query)),
    );
    const matchNames = new Set(matches.map((concept) => concept.name));
    const allEdges = generateGraphEdges(all);
    const adjacency = buildAdjacency(all, allEdges);
    const neighborNames = new Set<string>();
    for (const name of matchNames) {
      for (const neighbor of adjacency.get(name) ?? []) neighborNames.add(neighbor);
    }

    const neighbors = all.filter(
      (concept) => neighborNames.has(concept.name) && !matchNames.has(concept.name),
    );
    return [...matches, ...neighbors].slice(0, maxNodes);
  }

  if (!options.coreOnly) return all.slice(0, maxNodes);

  const degrees = calculateDegrees(all);
  const limit = clampInteger(options.coreLimit ?? DEFAULT_CORE_LIMIT, 1, maxNodes);
  return [...all]
    .sort((left, right) => {
      const degreeDifference = (degrees.get(right.name) ?? 0) - (degrees.get(left.name) ?? 0);
      return degreeDifference || compareNames(left.name, right.name);
    })
    .slice(0, limit);
}

/**
 * Deterministic 3D force layout. Typed arrays keep the 200-node upper bound
 * inexpensive while the final variance balance avoids chain-shaped collapse.
 */
export function createDeterministicLayout(
  names: readonly string[],
  edges: readonly GraphEdge[],
  radius = 9 + Math.sqrt(names.length),
): Readonly<Record<string, GraphPosition>> {
  const orderedNames = [...new Set(names)].sort(compareNames);
  const count = orderedNames.length;
  if (count === 0) return {};
  if (count === 1) return { [orderedNames[0]]: [0, 0, 0] };

  const indexByName = new Map(orderedNames.map((name, index) => [name, index] as const));
  const validEdges = edges
    .map((edge) => {
      const source = indexByName.get(edge.source);
      const target = indexByName.get(edge.target);
      if (source === undefined || target === undefined) return [source, target] as const;
      return source <= target ? ([source, target] as const) : ([target, source] as const);
    })
    .filter(
      (edge): edge is readonly [number, number] =>
        edge[0] !== undefined && edge[1] !== undefined && edge[0] !== edge[1],
    )
    .sort((left, right) => left[0] - right[0] || left[1] - right[1]);

  const px = new Float64Array(count);
  const py = new Float64Array(count);
  const pz = new Float64Array(count);
  const vx = new Float64Array(count);
  const vy = new Float64Array(count);
  const vz = new Float64Array(count);
  const fx = new Float64Array(count);
  const fy = new Float64Array(count);
  const fz = new Float64Array(count);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let index = 0; index < count; index += 1) {
    const y = 1 - ((index + 0.5) * 2) / count;
    const horizontalRadius = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = goldenAngle * index;
    px[index] = Math.cos(angle) * horizontalRadius * 6;
    py[index] = y * 6;
    pz[index] = Math.sin(angle) * horizontalRadius * 6;
  }

  const iterations = count > 100 ? 180 : 260;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    fx.fill(0);
    fy.fill(0);
    fz.fill(0);

    for (let left = 0; left < count - 1; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        let dx = px[left] - px[right];
        let dy = py[left] - py[right];
        let dz = pz[left] - pz[right];
        let distanceSquared = dx * dx + dy * dy + dz * dz;
        if (distanceSquared < 0.0001) {
          dx = 0.01;
          dy = 0.013;
          dz = 0.017;
          distanceSquared = dx * dx + dy * dy + dz * dz;
        }
        const distance = Math.max(Math.sqrt(distanceSquared), 0.01);
        const scale = 9 / (distanceSquared * distance);
        const forceX = dx * scale;
        const forceY = dy * scale;
        const forceZ = dz * scale;
        fx[left] += forceX;
        fy[left] += forceY;
        fz[left] += forceZ;
        fx[right] -= forceX;
        fy[right] -= forceY;
        fz[right] -= forceZ;
      }
    }

    for (const [source, target] of validEdges) {
      const dx = px[target] - px[source];
      const dy = py[target] - py[source];
      const dz = pz[target] - pz[source];
      const distance = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), 0.01);
      const scale = ((distance - 3.4) * 0.14) / distance;
      const forceX = dx * scale;
      const forceY = dy * scale;
      const forceZ = dz * scale;
      fx[source] += forceX;
      fy[source] += forceY;
      fz[source] += forceZ;
      fx[target] -= forceX;
      fy[target] -= forceY;
      fz[target] -= forceZ;
    }

    for (let index = 0; index < count; index += 1) {
      fx[index] -= px[index] * 0.04;
      fy[index] -= py[index] * 0.04;
      fz[index] -= pz[index] * 0.04;
      vx[index] = (vx[index] + fx[index] * 0.055) * 0.78;
      vy[index] = (vy[index] + fy[index] * 0.055) * 0.78;
      vz[index] = (vz[index] + fz[index] * 0.055) * 0.78;
      px[index] += vx[index];
      py[index] += vy[index];
      pz[index] += vz[index];
    }
  }

  let centerX = 0;
  let centerY = 0;
  let centerZ = 0;
  for (let index = 0; index < count; index += 1) {
    centerX += px[index];
    centerY += py[index];
    centerZ += pz[index];
  }
  centerX /= count;
  centerY /= count;
  centerZ /= count;

  let varianceX = 0;
  let varianceY = 0;
  let varianceZ = 0;
  for (let index = 0; index < count; index += 1) {
    px[index] -= centerX;
    py[index] -= centerY;
    pz[index] -= centerZ;
    varianceX += px[index] * px[index];
    varianceY += py[index] * py[index];
    varianceZ += pz[index] * pz[index];
  }

  const spreadX = Math.sqrt(varianceX / count);
  const spreadY = Math.sqrt(varianceY / count);
  const spreadZ = Math.sqrt(varianceZ / count);
  const averageSpread = (spreadX + spreadY + spreadZ) / 3;
  const balanceX = averageSpread / Math.max(spreadX, 0.001);
  const balanceY = averageSpread / Math.max(spreadY, 0.001);
  const balanceZ = averageSpread / Math.max(spreadZ, 0.001);

  let extent = 0;
  for (let index = 0; index < count; index += 1) {
    px[index] *= balanceX;
    py[index] *= balanceY;
    pz[index] *= balanceZ;
    extent = Math.max(extent, Math.hypot(px[index], py[index], pz[index]));
  }

  const scale = Math.max(radius, 0.01) / Math.max(extent, 0.001);
  const result: Record<string, GraphPosition> = {};
  for (let index = 0; index < count; index += 1) {
    result[orderedNames[index]] = [px[index] * scale, py[index] * scale, pz[index] * scale];
  }
  return result;
}

/** Deterministic topology-aware plane layout for the precise reading view. */
export function createDeterministicLayout2D(
  names: readonly string[],
  edges: readonly GraphEdge[],
): Readonly<Record<string, GraphPosition2D>> {
  const orderedNames = [...new Set(names)].sort(compareNames);
  const count = orderedNames.length;
  if (count === 0) return {};
  if (count === 1) return { [orderedNames[0]]: [0, 0] };

  const indexByName = new Map(orderedNames.map((name, index) => [name, index] as const));
  const normalizedEdges = new Map<string, readonly [number, number]>();
  for (const edge of edges) {
    const source = indexByName.get(edge.source);
    const target = indexByName.get(edge.target);
    if (source === undefined || target === undefined || source === target) continue;
    const left = Math.min(source, target);
    const right = Math.max(source, target);
    normalizedEdges.set(`${left}:${right}`, [left, right]);
  }
  const validEdges = [...normalizedEdges.values()].sort(
    (left, right) => left[0] - right[0] || left[1] - right[1],
  );

  const px = new Float64Array(count);
  const py = new Float64Array(count);
  const vx = new Float64Array(count);
  const vy = new Float64Array(count);
  const fx = new Float64Array(count);
  const fy = new Float64Array(count);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let index = 0; index < count; index += 1) {
    const angle = index * goldenAngle;
    const initialRadius = Math.sqrt(index + 0.5) * 72;
    px[index] = Math.cos(angle) * initialRadius;
    py[index] = Math.sin(angle) * initialRadius;
  }

  const iterations = count > 100 ? 110 : 150;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    fx.fill(0);
    fy.fill(0);
    for (let left = 0; left < count - 1; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        let dx = px[left] - px[right];
        let dy = py[left] - py[right];
        let distance = Math.hypot(dx, dy);
        if (distance < 0.01) {
          dx = 1;
          dy = 0;
          distance = 1;
        }
        distance = Math.max(8, distance);
        const scale = 22_000 / (distance * distance * distance);
        const forceX = dx * scale;
        const forceY = dy * scale;
        fx[left] += forceX;
        fy[left] += forceY;
        fx[right] -= forceX;
        fy[right] -= forceY;
      }
    }

    for (const [source, target] of validEdges) {
      const dx = px[target] - px[source];
      const dy = py[target] - py[source];
      const distance = Math.max(1, Math.hypot(dx, dy));
      const scale = ((distance - 150) * 0.011) / distance;
      const forceX = dx * scale;
      const forceY = dy * scale;
      fx[source] += forceX;
      fy[source] += forceY;
      fx[target] -= forceX;
      fy[target] -= forceY;
    }

    for (let index = 0; index < count; index += 1) {
      fx[index] -= px[index] * 0.0015;
      fy[index] -= py[index] * 0.0015;
      vx[index] = (vx[index] + fx[index]) * 0.82;
      vy[index] = (vy[index] + fy[index]) * 0.82;
      px[index] += vx[index];
      py[index] += vy[index];
    }
  }

  // Protect both hit regions and 12 px labels from collapsing together.
  for (let pass = 0; pass < 20; pass += 1) {
    for (let left = 0; left < count - 1; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        let dx = px[right] - px[left];
        let dy = py[right] - py[left];
        let distance = Math.hypot(dx, dy);
        if (distance >= 52) continue;
        if (distance < 0.01) {
          dx = 1;
          dy = 0;
          distance = 1;
        }
        const correction = (52 - distance) / (2 * distance);
        px[left] -= dx * correction;
        py[left] -= dy * correction;
        px[right] += dx * correction;
        py[right] += dy * correction;
      }
    }
  }

  let centerX = 0;
  let centerY = 0;
  for (let index = 0; index < count; index += 1) {
    centerX += px[index];
    centerY += py[index];
  }
  centerX /= count;
  centerY /= count;

  const result: Record<string, GraphPosition2D> = {};
  for (let index = 0; index < count; index += 1) {
    result[orderedNames[index]] = [px[index] - centerX, py[index] - centerY];
  }
  return result;
}
