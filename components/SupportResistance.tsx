import { Evidence } from "@/lib/analysis/evidence";

type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

export type Level = {
  price: number;
  touches: number;
  recentTouches?: number;
  isExhausted?: boolean;
  type: "SUPORTE" | "RESISTENCIA";
  strength?: number;
  label?: string;
  category?: "MACRO_HIGH" | "MACRO_LOW" | "STRUCTURAL_HIGH" | "STRUCTURAL_LOW" | "INTERMEDIATE" | "POLARITY_FLIP";
  isMacro?: boolean;
  score?: number;
  priceMin?: number;
  priceMax?: number;
  touchCandleIndices?: number[];
  winOpportunity?: string;
};

export type SupportResistanceResult = {
  support: Level | null;
  resistance: Level | null;
  allLevels: Level[];
  macroHigh?: Level | null;
  macroLow?: Level | null;
  evidences?: Evidence[];
};

type Pivot = {
  price: number;
  index: number;
  type: "HIGH" | "LOW";
  weight: number;
};

type Cluster = {
  price: number;
  touches: number;
  recentTouches?: number;
  isExhausted?: boolean;
  lastIndex: number;
  pivots: Pivot[];
  type: "SUPORTE" | "RESISTENCIA";
  isMacroHigh?: boolean;
  isMacroLow?: boolean;
  hasBothSides?: boolean;
  score: number;
};

export function analyzeSupportResistance(
  candles: Candle[]
): SupportResistanceResult {
  if (!candles || candles.length < 15) {
    return {
      support: null,
      resistance: null,
      allLevels: [],
    };
  }

  const validCandles = candles
    .map((c, i) => ({
      index: i,
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      open: Number(c.open),
      datetime: c.datetime,
    }))
    .filter(
      (c) =>
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.high > 0 &&
        c.low > 0
    );

  if (validCandles.length < 15) {
    return {
      support: null,
      resistance: null,
      allLevels: [],
    };
  }

  // Analisa histórico estrutural completo (até 500 candles) para encontrar todos os topos e fundos relevantes
  const recent = validCandles.slice(-Math.min(validCandles.length, 500));
  const currentCandle = recent[recent.length - 1];
  const currentPrice = currentCandle.close;

  if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
    return {
      support: null,
      resistance: null,
      allLevels: [],
    };
  }

  // Amplitude média recente (Average True Range aproximado)
  const ranges = recent.map((c) => Math.max(0, c.high - c.low));
  const avgRange = ranges.reduce((sum, r) => sum + r, 0) / ranges.length || currentPrice * 0.001;

  // Tolerância de agrupamento adaptativa
  const clusterTolerance = Math.max(currentPrice * 0.00018, avgRange * 0.40);
  const minSeparation = avgRange * 0.65; // Distância mínima entre níveis para não empilhar linhas

  // Mínima e máxima absolutas no período (Topos e Fundos Macro)
  const absoluteHigh = Math.max(...recent.map((c) => c.high));
  const absoluteLow = Math.min(...recent.map((c) => c.low));

  // 1. Identificação Multi-Escala de Pivôs (Micro com janela 2, Intermediário com janela 4 e Macro com janela 8)
  const pivots: Pivot[] = [];

  for (let i = 2; i < recent.length - 2; i++) {
    const curr = recent[i];

    // Detecção com janela 2 (local)
    const isLocalHigh =
      curr.high >= recent[i - 1].high &&
      curr.high >= recent[i - 2].high &&
      curr.high >= recent[i + 1].high &&
      curr.high >= recent[i + 2].high;

    const isLocalLow =
      curr.low <= recent[i - 1].low &&
      curr.low <= recent[i - 2].low &&
      curr.low <= recent[i + 1].low &&
      curr.low <= recent[i + 2].low;

    // Detecção com janela 5 (estrutural)
    const canCheck5 = i >= 5 && i <= recent.length - 6;
    let isMacroHigh = false;
    let isMacroLow = false;

    if (canCheck5) {
      isMacroHigh = true;
      isMacroLow = true;
      for (let k = 1; k <= 5; k++) {
        if (recent[i - k].high > curr.high || recent[i + k].high > curr.high) isMacroHigh = false;
        if (recent[i - k].low < curr.low || recent[i + k].low < curr.low) isMacroLow = false;
      }
    }

    if (isLocalHigh || isMacroHigh) {
      pivots.push({
        price: curr.high,
        index: curr.index,
        type: "HIGH",
        weight: isMacroHigh ? 3 : 1.5,
      });
    }

    if (isLocalLow || isMacroLow) {
      pivots.push({
        price: curr.low,
        index: curr.index,
        type: "LOW",
        weight: isMacroLow ? 3 : 1.5,
      });
    }
  }

  // Adiciona explicitamente o topo absoluto e o fundo absoluto se não capturados
  const highCandle = recent.find((c) => Math.abs(c.high - absoluteHigh) < 0.000001) || recent[0];
  const lowCandle = recent.find((c) => Math.abs(c.low - absoluteLow) < 0.000001) || recent[0];

  pivots.push({
    price: absoluteHigh,
    index: highCandle.index,
    type: "HIGH",
    weight: 4,
  });

  pivots.push({
    price: absoluteLow,
    index: lowCandle.index,
    type: "LOW",
    weight: 4,
  });

  // 2. Agrupamento em Clusters com Ponderação Estatística
  const rawClusters: Cluster[] = [];

  for (const p of pivots) {
    const match = rawClusters.find(
      (c) => Math.abs(c.price - p.price) <= clusterTolerance
    );

    if (match) {
      match.price = (match.price * match.touches + p.price) / (match.touches + 1);
      match.touches += 1;
      match.lastIndex = Math.max(match.lastIndex, p.index);
      match.pivots.push(p);
      match.score += p.weight;
      if (
        (p.type === "HIGH" && match.pivots.some((x) => x.type === "LOW")) ||
        (p.type === "LOW" && match.pivots.some((x) => x.type === "HIGH"))
      ) {
        match.hasBothSides = true;
      }
    } else {
      rawClusters.push({
        price: p.price,
        touches: 1,
        lastIndex: p.index,
        pivots: [p],
        type: p.price >= currentPrice ? "RESISTENCIA" : "SUPORTE",
        isMacroHigh: Math.abs(p.price - absoluteHigh) <= clusterTolerance,
        isMacroLow: Math.abs(p.price - absoluteLow) <= clusterTolerance,
        hasBothSides: false,
        score: p.weight,
      });
    }
  }

  // Avalia toques adicionais e detecta exaustão por múltiplos retestes recentes (3+ toques em 32 velas = risco de rompimento)
  const recentWindowStart = Math.max(0, recent.length - 32);
  for (const c of rawClusters) {
    let distinctTests = 0;
    let recentDistinctTests = 0;
    let lastTestCandleIdx = -999;

    for (let idx = 0; idx < recent.length; idx++) {
      const candle = recent[idx];
      const wickHighHit = Math.abs(candle.high - c.price) <= clusterTolerance;
      const wickLowHit = Math.abs(candle.low - c.price) <= clusterTolerance;
      const closeHit = Math.abs(candle.close - c.price) <= clusterTolerance * 0.7;
      if (wickHighHit || wickLowHit || closeHit) {
        if (idx - lastTestCandleIdx >= 3) {
          distinctTests += 1;
          if (idx >= recentWindowStart) {
            recentDistinctTests += 1;
          }
          lastTestCandleIdx = idx;
        }
      }
    }

    c.touches = Math.max(c.touches, distinctTests);
    c.recentTouches = recentDistinctTests;
    c.isExhausted = recentDistinctTests >= 3;

    if (c.isExhausted) {
      // 3º/4º+ toque consecutivo: reduz confiança de reversão pois a liquidez está sendo consumida
      c.score = Math.max(1, c.score - (recentDistinctTests - 2) * 2);
    } else {
      // 1º e 2º reteste mantêm bônus de defesa institucional
      c.score += Math.min(4, c.touches * 2);
    }
  }

  // 3. Separa Resistências (acima do preço atual) e Suportes (abaixo do preço atual)
  const resistances = rawClusters
    .filter((c) => c.price >= currentPrice - avgRange * 0.15)
    .sort((a, b) => b.score - a.score);

  const supports = rawClusters
    .filter((c) => c.price <= currentPrice + avgRange * 0.15)
    .sort((a, b) => b.score - a.score);

  // 4. Seleção Equilibrada de Níveis de Topo e Fundo (Elimina sobreposição próxima e captura todos os pontos fortes)
  function selectSpacedLevels(
    candidateList: Cluster[],
    targetType: "SUPORTE" | "RESISTENCIA",
    maxCount: number,
    forcePrice?: number,
    forceLabel?: string
  ): Level[] {
    const selected: Level[] = [];

    // Helper para extrair índices de velas que tocaram o nível
    const getTouchIndices = (price: number): number[] => {
      const indices: number[] = [];
      for (const candle of recent) {
        const wickHighHit = Math.abs(candle.high - price) <= clusterTolerance;
        const wickLowHit = Math.abs(candle.low - price) <= clusterTolerance;
        const closeHit = Math.abs(candle.close - price) <= clusterTolerance * 0.7;
        if (wickHighHit || wickLowHit || closeHit) {
          indices.push(candle.index);
        }
      }
      return indices.slice(-8);
    };

    // Se houver nível forçado (ex: Topo Máximo Absoluto ou Fundo Mínimo Absoluto), inclui prioritariamente
    if (forcePrice !== undefined && Number.isFinite(forcePrice)) {
      const match = candidateList.find((c) => Math.abs(c.price - forcePrice) <= clusterTolerance * 1.5);
      const touches = match ? Math.max(2, match.touches) : 2;
      const recentTouches = match?.recentTouches ?? 0;
      const isExhausted = Boolean(match?.isExhausted);
      const tIndices = getTouchIndices(forcePrice);
      selected.push({
        price: Number(forcePrice.toFixed(6)),
        touches,
        recentTouches,
        isExhausted,
        type: targetType,
        strength: isExhausted ? 65 : 98,
        label: forceLabel || (targetType === "RESISTENCIA" ? "RES MACRO (Topo Absoluto)" : "SUP MACRO (Fundo Absoluto)"),
        category: targetType === "RESISTENCIA" ? "MACRO_HIGH" : "MACRO_LOW",
        isMacro: true,
        score: isExhausted ? 60 : 100,
        priceMin: Number((forcePrice - clusterTolerance * 0.45).toFixed(6)),
        priceMax: Number((forcePrice + clusterTolerance * 0.45).toFixed(6)),
        touchCandleIndices: tIndices,
        winOpportunity: isExhausted
          ? "Alerta de Exaustão (3+ toques recentes) • Risco de Rompimento"
          : targetType === "RESISTENCIA"
          ? "Reversão em Topo Máximo • Forte Rejeição de Venda"
          : "Reversão em Fundo Mínimo • Forte Rejeição de Compra",
      });
    }

    // Ordena por relevância (score e toques)
    const sorted = [...candidateList].sort((a, b) => b.score - a.score);

    for (const c of sorted) {
      if (selected.length >= maxCount) break;

      // Verifica distância mínima de outros níveis já selecionados
      const isTooClose = selected.some((s) => Math.abs(s.price - c.price) < minSeparation * 0.85);
      if (isTooClose) continue;

      const isMacro = c.isMacroHigh || c.isMacroLow;
      const strength = Math.min(98, Math.round(c.score * 10 + c.touches * 8 + 35));

      let label = "";
      let category: Level["category"] = "INTERMEDIATE";
      let winOpp = "";

      if (c.hasBothSides) {
        label = targetType === "RESISTENCIA" ? "RES (Troca de Polaridade)" : "SUP (Troca de Polaridade)";
        category = "POLARITY_FLIP";
        winOpp = "Bipolaridade • Pullback de Alta Assertividade";
      } else if (c.isExhausted) {
        label =
          targetType === "RESISTENCIA"
            ? `RES EXAURIDA (${c.recentTouches}t recentes)`
            : `SUP EXAURIDO (${c.recentTouches}t recentes)`;
        category = targetType === "RESISTENCIA" ? "STRUCTURAL_HIGH" : "STRUCTURAL_LOW";
        winOpp = "Alerta de Exaustão (3+ toques recentes) • Risco de Rompimento";
      } else if (c.touches >= 2) {
        label = targetType === "RESISTENCIA" ? `RES FORTE (${c.touches} toques)` : `SUP FORTE (${c.touches} toques)`;
        category = targetType === "RESISTENCIA" ? "STRUCTURAL_HIGH" : "STRUCTURAL_LOW";
        winOpp = targetType === "RESISTENCIA" ? "Retração de Venda em M5/M15 (Resistência Validada)" : "Retração de Compra em M5/M15 (Suporte Validado)";
      } else {
        label = targetType === "RESISTENCIA" ? `Resistência (${c.touches}t)` : `Suporte (${c.touches}t)`;
        category = targetType === "RESISTENCIA" ? "STRUCTURAL_HIGH" : "STRUCTURAL_LOW";
        winOpp = "Nível de Swing • Atenção ao Gatilho";
      }

      const tIndices = getTouchIndices(c.price);

      selected.push({
        price: Number(c.price.toFixed(6)),
        touches: Math.max(1, c.touches),
        recentTouches: c.recentTouches ?? 0,
        isExhausted: Boolean(c.isExhausted),
        type: targetType,
        strength: c.isExhausted ? Math.min(65, strength) : strength,
        label,
        category,
        isMacro,
        score: c.score,
        priceMin: Number((c.price - clusterTolerance * 0.45).toFixed(6)),
        priceMax: Number((c.price + clusterTolerance * 0.45).toFixed(6)),
        touchCandleIndices: tIndices,
        winOpportunity: winOpp,
      });
    }

    return selected;
  }

  // Seleciona até 6 resistências bem distribuídas (incluindo o Topo Máximo e topos estruturais)
  const selectedResistances = selectSpacedLevels(
    resistances,
    "RESISTENCIA",
    6,
    absoluteHigh,
    "RES MACRO (Topo Máximo)"
  );

  // Seleciona até 6 suportes bem distribuídos (incluindo o Fundo Mínimo e fundos estruturais)
  const selectedSupports = selectSpacedLevels(
    supports,
    "SUPORTE",
    6,
    absoluteLow,
    "SUP MACRO (Fundo Mínimo)"
  );

  // 5. Identifica Suporte Imediato (o mais próximo abaixo do preço) e Resistência Imediata (a mais próxima acima do preço)
  const sortedResByDistance = [...selectedResistances]
    .filter((r) => r.price >= currentPrice)
    .sort((a, b) => a.price - b.price);

  const primaryResistance = sortedResByDistance.length > 0
    ? sortedResByDistance[0]
    : selectedResistances[0] || {
        price: Number(absoluteHigh.toFixed(6)),
        touches: 2,
        type: "RESISTENCIA",
        strength: 80,
        label: "RES MACRO (Topo)",
        isMacro: true,
      };

  const sortedSupByDistance = [...selectedSupports]
    .filter((s) => s.price <= currentPrice)
    .sort((a, b) => b.price - a.price);

  const primarySupport = sortedSupByDistance.length > 0
    ? sortedSupByDistance[0]
    : selectedSupports[0] || {
        price: Number(absoluteLow.toFixed(6)),
        touches: 2,
        type: "SUPORTE",
        strength: 80,
        label: "SUP MACRO (Fundo)",
        isMacro: true,
      };

  // Garante identificadores e rótulos hierárquicos claros (R1, R2, R3, S1, S2, S3)
  const allLevelsCombined: Level[] = [];

  // Ordena resistências decrescentes (do topo mais alto até a mais próxima)
  const orderedRes = [...selectedResistances].sort((a, b) => b.price - a.price);
  orderedRes.forEach((res, idx) => {
    const num = orderedRes.length - idx;
    if (res.price === Number(absoluteHigh.toFixed(6))) {
      res.label = `RES MACRO (Topo Máximo ${res.price})`;
    } else {
      res.label = `RES #${num} (${res.price}) • ${res.touches} toques`;
    }
    allLevelsCombined.push(res);
  });

  // Ordena suportes decrescentes (do mais próximo do preço até o fundo mais baixo)
  const orderedSup = [...selectedSupports].sort((a, b) => b.price - a.price);
  orderedSup.forEach((sup, idx) => {
    if (sup.price === Number(absoluteLow.toFixed(6))) {
      sup.label = `SUP MACRO (Fundo Mínimo ${sup.price})`;
    } else {
      sup.label = `SUP #${idx + 1} (${sup.price}) • ${sup.touches} toques`;
    }
    allLevelsCombined.push(sup);
  });

  // Evidências de auditoria para o Pipeline de Análise
  const lastIndex = candles.length - 1;
  const evidences: Evidence[] = [];

  if (lastIndex >= 0) {
    const nearThreshold = Math.max(avgRange * 0.9, currentPrice * 0.0015);
    const distSupAbs = Math.abs(currentPrice - primarySupport.price);
    const distSup = distSupAbs / currentPrice;
    const isNearSup = distSupAbs <= nearThreshold;
    evidences.push({
      id: `support_${lastIndex}_${primarySupport.price}`,
      type: "SUPPORT",
      direction: "BULLISH",
      strength: isNearSup ? (primarySupport.strength ?? 80) : Math.min(50, primarySupport.strength ?? 50),
      confidence: isNearSup ? 0.90 : 0.45,
      source: "support_resistance_detector",
      occurrenceIndex: Math.max(0, lastIndex - 10),
      confirmationIndex: lastIndex,
      analysisRange: {
        startIndex: Math.max(0, lastIndex - 50),
        endIndex: lastIndex,
      },
      observableAt: candles[lastIndex].datetime,
      isConfirmed: isNearSup,
      priceLevel: primarySupport.price,
      independent: isNearSup,
      metadata: {
        touches: primarySupport.touches,
        isNear: isNearSup,
        distancePercent: Number((distSup * 100).toFixed(4)),
        distanceAtr: Number((distSupAbs / Math.max(avgRange, 1e-9)).toFixed(2)),
        allLevelsCount: allLevelsCombined.length,
      },
    });

    const distResAbs = Math.abs(primaryResistance.price - currentPrice);
    const distRes = distResAbs / currentPrice;
    const isNearRes = distResAbs <= nearThreshold;
    evidences.push({
      id: `resistance_${lastIndex}_${primaryResistance.price}`,
      type: "RESISTANCE",
      direction: "BEARISH",
      strength: isNearRes ? (primaryResistance.strength ?? 80) : Math.min(50, primaryResistance.strength ?? 50),
      confidence: isNearRes ? 0.90 : 0.45,
      source: "support_resistance_detector",
      occurrenceIndex: Math.max(0, lastIndex - 10),
      confirmationIndex: lastIndex,
      analysisRange: {
        startIndex: Math.max(0, lastIndex - 50),
        endIndex: lastIndex,
      },
      observableAt: candles[lastIndex].datetime,
      isConfirmed: isNearRes,
      priceLevel: primaryResistance.price,
      independent: isNearRes,
      metadata: {
        touches: primaryResistance.touches,
        isNear: isNearRes,
        distancePercent: Number((distRes * 100).toFixed(4)),
        distanceAtr: Number((distResAbs / Math.max(avgRange, 1e-9)).toFixed(2)),
        allLevelsCount: allLevelsCombined.length,
      },
    });
  }

  const macroHigh = allLevelsCombined.find((l) => l.isMacro && l.type === "RESISTENCIA") || null;
  const macroLow = allLevelsCombined.find((l) => l.isMacro && l.type === "SUPORTE") || null;

  return {
    support: primarySupport,
    resistance: primaryResistance,
    allLevels: allLevelsCombined,
    macroHigh,
    macroLow,
    evidences,
  };
}
