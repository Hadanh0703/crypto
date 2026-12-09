export interface TradingSignal {
  id: string;
  ticker: string;
  type: 'PUMP' | 'DUMP' | 'VOLATILITY_SPIKE';
  confidence: number;
  detectedAt: Date;
  metadata: Record<string, unknown>;
}

export interface MlAnomaly {
  ticker: string;
  openTime: number;
  close: number;
  volume: number;
  price_change_pct: number;
  volatility_pct: number;
  cluster: number;
  anomaly_score: number;
}
