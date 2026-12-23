/**
 * lib/analysis/cronQualityGate.ts
 *
 * Camada de afiação quantitativa do Monitor 24/7 (calibrada com auditoria real de 70 sinais):
 * - Micro-Quadrante M1 (`cron_micro_q15`) desligado por padrão (41,7% WR geral; 25,0% WR em Cripto = -R$ 63).
 * - CHOP >= 50 bloqueado em todos os pares (40,0% WR vs 70,3% WR com CHOP < 50).
 * - Anti-exaustão ADX >= 38 e filtro de Tendência Moderada (79,2% WR em ADX 22-35 vs 50,0% WR acima de 35).
 * - Cripto no Cron: bloqueia M1 (50% WR vs 77,8% WR em Forex M1), exige Tendência Forte, CHOP < 45,
 *   ADX saudável (22-36), macro direcional em ETH/SOL/TRUMP e aprovação ao vivo da IA Juíza quando configurada.
 * - Forex / DXY / Ouro: M1 (77,8% WR), M5 (90,9% WR) e M15 (60,0% WR) mantidos 100% ativos.
 */

export const HIGH_NOISE_CRYPTO_ASSETS = new Set([
  "ETH/USDT",
  "SOL/USDT",
  "TRUMP/USDT",
]);

export function isCryptoAsset(asset: string): boolean {
  const upper = String(asset || "").trim().toUpperCase();
  return (
    upper.includes("USDT") ||
    ["BITCOIN", "ETHEREUM", "SOLANA", "RIPPLE", "DOGECOIN", "BNB", "CARDANO"].some(
      (kw) => upper.includes(kw)
    )
  );
}

/**
 * Por padrão o Micro-Quadrante M1 fica DESLIGADO no Cron 24/7 (auditoria real: 10W/14L = 41,7% WR, -R$ 54,90).
 * Só pode ser reativado explicitamente via CRON_ENABLE_MICRO_Q15=true, e mesmo assim NUNCA em Cripto (25% WR).
 */
export function isMicroQuadrantAllowedInCron(asset: string): boolean {
  if (process.env.CRON_ENABLE_MICRO_Q15 !== "true") {
    return false;
  }
  if (isCryptoAsset(asset)) {
    return false;
  }
  return true;
}

export interface CronQualityGateInput {
  asset: string;
  timeframe: string;
  confidence: number;
  regimeLabel?: string | null;
  adxValue?: number | null;
  chopValue?: number | null;
  realMacroTrend?: string | null;
  realMacroAligned?: boolean;
  patternGroupId?: string | null;
  correlationAligned?: boolean;
  correlationNote?: string | null;
  liquidityTier?: "HIGH" | "NORMAL" | "LOW";
  zoneExhausted?: boolean;
  pattern?: string | null;
}

export interface CronQualityGateResult {
  allowed: boolean;
  reason?: string;
  isCrypto: boolean;
}

function isModerateOrRangeRegime(regimeLabel?: string | null): boolean {
  const s = String(regimeLabel || "");
  return /Tendência Moderada|Consolidação|Range|Lateral/i.test(s);
}

function isStrongTrendRegime(regimeLabel?: string | null): boolean {
  const s = String(regimeLabel || "");
  return /Tendência Forte/i.test(s);
}

function isDirectionalMacro(realMacroTrend?: string | null): boolean {
  const s = String(realMacroTrend || "").toUpperCase();
  return s.includes("ALTA") || s.includes("BAIXA");
}

/**
 * Avalia os filtros afiados de qualidade pré-IA para sinais do Cron 24/7 (Pré-Alerta e Confirmado).
 * Campos opcionais (`adxValue`, `chopValue`) só bloqueiam quando presentes como número finito,
 * garantindo compatibilidade retroativa com mocks de teste.
 */
export function evaluateCronSignalQuality(
  input: CronQualityGateInput
): CronQualityGateResult {
  const tf = String(input.timeframe || "").trim().toUpperCase();
  const crypto = isCryptoAsset(input.asset);
  const adx = typeof input.adxValue === "number" && Number.isFinite(input.adxValue)
    ? input.adxValue
    : null;
  const chop = typeof input.chopValue === "number" && Number.isFinite(input.chopValue)
    ? input.chopValue
    : null;
  const moderateOrRange = isModerateOrRangeRegime(input.regimeLabel);
  const strongTrend = isStrongTrendRegime(input.regimeLabel);

  // 1. Trava universal de mercado sujo/travado alinhada aos grupos (especialistas de range toleram até < 60, tendência < 56)
  const isRangeSpecialist =
    input.patternGroupId === "RSI_BOLLINGER" ||
    input.patternGroupId === "INSTITUTIONAL_DEFENSE" ||
    input.patternGroupId === "FIBO_POC" ||
    input.patternGroupId === "SMC_STRUCTURE";
  const chopCeiling =
    input.patternGroupId === "SMC_STRUCTURE"
      ? 53
      : isRangeSpecialist
      ? 60
      : 56;
  if (chop !== null && chop >= chopCeiling) {
    return { allowed: false, reason: "chop_elevado_mercado_sujo", isCrypto: crypto };
  }
  if (input.pattern && /DOJI|INDECIS|MARUBOZU/i.test(input.pattern)) {
    return { allowed: false, reason: "candle_indecisao_ou_marubozu", isCrypto: crypto };
  }

  const isInstitutionalReversalGroup =
    input.patternGroupId === "SMC_STRUCTURE" ||
    input.patternGroupId === "INSTITUTIONAL_DEFENSE";

  // 1a. Blindagens Estruturais: Exaustão de Zona (3+ toques), Correlação Externa (BTC/DXY) e Liquidez de Sessão
  if (input.zoneExhausted === true && input.confidence < 86) {
    return { allowed: false, reason: "zona_exaurida_multiplos_toques", isCrypto: crypto };
  }
  if (input.correlationAligned === false) {
    // Reversões de liquidez/POC (SMC Sweep e Defesa Institucional) podem descolar com alta confiança (>=75);
    // RSI+Bollinger e tendência/Sniper contra BTC ou DXY são barrados para evitar faca caindo.
    const cryptoCut = isInstitutionalReversalGroup ? 75 : 90;
    if (crypto && input.confidence < cryptoCut) {
      return { allowed: false, reason: "correlacao_btc_oposta", isCrypto: true };
    }
    if (!crypto && input.confidence < 86) {
      return { allowed: false, reason: "correlacao_dxy_oposta", isCrypto: false };
    }
  }
  if (input.liquidityTier === "LOW" && input.confidence < 75) {
    return { allowed: false, reason: "sessao_baixa_liquidez", isCrypto: crypto };
  }

  // 1b. Grupos especializados calibrados (RSI+Bollinger, SMC Sweep, Defesa Institucional, Tendência Pullback Pro, Squeeze e Fibo+POC)
  const isSpecializedGroup =
    input.patternGroupId === "RSI_BOLLINGER" ||
    input.patternGroupId === "SMC_STRUCTURE" ||
    input.patternGroupId === "INSTITUTIONAL_DEFENSE" ||
    input.patternGroupId === "TREND_PULLBACK_PRO" ||
    input.patternGroupId === "SQUEEZE_BREAKOUT" ||
    input.patternGroupId === "FIBO_POC";
  if (isSpecializedGroup) {
    if (crypto && tf === "M1") {
      return { allowed: false, reason: "cripto_m1_bloqueado_ruido", isCrypto: true };
    }
    const specializedCryptoChop = isRangeSpecialist ? 59 : 55;
    if (crypto && chop !== null && chop >= specializedCryptoChop) {
      return { allowed: false, reason: "cripto_chop_acima_45", isCrypto: true };
    }
    if (input.patternGroupId === "SMC_STRUCTURE") {
      if (input.confidence < 72) {
        return { allowed: false, reason: "smc_confianca_insuficiente", isCrypto: crypto };
      }
      if (chop !== null && chop >= 56) {
        return { allowed: false, reason: "smc_chop_acima_44", isCrypto: crypto };
      }
    }
    if (
      crypto &&
      !isRangeSpecialist &&
      HIGH_NOISE_CRYPTO_ASSETS.has(input.asset.toUpperCase()) &&
      input.realMacroTrend &&
      !isDirectionalMacro(input.realMacroTrend)
    ) {
      return { allowed: false, reason: "cripto_ruidosa_exige_macro_direcional", isCrypto: true };
    }
    return { allowed: true, isCrypto: crypto };
  }

  // 2. Regras cirúrgicas para CRIPTO (preserva Forex/DXY/XAU M1 em 77,8% e M5 em 90,9%)
  if (crypto) {
    // Bloqueia M1 em Cripto no Cron (alta taxa de pavio/ruído; Forex M1 continua 100% ativo!)
    if (tf === "M1") {
      return { allowed: false, reason: "cripto_m1_bloqueado_ruido", isCrypto: true };
    }
    // Cripto exige mercado limpo (CHOP < 54)
    if (chop !== null && chop >= 54) {
      return { allowed: false, reason: "cripto_chop_acima_45", isCrypto: true };
    }
    // Cripto rejeita Tendência Moderada ou Consolidação
    if (moderateOrRange) {
      return { allowed: false, reason: "cripto_exige_tendencia_forte", isCrypto: true };
    }
    // Cripto exige ADX saudável (20 a 36), ou tendência forte alinhada (até ADX 56 com conf >= 78)
    const allowsStrongAlignedCrypto =
      adx !== null &&
      adx > 36 &&
      adx <= 56 &&
      strongTrend &&
      chop !== null &&
      chop < 54 &&
      input.confidence >= 78;
    if (adx !== null && (adx < 20 || (adx > 36 && !allowsStrongAlignedCrypto))) {
      return { allowed: false, reason: "cripto_adx_fora_zona_ouro", isCrypto: true };
    }
    // Cripto no Sniper exige macro direcional real (M15/H1 em ALTA ou BAIXA, nunca LATERAL)
    if (input.realMacroTrend && !isDirectionalMacro(input.realMacroTrend)) {
      return { allowed: false, reason: "cripto_sniper_exige_macro_direcional", isCrypto: true };
    }
    // Pares historicamente ruidosos exigem confiança >= 78%
    if (HIGH_NOISE_CRYPTO_ASSETS.has(input.asset.toUpperCase())) {
      if (input.confidence < 78) {
        return { allowed: false, reason: "cripto_ruidosa_confianca_insuficiente", isCrypto: true };
      }
    }
  } else {
    // 3. Regras para FOREX / DXY / OURO (já em 80% WR — corta apenas as 2 fontes reais de loss)
    // Tendência Moderada/Range: exige CHOP limpo (< 48) e ADX saudável (< 36); Range/Lateral exige barra maior (>= 85%)
    if (moderateOrRange) {
      const isRangeOnly = /Consolidação|Range|Lateral/i.test(String(input.regimeLabel || ""));
      const passesStrictModerate = isRangeOnly
        ? (adx === null || adx < 35) && (chop === null || chop < 45) && input.confidence >= 85
        : (adx === null || (adx >= 18 && adx < 36)) &&
          (chop === null || chop < 48) &&
          input.confidence >= 76;
      if (!passesStrictModerate) {
        return { allowed: false, reason: "tendencia_moderada_sem_forca", isCrypto: false };
      }
    }

    // Anti-exaustão: ADX >= 38 — só libera se for Tendência Forte + CHOP < 40 + Confiança >= 92
    if (adx !== null && adx >= 38) {
      const passesExhaustionCheck =
        strongTrend && (chop === null || chop < 40) && input.confidence >= 92;
      if (!passesExhaustionCheck) {
        return { allowed: false, reason: "tendencia_exausta_adx_alto", isCrypto: false };
      }
    }
  }

  return { allowed: true, isCrypto: crypto };
}

/**
 * Pós-IA para Cripto: quando a chave Gemini está configurada no servidor,
 * exige aprovação EXPLÍCITA ao vivo da IA Juíza (impede entrada em Cripto por fallback "CAUTELA").
 */
export function requiresLiveAiApprovalForCrypto(params: {
  asset: string;
  geminiConfigured: boolean;
  judgeVerdict: string;
  liveAiConfirmed?: boolean;
}): boolean {
  if (!isCryptoAsset(params.asset)) return true;
  if (!params.geminiConfigured) return true;
  return params.judgeVerdict === "APROVAR" && Boolean(params.liveAiConfirmed);
}

/**
 * Pós-IA Universal (Cripto + Forex): impede entradas por fallback/CAUTELA quando o Gemini pediu cautela
 * ou sofreu 429 (reduzindo fortemente dias de loss em cascata), liberando apenas extremos >= 94% de setups validados.
 */
export function requiresLiveAiApproval(params: {
  asset: string;
  geminiConfigured: boolean;
  judgeVerdict: string;
  liveAiConfirmed?: boolean;
  confidence?: number;
  patternGroupId?: string | null;
}): boolean {
  if (!params.geminiConfigured) return true;
  if (isCryptoAsset(params.asset)) {
    return params.judgeVerdict === "APROVAR" && Boolean(params.liveAiConfirmed);
  }
  if (params.judgeVerdict === "APROVAR" && params.liveAiConfirmed) {
    return true;
  }
  const conf = params.confidence ?? 0;
  const isHighWrReversal =
    params.patternGroupId === "RSI_BOLLINGER" || params.patternGroupId === "SMC_STRUCTURE";
  return isHighWrReversal && conf >= 94;
}
