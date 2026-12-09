import { Injectable } from '@nestjs/common';
import { ISignalsRepository } from '../interfaces/signals-repository.interface';
import { MlAnomaly, TradingSignal } from '../interfaces/trading-signal.interface';

@Injectable()
export class MockSignalsRepository implements ISignalsRepository {
  async getActiveSignals(limit: number): Promise<TradingSignal[]> {
    const mockData: TradingSignal[] = [
      {
        id: 'sig-1',
        ticker: 'BTCUSDT',
        type: 'PUMP',
        confidence: 0.85,
        detectedAt: new Date(Date.now() - 1000 * 60 * 2), // 2 mins ago
        metadata: {
          triggerPrice: '65400.00',
          volumeRatio: 3.5,
          source: 'Spark Streaming',
        },
      },
      {
        id: 'sig-2',
        ticker: 'ETHUSDT',
        type: 'VOLATILITY_SPIKE',
        confidence: 0.72,
        detectedAt: new Date(Date.now() - 1000 * 60 * 5), // 5 mins ago
        metadata: {
          triggerPrice: '3450.00',
          historicalVolatility: 0.05,
          currentVolatility: 0.15,
        },
      },
      {
        id: 'sig-3',
        ticker: 'SOLUSDT',
        type: 'DUMP',
        confidence: 0.91,
        detectedAt: new Date(Date.now() - 1000 * 60 * 10), // 10 mins ago
        metadata: {
          triggerPrice: '142.50',
          sellPressureIndex: 8.2,
          newsSentimentImpact: -0.6,
        },
      },
    ];

    return mockData.slice(0, limit);
  }

  async getMlAnomalies(limit: number, ticker?: string): Promise<MlAnomaly[]> {
    const now = Date.now();
    const mockAnomalies: MlAnomaly[] = [
      {
        ticker: 'BTCUSDT',
        openTime: now - 1000 * 60 * 15,
        close: 65420.5,
        volume: 1420.8,
        price_change_pct: 3.42,
        volatility_pct: 4.85,
        cluster: 1,
        anomaly_score: 14.28,
      },
      {
        ticker: 'SOLUSDT',
        openTime: now - 1000 * 60 * 30,
        close: 141.2,
        volume: 892400,
        price_change_pct: -4.15,
        volatility_pct: 5.62,
        cluster: 3,
        anomaly_score: 18.64,
      },
    ];

    const filtered = ticker
      ? mockAnomalies.filter((item) => item.ticker === ticker)
      : mockAnomalies;
    return filtered.slice(0, limit);
  }
}
