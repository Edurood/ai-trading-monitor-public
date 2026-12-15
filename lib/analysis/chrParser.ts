/**
 * Parser para arquivos de gráfico do MetaTrader (.chr)
 * 
 * Extrai e estrutura os dados brutos de:
 * 1. DonForex PerfectZones (Zonas SRZ consolidadas com toques T e barras L)
 * 2. Admiral High-Low (Níveis Multi-Timeframe M15, H1, H4, D1, W1, MN1)
 * 3. DonForex Trendlines (Linhas PERFZONES_U e PERFZONES_L com métricas T e L)
 */

export interface DonForexZoneParsed {
  id: number;
  precoMin: number;
  precoMax: number;
  precoCentro: number;
  rangePts: number;
  toques: number;
  barras: number;
}

export interface AdmiralLevelParsed {
  timeframe: string; // Ex: 'M15', 'H1', 'H4', 'D1', 'W1', 'MN1'
  tipo: "High" | "Low";
  preco: number;
}

export interface DonForexTrendLineParsed {
  id: number;
  direcao: "ALTA" | "BAIXA";
  toques: number;
  barras: number;
  precoInicio?: number;
  precoFim?: number;
}

export interface ChartParsedData {
  symbol?: string;
  period?: number;
  donForexZones: DonForexZoneParsed[];
  admiralLevels: AdmiralLevelParsed[];
  trendLines: DonForexTrendLineParsed[];
}

/**
 * Faz o parse linha a linha do arquivo .chr ignorando cabeçalhos estéticos
 * e focando estritamente nos blocos delimitados por <object> e </object>.
 */
export function parseMetaTraderChart(chrContent: string): ChartParsedData {
  const lines = chrContent.split(/\r?\n/);

  let symbol: string | undefined;
  let period: number | undefined;

  // Mapa temporário de zonas SRZ por índice (ex: 0, 1, 2...)
  const tempSRZMap = new Map<
    number,
    { precoMin: number; precoMax: number }
  >();

  // Mapa temporário de descrições UT/SRZTT por índice
  const tempUTMap = new Map<
    number,
    { toques: number; barras: number; rangePts?: number }
  >();

  const admiralLevels: AdmiralLevelParsed[] = [];
  const trendLines: DonForexTrendLineParsed[] = [];

  let inObjectBlock = false;
  let currentObject: Record<string, string> = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Extrai metadados básicos do topo se disponíveis
    if (!symbol && line.startsWith("symbol=")) {
      symbol = line.replace("symbol=", "").trim();
      continue;
    }
    if (!period && line.startsWith("period=")) {
      period = parseInt(line.replace("period=", "").trim(), 10);
      continue;
    }

    if (line === "<object>") {
      inObjectBlock = true;
      currentObject = {};
      continue;
    }

    if (line === "</object>") {
      if (inObjectBlock) {
        processObject(currentObject, tempSRZMap, tempUTMap, admiralLevels, trendLines);
      }
      inObjectBlock = false;
      currentObject = {};
      continue;
    }

    if (inObjectBlock) {
      const eqIdx = line.indexOf("=");
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        const value = line.slice(eqIdx + 1).trim();
        currentObject[key] = value;
      }
    }
  }

  // Consolidação das Zonas DonForex:
  // Vincula Retângulo (SRZ_X) aos dados métricos (UT_X ou SRZTT_X) pelo índice numérico
  const donForexZones: DonForexZoneParsed[] = [];

  for (const [id, srz] of tempSRZMap.entries()) {
    const ut = tempUTMap.get(id);
    const precoMin = Math.min(srz.precoMin, srz.precoMax);
    const precoMax = Math.max(srz.precoMin, srz.precoMax);
    const precoCentro = Number(((precoMin + precoMax) / 2).toFixed(5));

    // Se o range em pts já veio no texto (ex: R: 70 pts), usa ele; senão calcula pela diferença
    const calcPts = Math.round((precoMax - precoMin) * 100000);
    const rangePts = ut?.rangePts !== undefined ? ut.rangePts : calcPts;

    donForexZones.push({
      id,
      precoMin,
      precoMax,
      precoCentro,
      rangePts,
      toques: ut?.toques ?? 0,
      barras: ut?.barras ?? 0,
    });
  }

  // Ordena zonas por preço decrescente (do topo ao fundo)
  donForexZones.sort((a, b) => b.precoCentro - a.precoCentro);

  return {
    symbol,
    period,
    donForexZones,
    admiralLevels,
    trendLines,
  };
}

/**
 * Processa as propriedades extraídas de um bloco <object>...</object>
 */
function processObject(
  obj: Record<string, string>,
  tempSRZMap: Map<number, { precoMin: number; precoMax: number }>,
  tempUTMap: Map<number, { toques: number; barras: number; rangePts?: number }>,
  admiralLevels: AdmiralLevelParsed[],
  trendLines: DonForexTrendLineParsed[]
): void {
  const objectName = obj["object_name"];
  if (!objectName) return;

  // 1. ZONAS DONFOREX: Retângulos PERFZONES_SRZ_X
  // Ex: object_name=PERFZONES_SRZ_0 com value_0 e value_1
  if (objectName.startsWith("PERFZONES_SRZ_")) {
    const matchId = objectName.match(/^PERFZONES_SRZ_(\d+)$/);
    if (matchId) {
      const idx = parseInt(matchId[1], 10);
      const v0 = parseFloat(obj["value_0"]);
      const v1 = parseFloat(obj["value_1"]);
      if (!isNaN(v0) && !isNaN(v1)) {
        tempSRZMap.set(idx, {
          precoMin: Math.min(v0, v1),
          precoMax: Math.max(v0, v1),
        });
      }
    }
    return;
  }

  // 2. TEXTOS DAS TRENDLINES DONFOREX (PERFZONES_UT_X ou PERFZONES_LT_X)
  // Ex: description=" T:4 | L:4614"
  if (objectName.startsWith("PERFZONES_UT_") || objectName.startsWith("PERFZONES_LT_")) {
    const isUpper = objectName.startsWith("PERFZONES_UT_");
    const matchId = objectName.match(/^PERFZONES_[UL]T_(\d+)$/);
    const desc = obj["description"] || "";
    const metrics = parseTLDescription(desc);

    if (matchId && metrics) {
      const idx = parseInt(matchId[1], 10);
      trendLines.push({
        id: idx,
        direcao: isUpper ? "ALTA" : "BAIXA",
        toques: metrics.toques,
        barras: metrics.barras,
        precoFim: obj["value_0"] ? parseFloat(obj["value_0"]) : undefined,
      });

      // Se não houver texto SRZTT posterior, armazena como fallback no mapa de métricas
      if (!tempUTMap.has(idx)) {
        tempUTMap.set(idx, { toques: metrics.toques, barras: metrics.barras });
      }
    }
    return;
  }

  // 3. TEXTOS DAS ZONAS SRZ (PERFZONES_SRZTT_X)
  // Ex: description=" 1. SRZ # R: 70 pts | W: 4"
  if (objectName.startsWith("PERFZONES_SRZTT_")) {
    const matchId = objectName.match(/^PERFZONES_SRZTT_(\d+)$/);
    const desc = obj["description"] || "";
    if (matchId) {
      const idx = parseInt(matchId[1], 10);
      const metrics = parseSRZDescription(desc);
      if (metrics) {
        tempUTMap.set(idx, {
          toques: metrics.toques, // W (Weight / Toques)
          barras: 0,
          rangePts: metrics.rangePts,
        });
      }
    }
    return;
  }

  // 4. ADMIRAL HIGH-LOW (HighLowInd-)
  // Ex: object_name=HighLowInd-240-1-1-0-1High, description="H4 High", value_0=0.820350
  if (objectName.startsWith("HighLowInd-")) {
    // Filtra apenas as linhas horizontais com value_0 e description (ignora labels duplicadas caso já capturada a linha type=1)
    const typeVal = obj["type"];
    const desc = obj["description"] || "";
    const v0 = parseFloat(obj["value_0"]);

    // Type 1 no MT4 é OBJ_HLINE (Linha Horizontal)
    if (typeVal === "1" && !isNaN(v0) && desc) {
      const parts = desc.trim().split(/\s+/);
      if (parts.length >= 2) {
        const tf = parts[0].toUpperCase();
        const tipoStr = parts[1].toLowerCase();
        const tipo: "High" | "Low" = tipoStr.includes("high") ? "High" : "Low";

        admiralLevels.push({
          timeframe: tf,
          tipo,
          preco: v0,
        });
      }
    }
    return;
  }
}

/**
 * Extrai Toques (T) e Barras (L) usando RegEx
 * Exemplo: " T:4 | L:4614" -> { toques: 4, barras: 4614 }
 */
export function parseTLDescription(desc: string): { toques: number; barras: number } | null {
  const match = desc.match(/T\s*:\s*(\d+)\s*\|\s*L\s*:\s*(\d+)/i);
  if (!match) return null;
  return {
    toques: parseInt(match[1], 10),
    barras: parseInt(match[2], 10),
  };
}

/**
 * Extrai Range em Pontos (R) e Peso/Toques (W) usando RegEx
 * Exemplo: " 1. SRZ # R: 70 pts | W: 4" -> { rangePts: 70, toques: 4 }
 */
export function parseSRZDescription(desc: string): { rangePts: number; toques: number } | null {
  const matchR = desc.match(/R\s*:\s*(\d+)\s*pts/i);
  const matchW = desc.match(/W\s*:\s*(\d+)/i);

  const rangePts = matchR ? parseInt(matchR[1], 10) : 0;
  const toques = matchW ? parseInt(matchW[1], 10) : 0;

  return { rangePts, toques };
}

// --------------------------------------------------------------------------
// MÓDULO DE CONFLUÊNCIA: CÁLCULO DE CLUSTERS DE ALTA PROBABILIDADE
// --------------------------------------------------------------------------

export interface ConfluenceCluster {
  zonaDonForex: DonForexZoneParsed;
  niveisAdmiralAlinhados: AdmiralLevelParsed[];
  scoreConfluencia: number; // 0 a 100
  forcaZona: "MÁXIMA" | "ALTA" | "MODERADA";
  acaoSugerida: "CALL (Rejeição de Suporte)" | "PUT (Rejeição de Resistência)";
  justificativa: string;
}

/**
 * Calcula 'Clusters de Alta Probabilidade':
 * Regiões onde o 'preco' do Admiral High-Low cai dentro ou na margem imediata
 * do intervalo [precoMin, precoMax] de uma zona com toques do DonForex.
 */
export function calculateHighProbabilityClusters(
  zones: DonForexZoneParsed[],
  admiralLevels: AdmiralLevelParsed[],
  precoAtual?: number,
  margemTolPips = 0.00015 // Tolerância de 1.5 pips
): ConfluenceCluster[] {
  const clusters: ConfluenceCluster[] = [];

  // Pesos dos timeframes do Admiral High-Low
  const tfWeightMap: Record<string, number> = {
    MN1: 30,
    W1: 25,
    D1: 20,
    H4: 15,
    H1: 10,
    M15: 5,
  };

  for (const zone of zones) {
    // Busca níveis do Admiral que coincidem com a zona
    const coincidentes = admiralLevels.filter((adm) => {
      const minWithMargin = zone.precoMin - margemTolPips;
      const maxWithMargin = zone.precoMax + margemTolPips;
      return adm.preco >= minWithMargin && adm.preco <= maxWithMargin;
    });

    if (coincidentes.length > 0) {
      // 1. Pontuação base pelos toques da zona DonForex (peso empírico)
      const baseScoreToques = Math.min(40, zone.toques * 5); // até 40 pts

      // 2. Pontuação acumulada pelos timeframes que confluem
      const tfScore = coincidentes.reduce(
        (acc, item) => acc + (tfWeightMap[item.timeframe] || 5),
        0
      );

      const scoreFinal = Math.min(100, baseScoreToques + tfScore);

      const forca: ConfluenceCluster["forcaZona"] =
        scoreFinal >= 75 ? "MÁXIMA" : scoreFinal >= 50 ? "ALTA" : "MODERADA";

      // Determina se atua como Suporte ou Resistência em relação ao preço atual
      const isSuporte = precoAtual ? zone.precoCentro < precoAtual : true;
      const acaoSugerida: ConfluenceCluster["acaoSugerida"] = isSuporte
        ? "CALL (Rejeição de Suporte)"
        : "PUT (Rejeição de Resistência)";

      const tfListStr = coincidentes
        .map((c) => `${c.timeframe} ${c.tipo} (${c.preco.toFixed(5)})`)
        .join(", ");

      const justificativa = `Confluência entre Zona DonForex (${zone.toques} toques, ${zone.rangePts} pts) e os níveis macro: ${tfListStr}.`;

      clusters.push({
        zonaDonForex: zone,
        niveisAdmiralAlinhados: coincidentes,
        scoreConfluencia: scoreFinal,
        forcaZona: forca,
        acaoSugerida,
        justificativa,
      });
    }
  }

  // Ordena pelos clusters de maior score
  return clusters.sort((a, b) => b.scoreConfluencia - a.scoreConfluencia);
}
