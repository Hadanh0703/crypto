import { MlAnomaly, TradingSignal } from './trading-signal.interface';

export interface ISignalsRepository {
  getActiveSignals(limit: number, ticker?: string): Promise<TradingSignal[]>;
  getMlAnomalies(limit: number, ticker?: string): Promise<MlAnomaly[]>;
}
