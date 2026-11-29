export type Signal = {
  id: string;
  ticker: string;
  type: string;
  confidence: number | null;
  detectedAt: string | null;
  detectedAtMs: number | null;
  metadata: Record<string, unknown>;
};

export type RawSignal = {
  id?: string | number | null;
  ticker?: string | null;
  symbol?: string | null;
  type?: string | null;
  signalType?: string | null;
  confidence?: string | number | null;
  detectedAt?: string | number | null;
  timestamp?: string | number | null;
  createdAt?: string | number | null;
  openTime?: string | number | null;
  metadata?: Record<string, unknown> | null;
};

export type MlAnomaly = {
  ticker: string;
  openTime: number;
  close: number;
  volume: number;
  price_change_pct: number;
  volatility_pct: number;
  cluster: number;
  anomaly_score: number;
};

export type RawMlAnomaly = {
  ticker?: string | null;
  openTime?: string | number | null;
  close?: string | number | null;
  volume?: string | number | null;
  price_change_pct?: string | number | null;
  volatility_pct?: string | number | null;
  cluster?: string | number | null;
  anomaly_score?: string | number | null;
};
