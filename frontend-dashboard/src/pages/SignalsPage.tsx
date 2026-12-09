import { ArrowUpRight, Cpu, RefreshCw, TrendingDown, TrendingUp, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { VolumeSpikeList } from '../components/overview/VolumeSpikeList';
import { overviewApi } from '../services/overviewApi';
import { signalsApi } from '../services/signalsApi';
import type { VolumeSpike } from '../types/overview';
import type { MlAnomaly, Signal } from '../types/signal';
import { formatMsDate } from '../utils/format';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

function signalBadgeClass(type?: string | null) {
  const normalized = type?.toLowerCase() ?? '';
  if (normalized.includes('pump') || normalized.includes('buy')) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (normalized.includes('dump') || normalized.includes('sell')) return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-purple-50 text-purple-700 border-purple-200';
}

function clusterBadgeClass(cluster: number) {
  switch (cluster) {
    case 1:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 2:
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 3:
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-purple-50 text-purple-700 border-purple-200';
  }
}

function formatCompactVolume(vol: number): string {
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(2)}K`;
  return vol.toFixed(2);
}

export function SignalsPage() {
  const [searchParams] = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [tickerFilter, setTickerFilter] = useState<string>('');
  const [signals, setSignals] = useState<{ data: Signal[]; loading: boolean; error?: string }>({
    data: [],
    loading: true,
  });
  const [anomalies, setAnomalies] = useState<{ data: MlAnomaly[]; loading: boolean; error?: string }>({
    data: [],
    loading: true,
  });
  const [spikes, setSpikes] = useState<{ data: VolumeSpike[]; loading: boolean; error?: string }>({
    data: [],
    loading: true,
  });

  const activeSymbol = searchParams.get('symbol') ?? '';

  useEffect(() => {
    let mounted = true;
    setSignals((current) => ({ ...current, loading: true, error: undefined }));
    setAnomalies((current) => ({ ...current, loading: true, error: undefined }));
    setSpikes((current) => ({ ...current, loading: true, error: undefined }));

    Promise.allSettled([
      signalsApi.getActiveSignals(50),
      signalsApi.getMlAnomalies(30),
      overviewApi.getVolumeSpikes(2, 12),
    ]).then(([signalsRes, anomaliesRes, spikesRes]) => {
      if (!mounted) return;
      setSignals(
        signalsRes.status === 'fulfilled'
          ? { data: signalsRes.value, loading: false }
          : { data: [], loading: false, error: errorMessage(signalsRes.reason) },
      );
      setAnomalies(
        anomaliesRes.status === 'fulfilled'
          ? { data: anomaliesRes.value, loading: false }
          : { data: [], loading: false, error: errorMessage(anomaliesRes.reason) },
      );
      setSpikes(
        spikesRes.status === 'fulfilled'
          ? { data: spikesRes.value, loading: false }
          : { data: [], loading: false, error: errorMessage(spikesRes.reason) },
      );
    });

    return () => {
      mounted = false;
    };
  }, [refreshKey]);

  const filteredSignals = useMemo(() => {
    const query = tickerFilter.trim().toUpperCase();
    if (!query) return signals.data;
    return signals.data.filter((s) => s.ticker.toUpperCase().includes(query));
  }, [signals.data, tickerFilter]);

  const filteredAnomalies = useMemo(() => {
    const query = tickerFilter.trim().toUpperCase();
    if (!query) return anomalies.data;
    return anomalies.data.filter((a) => a.ticker.toUpperCase().includes(query));
  }, [anomalies.data, tickerFilter]);

  const stats = useMemo(() => {
    let pumps = 0;
    let dumps = 0;
    signals.data.forEach((s) => {
      const t = s.type.toUpperCase();
      if (t.includes('PUMP') || t.includes('BUY')) pumps += 1;
      if (t.includes('DUMP') || t.includes('SELL')) dumps += 1;
    });
    return { total: signals.data.length, pumps, dumps, mlCount: anomalies.data.length };
  }, [signals.data, anomalies.data]);

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Intelligence</p>
          <h2 className="mt-1.5 text-2xl font-bold text-slate-950">ML Anomalies &amp; Signals</h2>
          <p className="mt-1 text-sm text-slate-500">
            Spark Batch rule-based Pump/Dump signals, Spark MLlib KMeans clustering anomalies, and 24h volume spike radar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={tickerFilter}
            onChange={(event) => setTickerFilter(event.target.value)}
            placeholder={activeSymbol ? `Filter ticker (e.g. ${activeSymbol})` : 'Filter ticker...'}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600"
          />
          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 text-sm font-bold text-blue-700 transition hover:bg-blue-100"
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </section>

      {/* Summary KPI Strip */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Active Signals</span>
            <Zap size={16} className="text-blue-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-950">{stats.total}</p>
          <p className="mt-1 text-xs text-slate-500">ClickHouse `signals` feed</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Pump Alerts</span>
            <TrendingUp size={16} className="text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">{stats.pumps}</p>
          <p className="mt-1 text-xs text-slate-500">High-volume upward surges</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-500">
            <span>Dump Alerts</span>
            <TrendingDown size={16} className="text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{stats.dumps}</p>
          <p className="mt-1 text-xs text-slate-500">High-volume downward drops</p>
        </div>

        <div className="rounded-lg border border-purple-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-xs font-bold uppercase text-purple-700">
            <span>MLlib KMeans Anomalies</span>
            <Cpu size={16} className="text-purple-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-purple-700">{stats.mlCount}</p>
          <p className="mt-1 text-xs text-slate-500">KMeans (k=4) · Euclidean &gt; μ + 2σ</p>
        </div>
      </section>

      {/* Dedicated Spark MLlib KMeans Anomalies Table */}
      <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Cpu size={18} className="text-purple-600" aria-hidden="true" />
            <div>
              <h3 className="text-base font-bold text-slate-950">Spark MLlib KMeans Anomalies</h3>
              <p className="text-xs text-slate-500">
                Top outlier candles ranked by Euclidean distance from standardized KMeans cluster centroids (`ml_anomalies`).
              </p>
            </div>
          </div>
          <span className="rounded-full border border-purple-200 bg-purple-50 px-3 py-1 text-xs font-bold text-purple-700">
            Showing {filteredAnomalies.length} Anomalies
          </span>
        </div>

        {anomalies.loading ? (
          <div className="p-6 text-sm text-slate-500">Loading Spark MLlib KMeans anomalies...</div>
        ) : anomalies.error ? (
          <div className="p-6 text-sm text-amber-700">ML anomalies unavailable: {anomalies.error}</div>
        ) : filteredAnomalies.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
            No MLlib anomalies found yet. Run `processing-batch/ml_anomaly_job.py` to populate ClickHouse `ml_anomalies`.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ticker</th>
                  <th className="px-4 py-3">Open Time</th>
                  <th className="px-4 py-3 text-right">Close</th>
                  <th className="px-4 py-3 text-right">Volume</th>
                  <th className="px-4 py-3 text-right">Price Δ%</th>
                  <th className="px-4 py-3 text-right">Volatility %</th>
                  <th className="px-4 py-3 text-center">Cluster</th>
                  <th className="px-4 py-3 text-right">Anomaly Score</th>
                  <th className="px-4 py-3 text-right">Terminal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAnomalies.map((item) => {
                  const isPositive = item.price_change_pct >= 0;
                  return (
                    <tr key={`${item.ticker}-${item.openTime}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-bold text-slate-950">{item.ticker}</td>
                      <td className="px-4 py-3 text-xs text-slate-500">{formatMsDate(item.openTime)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-800">
                        ${item.close < 1 ? item.close.toPrecision(4) : item.close.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-slate-700">
                        {formatCompactVolume(item.volume)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-bold ${
                          isPositive ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {isPositive ? '+' : ''}
                        {item.price_change_pct.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-amber-700">
                        {item.volatility_pct.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${clusterBadgeClass(item.cluster)}`}
                        >
                          C{item.cluster}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="rounded-md bg-purple-50 px-2 py-0.5 text-xs font-extrabold text-purple-700">
                          {item.anomaly_score.toFixed(2)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/chart?symbol=${item.ticker}`}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100"
                        >
                          Inspect
                          <ArrowUpRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Split Grid: Rule-Based Signals Feed + Volume Spikes */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="rounded-lg border border-slate-200 bg-white shadow-sm xl:col-span-8">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-base font-bold text-slate-950">Rule-Based Signals Feed</h3>
          </div>

          {signals.loading ? (
            <div className="p-6 text-sm text-slate-500">Loading active signals...</div>
          ) : signals.error ? (
            <div className="p-6 text-sm text-red-700">Failed to load signals: {signals.error}</div>
          ) : filteredSignals.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No matching signals found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Ticker</th>
                    <th className="px-5 py-3">Signal</th>
                    <th className="px-5 py-3">Price</th>
                    <th className="px-5 py-3">Reason</th>
                    <th className="px-5 py-3">Detected At</th>
                    <th className="px-5 py-3 text-right">Terminal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSignals.map((signal) => {
                    const price =
                      typeof signal.metadata?.price === 'number' || typeof signal.metadata?.price === 'string'
                        ? Number(signal.metadata.price)
                        : null;
                    const reason = typeof signal.metadata?.reason === 'string' ? signal.metadata.reason : '-';

                    return (
                      <tr key={signal.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3.5 font-bold text-slate-950">{signal.ticker}</td>
                        <td className="px-5 py-3.5">
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${signalBadgeClass(signal.type)}`}
                          >
                            {signal.type}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 font-semibold text-slate-700">
                          {price !== null && Number.isFinite(price) ? `$${price.toLocaleString()}` : '-'}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">{reason}</td>
                        <td className="px-5 py-3.5 text-xs text-slate-500">{formatMsDate(signal.detectedAtMs)}</td>
                        <td className="px-5 py-3.5 text-right">
                          <Link
                            to={`/chart?symbol=${signal.ticker}`}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100"
                          >
                            Inspect
                            <ArrowUpRight size={13} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="xl:col-span-4">
          <VolumeSpikeList spikes={spikes.data} loading={spikes.loading} error={spikes.error} />
        </div>
      </div>
    </div>
  );
}
