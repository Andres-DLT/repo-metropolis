/**
 * Planificador urbano determinista basado en Squarified Treemap (Bruls et al., 2000).
 * Convierte el árbol de archivos de un repositorio en:
 *  - Distritos (carpetas) con plazas y avenidas limpias
 *  - Parcelas y rascacielos sin solapamiento (altura ~ LOC, huella ~ complejidad/conexiones)
 *  - Estado temporal por commit para la línea del tiempo interactiva
 */

/**
 * Algoritmo Squarified Treemap: distribuye ítems ponderados en un rectángulo {x, z, w, d}
 * minimizando la relación de aspecto máxima sin producir solapamientos.
 *
 * @param {Array<{ weight: number, data: any }>} items
 * @param {{ x: number, z: number, w: number, d: number }} rect
 * @returns {Array<{ x: number, z: number, w: number, d: number, data: any }>}
 */
export function squarifyTreemap(items, rect) {
  if (!items.length || rect.w <= 0 || rect.d <= 0) return [];

  const sorted = [...items]
    .map((it) => ({ weight: Math.max(1e-6, it.weight), data: it.data }))
    .sort((a, b) => b.weight - a.weight);

  const totalWeight = sorted.reduce((acc, it) => acc + it.weight, 0);
  const totalArea = rect.w * rect.d;
  const scaled = sorted.map((it) => ({
    area: (it.weight / totalWeight) * totalArea,
    data: it.data,
  }));

  const results = [];
  let cur = { ...rect };
  let row = [];

  const worstRatio = (r, side) => {
    if (!r.length || side <= 0) return Infinity;
    let sum = 0;
    let maxA = 0;
    let minA = Infinity;
    for (const it of r) {
      sum += it.area;
      if (it.area > maxA) maxA = it.area;
      if (it.area < minA) minA = it.area;
    }
    const s2 = side * side;
    const sum2 = sum * sum;
    return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
  };

  const layoutRow = (r) => {
    const sum = r.reduce((acc, it) => acc + it.area, 0);
    if (cur.w >= cur.d) {
      // Franja vertical a la izquierda
      const stripW = Math.min(cur.w, sum / Math.max(cur.d, 1e-6));
      let offsetZ = cur.z;
      for (const it of r) {
        const h = stripW > 0 ? it.area / stripW : 0;
        results.push({ x: cur.x, z: offsetZ, w: stripW, d: h, data: it.data });
        offsetZ += h;
      }
      cur.x += stripW;
      cur.w = Math.max(0, cur.w - stripW);
    } else {
      // Franja horizontal arriba
      const stripD = Math.min(cur.d, sum / Math.max(cur.w, 1e-6));
      let offsetX = cur.x;
      for (const it of r) {
        const w = stripD > 0 ? it.area / stripD : 0;
        results.push({ x: offsetX, z: cur.z, w, d: stripD, data: it.data });
        offsetX += w;
      }
      cur.z += stripD;
      cur.d = Math.max(0, cur.d - stripD);
    }
  };

  for (const item of scaled) {
    const shortSide = Math.min(cur.w, cur.d);
    if (!row.length) {
      row.push(item);
      continue;
    }
    const currentWorst = worstRatio(row, shortSide);
    const nextWorst = worstRatio([...row, item], shortSide);
    if (nextWorst <= currentWorst) {
      row.push(item);
    } else {
      layoutRow(row);
      row = [item];
    }
  }
  if (row.length) layoutRow(row);
  return results;
}

/**
 * Construye el plano urbano 3D completo (distritos, edificios y puentes) para un snapshot.
 */
export function buildCityPlan(snapshot, { citySize = 68 } = {}) {
  const files = snapshot.files || [];
  const bridges = snapshot.bridges || [];

  // Contar grado de entrada y salida (puentes de dependencia) por archivo
  const inDegree = new Map();
  const outDegree = new Map();
  const importsByFile = new Map();
  const dependentsByFile = new Map();

  for (const b of bridges) {
    outDegree.set(b.from, (outDegree.get(b.from) || 0) + 1);
    inDegree.set(b.to, (inDegree.get(b.to) || 0) + 1);
    if (!importsByFile.has(b.from)) importsByFile.set(b.from, []);
    if (!dependentsByFile.has(b.to)) dependentsByFile.set(b.to, []);
    importsByFile.get(b.from).push(b.to);
    dependentsByFile.get(b.to).push(b.from);
  }

  // Agrupar archivos en distritos por carpeta de nivel superior (o dos niveles si src/)
  const districtMap = new Map();
  for (const f of files) {
    const parts = f.path.split('/');
    let districtName = 'raíz';
    if (parts.length === 2) {
      districtName = parts[0];
    } else if (parts.length >= 3) {
      districtName = `${parts[0]}/${parts[1]}`;
    }
    if (!districtMap.has(districtName)) districtMap.set(districtName, []);
    districtMap.get(districtName).push(f);
  }

  const maxChurn = Math.max(1, ...files.map((f) => f.churn || 1));
  const maxLoc = Math.max(20, ...files.map((f) => f.loc || 20));
  const maxDeg = Math.max(1, ...files.map((f) => (inDegree.get(f.path) || 0) + (outDegree.get(f.path) || 0)));

  const districtItems = Array.from(districtMap.entries()).map(([name, dFiles]) => {
    const weight = dFiles.reduce((acc, f) => acc + Math.sqrt(Math.max(25, f.loc || 25)) + 6, 0);
    return { weight, data: { name, files: dFiles } };
  });

  const half = citySize / 2;
  const rawDistricts = squarifyTreemap(districtItems, {
    x: -half,
    z: -half,
    w: citySize,
    d: citySize,
  });

  const avenuePad = 1.35;
  const innerPad = 0.85;
  const districts = [];
  const buildings = [];
  const buildingByPath = new Map();

  for (const rd of rawDistricts) {
    const padX = Math.min(avenuePad, rd.w * 0.14);
    const padZ = Math.min(avenuePad, rd.d * 0.14);
    const dx = rd.x + padX;
    const dz = rd.z + padZ;
    const dw = Math.max(1.2, rd.w - padX * 2);
    const dd = Math.max(1.2, rd.d - padZ * 2);

    const dObj = {
      name: rd.data.name,
      x: dx,
      z: dz,
      w: dw,
      d: dd,
      cx: dx + dw / 2,
      cz: dz + dd / 2,
      fileCount: rd.data.files.length,
      totalLoc: rd.data.files.reduce((acc, f) => acc + (f.loc || 0), 0),
    };
    districts.push(dObj);

    const plotX = dx + Math.min(innerPad, dw * 0.1);
    const plotZ = dz + Math.min(innerPad, dd * 0.1);
    const plotW = Math.max(0.8, dw - Math.min(innerPad, dw * 0.1) * 2);
    const plotD = Math.max(0.8, dd - Math.min(innerPad, dd * 0.1) * 2);

    const fileItems = rd.data.files.map((f) => {
      const deg = (inDegree.get(f.path) || 0) + (outDegree.get(f.path) || 0);
      const areaWeight = 8 + Math.sqrt(Math.max(15, f.loc || 15)) * 1.15 + deg * 2.4;
      return { weight: areaWeight, data: f };
    });

    const lots = squarifyTreemap(fileItems, { x: plotX, z: plotZ, w: plotW, d: plotD });

    for (const lot of lots) {
      const f = lot.data;
      const lotGapX = Math.min(0.45, lot.w * 0.16);
      const lotGapZ = Math.min(0.45, lot.d * 0.16);
      const bw = Math.max(0.45, lot.w - lotGapX * 2);
      const bd = Math.max(0.45, lot.d - lotGapZ * 2);
      const bx = lot.x + lotGapX;
      const bz = lot.z + lotGapZ;

      const locNorm = Math.log1p(f.loc || 10) / Math.log1p(maxLoc);
      const height = 1.4 + Math.pow(locNorm, 1.35) * 16.5;
      const deg = (inDegree.get(f.path) || 0) + (outDegree.get(f.path) || 0);

      const building = {
        path: f.path,
        name: f.path.split('/').pop(),
        district: dObj.name,
        lang: f.lang,
        loc: f.loc || 10,
        size: f.size || 0,
        churn: f.churn || 1,
        churnNorm: (f.churn || 1) / maxChurn,
        degree: deg,
        degreeNorm: deg / maxDeg,
        birthCommit: f.birthCommit ?? 0,
        imports: importsByFile.get(f.path) || [],
        dependents: dependentsByFile.get(f.path) || [],
        x: bx,
        z: bz,
        w: bw,
        d: bd,
        cx: bx + bw / 2,
        cz: bz + bd / 2,
        height,
      };
      buildings.push(building);
      buildingByPath.set(f.path, building);
    }
  }

  const resolvedBridges = bridges
    .filter((b) => buildingByPath.has(b.from) && buildingByPath.has(b.to) && b.from !== b.to)
    .map((b) => ({
      from: b.from,
      to: b.to,
      a: buildingByPath.get(b.from),
      b: buildingByPath.get(b.to),
    }));

  // Estadísticas por lenguaje
  const langTotals = {};
  for (const b of buildings) {
    langTotals[b.lang] = (langTotals[b.lang] || 0) + b.loc;
  }

  return {
    citySize,
    districts,
    buildings,
    buildingByPath,
    bridges: resolvedBridges,
    langTotals,
    totalLoc: buildings.reduce((acc, b) => acc + b.loc, 0),
  };
}

/**
 * Calcula el factor de altura (0 = aún no existe, 0.35..1.0 = crecimiento acumulado)
 * y el indicador de actividad reciente para un edificio en un paso `commitIdx` de la línea del tiempo.
 */
export function evaluateBuildingAtCommit(building, commits, commitIdx) {
  const total = Math.max(1, commits.length);
  const idx = Math.max(0, Math.min(commitIdx, total - 1));
  if (idx < building.birthCommit) {
    return { visible: false, heightScale: 0, touchedNow: false, touchesSoFar: 0 };
  }

  let touchesSoFar = 0;
  let totalTouches = 0;
  for (let i = 0; i < total; i++) {
    const hit = commits[i].files?.includes(building.path);
    if (hit) {
      totalTouches++;
      if (i <= idx) touchesSoFar++;
    }
  }
  const touchedNow = Boolean(commits[idx]?.files?.includes(building.path));
  const progress =
    totalTouches > 0
      ? 0.45 + 0.55 * (touchesSoFar / totalTouches)
      : 0.55 + 0.45 * ((idx + 1) / total);

  return {
    visible: true,
    heightScale: Math.min(1, progress),
    touchedNow,
    touchesSoFar,
  };
}
