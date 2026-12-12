import { Injectable, Inject, Logger, InternalServerErrorException } from '@nestjs/common';
import type { ClickHouseClient } from '@clickhouse/client';
import { CLICKHOUSE_CLIENT } from '../../config/clickhouse.module';
import { IOverviewRepository } from '../interfaces/overview-repository.interface';
import { MarketSummary } from '../interfaces/market-summary.interface';
import { TopMover } from '../interfaces/top-mover.interface';
import { VolumeSpike } from '../interfaces/volume-spike.interface';

@Injectable()
export class ClickHouseOverviewRepository implements IOverviewRepository {
  private readonly logger = new Logger(ClickHouseOverviewRepository.name);

  constructor(
    @Inject(CLICKHOUSE_CLIENT)
    private readonly clickhouse: ClickHouseClient,
  ) {}

  async getMarketSummary(): Promise<MarketSummary> {
    try {
      const priceQuery = `
        SELECT
            ticker,
            argMax(close, openTime) AS price,
            argMin(close, openTime) AS pastPrice
        FROM future_kline_5m FINAL
        WHERE ticker IN ('BTCUSDT', 'ETHUSDT')
          AND openTime >= toUnixTimestamp(now() - INTERVAL 1 DAY) * 1000
        GROUP BY ticker
      `;

      const fallbackPriceQuery = `
        WITH per_ticker_latest AS (
          SELECT ticker, max(openTime) AS maxTime
          FROM future_kline_5m FINAL
          WHERE ticker IN ('BTCUSDT', 'ETHUSDT')
          GROUP BY ticker
        )
        SELECT
            a.ticker AS ticker,
            argMax(a.close, a.openTime) AS price,
            argMin(a.close, a.openTime) AS pastPrice
        FROM future_kline_5m AS a FINAL
        INNER JOIN per_ticker_latest AS l ON a.ticker = l.ticker
        WHERE a.openTime >= l.maxTime - 86400000
        GROUP BY a.ticker
      `;

      const sentimentQuery = `
        SELECT lower(sentiment) AS sentiment, count() AS count
        FROM news FINAL
        WHERE publishedOn >= toUnixTimestamp(now() - INTERVAL 1 DAY)
        GROUP BY sentiment
      `;

      const [priceResult, sentiments] = await Promise.all([
        this.clickhouse.query({ query: priceQuery, format: 'JSONEachRow' }),
        this.clickhouse
          .query({ query: sentimentQuery, format: 'JSONEachRow' })
          .then((res) => res.json<{ sentiment: string; count: string }>())
          .catch((err) => {
            this.logger.warn(`Sentiment query skipped: ${err instanceof Error ? err.message : String(err)}`);
            return [] as { sentiment: string; count: string }[];
          }),
      ]);

      let prices = await priceResult.json<{ ticker: string; price: string; pastPrice: string }>();

      // If live 24h window is missing BTC or ETH (e.g. local snapshot demo), fall back to latest stored 24h window
      const hasBtc = prices.some((r) => r.ticker === 'BTCUSDT');
      const hasEth = prices.some((r) => r.ticker === 'ETHUSDT');
      if (!hasBtc || !hasEth) {
        const fallbackResult = await this.clickhouse.query({
          query: fallbackPriceQuery,
          format: 'JSONEachRow',
        });
        const fallbackPrices = await fallbackResult.json<{
          ticker: string;
          price: string;
          pastPrice: string;
        }>();
        if (fallbackPrices.length > 0) {
          const merged = new Map<string, { ticker: string; price: string; pastPrice: string }>();
          for (const row of fallbackPrices) merged.set(row.ticker, row);
          for (const row of prices) merged.set(row.ticker, row);
          prices = Array.from(merged.values());
        }
      }

      const summary: MarketSummary = {
        btcPrice: '0',
        btcChange24h: '0',
        ethPrice: '0',
        ethChange24h: '0',
        generalSentiment: { positive: 0, neutral: 0, negative: 0 },
      };

      for (const row of prices) {
        const past = Number(row.pastPrice);
        const current = Number(row.price);
        const change = past > 0 ? ((current - past) / past) * 100 : 0;
        if (row.ticker === 'BTCUSDT') {
          summary.btcPrice = String(row.price);
          summary.btcChange24h = change.toFixed(2);
        } else if (row.ticker === 'ETHUSDT') {
          summary.ethPrice = String(row.price);
          summary.ethChange24h = change.toFixed(2);
        }
      }

      for (const row of sentiments) {
        if (row.sentiment === 'positive') summary.generalSentiment.positive = Number(row.count);
        if (row.sentiment === 'neutral') summary.generalSentiment.neutral = Number(row.count);
        if (row.sentiment === 'negative') summary.generalSentiment.negative = Number(row.count);
      }

      return summary;
    } catch (error) {
      this.logger.error('Failed to get market summary', error instanceof Error ? error.stack : error);
      throw new InternalServerErrorException('Failed to get market summary data');
    }
  }

  async getTopMovers(): Promise<TopMover[]> {
    try {
      const liveQuery = `
        SELECT
            ticker,
            argMax(close, openTime) AS lastPrice,
            argMin(close, openTime) AS pastPrice,
            ((argMax(close, openTime) - argMin(close, openTime)) / nullIf(argMin(close, openTime), 0)) * 100 AS priceChangePercent24h
        FROM future_kline_5m FINAL
        WHERE openTime >= toUnixTimestamp(now() - INTERVAL 1 DAY) * 1000
        GROUP BY ticker
        ORDER BY priceChangePercent24h DESC
      `;

      const fallbackQuery = `
        WITH per_ticker_latest AS (
          SELECT ticker, max(openTime) AS maxTime
          FROM future_kline_5m FINAL
          GROUP BY ticker
        )
        SELECT
            a.ticker AS ticker,
            argMax(a.close, a.openTime) AS lastPrice,
            argMin(a.close, a.openTime) AS pastPrice,
            ((argMax(a.close, a.openTime) - argMin(a.close, a.openTime)) / nullIf(argMin(a.close, a.openTime), 0)) * 100 AS priceChangePercent24h
        FROM future_kline_5m AS a FINAL
        INNER JOIN per_ticker_latest AS l ON a.ticker = l.ticker
        WHERE a.openTime >= l.maxTime - 86400000
        GROUP BY a.ticker
        ORDER BY priceChangePercent24h DESC
      `;

      let resultSet = await this.clickhouse.query({ query: liveQuery, format: 'JSONEachRow' });
      let rows = await resultSet.json<{ ticker: string; lastPrice: string; priceChangePercent24h: string | number }>();

      if (rows.length < 2) {
        resultSet = await this.clickhouse.query({ query: fallbackQuery, format: 'JSONEachRow' });
        rows = await resultSet.json<{ ticker: string; lastPrice: string; priceChangePercent24h: string | number }>();
      }

      if (rows.length === 0) return [];

      const gainers: TopMover[] = rows.slice(0, 5).map((r) => ({
        ticker: r.ticker,
        lastPrice: String(r.lastPrice),
        priceChangePercent24h: Number(r.priceChangePercent24h).toFixed(2),
        type: 'gainer' as const,
      }));

      const losers: TopMover[] = rows
        .slice(-5)
        .map((r) => ({
          ticker: r.ticker,
          lastPrice: String(r.lastPrice),
          priceChangePercent24h: Number(r.priceChangePercent24h).toFixed(2),
          type: 'loser' as const,
        }))
        .sort((a, b) => Number(a.priceChangePercent24h) - Number(b.priceChangePercent24h));

      return [...gainers, ...losers];
    } catch (error) {
      this.logger.error('Failed to get top movers', error instanceof Error ? error.stack : error);
      throw error;
    }
  }

  async getVolumeSpikes(threshold: number, limit: number): Promise<VolumeSpike[]> {
    try {
      const liveQuery = `
        SELECT
            ticker,
            sumIf(volume, openTime >= toUnixTimestamp(now() - INTERVAL 1 DAY) * 1000) AS lastVolume24h,
            sumIf(volume, openTime >= toUnixTimestamp(now() - INTERVAL 7 DAY) * 1000 AND openTime < toUnixTimestamp(now() - INTERVAL 1 DAY) * 1000) / 7 AS averageVolume7d
        FROM future_kline_5m FINAL
        WHERE openTime >= toUnixTimestamp(now() - INTERVAL 7 DAY) * 1000
        GROUP BY ticker
        HAVING averageVolume7d > 0 AND (lastVolume24h / nullIf(averageVolume7d, 0)) > {threshold:Float64}
        ORDER BY (lastVolume24h / nullIf(averageVolume7d, 0)) DESC
        LIMIT {limit:UInt32}
      `;

      const fallbackQuery = `
        WITH latest AS (
          SELECT max(openTime) AS maxTime FROM future_kline_5m FINAL
        )
        SELECT
            ticker,
            sumIf(volume, openTime >= (SELECT maxTime FROM latest) - 86400000) AS lastVolume24h,
            sumIf(volume, openTime >= (SELECT maxTime FROM latest) - 604800000 AND openTime < (SELECT maxTime FROM latest) - 86400000) / 7 AS averageVolume7d
        FROM future_kline_5m FINAL
        WHERE openTime >= (SELECT maxTime FROM latest) - 604800000
        GROUP BY ticker
        HAVING averageVolume7d > 0 AND (lastVolume24h / nullIf(averageVolume7d, 0)) > {threshold:Float64}
        ORDER BY (lastVolume24h / nullIf(averageVolume7d, 0)) DESC
        LIMIT {limit:UInt32}
      `;

      let resultSet = await this.clickhouse.query({
        query: liveQuery,
        query_params: { threshold, limit },
        format: 'JSONEachRow',
      });
      let rows = await resultSet.json<{ ticker: string; lastVolume24h: string | number; averageVolume7d: string | number }>();

      if (rows.length === 0) {
        resultSet = await this.clickhouse.query({
          query: fallbackQuery,
          query_params: { threshold, limit },
          format: 'JSONEachRow',
        });
        rows = await resultSet.json<{ ticker: string; lastVolume24h: string | number; averageVolume7d: string | number }>();
      }

      return rows.map((r) => ({
        ticker: r.ticker,
        lastVolume24h: Number(r.lastVolume24h).toFixed(2),
        averageVolume7d: Number(r.averageVolume7d).toFixed(2),
        spikeRatio: (Number(r.lastVolume24h) / Number(r.averageVolume7d)).toFixed(2),
      }));
    } catch (error) {
      this.logger.error('Failed to get volume spikes', error instanceof Error ? error.stack : error);
      throw error;
    }
  }
}
