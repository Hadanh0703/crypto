# Crypto BigData Storage & Processing Platform

A production-style **Lambda Architecture** Big Data platform for ingesting, storing, processing, analyzing, and visualizing real-time cryptocurrency futures market data and unstructured crypto news at scale. Built with **NestJS**, **Apache Kafka**, **Apache Spark (Structured Streaming + Batch + MLlib)**, **MinIO (S3 Data Lake)**, **ClickHouse (OLAP Data Warehouse)**, **React + Lightweight Charts**, and **Kubernetes**.

---

## 1. Executive Overview

Financial cryptocurrency markets generate continuous, high-velocity time-series candlestick data alongside unstructured breaking news. This project solves the end-to-end Big Data storage and analytics lifecycle by combining:

- **Real-Time Ingestion & Buffering**: Distributed NestJS worker polling 300+ Binance Futures pairs (1-minute OHLCV) and CoinDesk crypto news into partitioned Apache Kafka topics.
- **Dual-Path Lambda Processing**:
  - **Speed Layer** (`processing-stream`): PySpark Structured Streaming micro-batches writing raw Parquet archives to MinIO and near-real-time parsed records to ClickHouse.
  - **Batch & ML Layer** (`processing-batch`): Scheduled PySpark batch jobs aggregating 1m candles into 5m OHLCV bars, computing financial technical indicators (`MA20`, `MA50`, `Bollinger Bands`, `RSI-14`), detecting rule-based `PUMP`/`DUMP` signals, and running **Spark MLlib KMeans clustering** to discover hidden market anomalies.
- **OLAP Serving & Executive Dashboard**: High-throughput NestJS REST API over ClickHouse serving a redesigned Left-Sidebar + Executive Split-Grid React dashboard with interactive TradingView `lightweight-charts`, live ML anomaly tables, and news-impact correlation.

---

## 2. Lambda Architecture & Component Breakdown

```mermaid
flowchart LR
    subgraph Sources["External Data Sources"]
        BIN["Binance Futures API<br/>(1m OHLCV Klines)"]
        NEWS["CoinDesk News API<br/>(Unstructured Articles + Sentiment)"]
    end

    subgraph Collection["1. Collection Layer"]
        ING["ingestion-collector<br/>(NestJS + Redis Checkpoints)"]
        KAFKA[("Apache Kafka<br/>klines-1m | news")]
    end

    subgraph SpeedLayer["2. Speed Layer"]
        STREAM["processing-stream<br/>(PySpark Structured Streaming)"]
    end

    subgraph Storage["3. Storage Layer"]
        MINIO[("MinIO Data Lake<br/>Raw Parquet<br/>topic/event_date/event_hour")]
        CH[("ClickHouse OLAP<br/>ReplacingMergeTree<br/>future_kline_1m/5m, news,<br/>kline_indicators, signals, ml_anomalies")]
    end

    subgraph BatchLayer["4. Batch & ML Layer"]
        BATCH["processing-batch<br/>kline_batch_job.py<br/>signal_batch_job.py<br/>ml_anomaly_job.py (Spark MLlib KMeans)"]
    end

    subgraph Serving["5. Serving & Presentation"]
        API["backend-api<br/>(NestJS REST API)"]
        UI["frontend-dashboard<br/>(React + Lightweight Charts)"]
    end

    BIN --> ING
    NEWS --> ING
    ING --> KAFKA
    KAFKA --> STREAM
    STREAM -->|"30s Micro-batch Parquet"| MINIO
    STREAM -->|"Near-RT JSONEachRow"| CH
    MINIO -->|"s3a://.../raw/kafka/*/*/*"| BATCH
    BATCH -->|"5m OHLCV, Indicators,<br/>Signals, ML Anomalies"| CH
    CH --> API
    API --> UI
```

| Layer | Directory | Technology Stack | Responsibility |
| :--- | :--- | :--- | :--- |
| **Collection** | `ingestion-collector/` | NestJS, Redis, KafkaJS | Polls Binance Futures 1m klines & CoinDesk news every 60s with Redis distributed locks & checkpoints; publishes JSON events to Kafka. |
| **Speed Layer** | `processing-stream/` | PySpark Structured Streaming, Hadoop S3A | Consumes Kafka topics in 30s micro-batches; archives raw Parquet partitioned by `topic/event_date/event_hour` to MinIO and sinks `future_kline_1m` & `news` to ClickHouse. |
| **Batch & ML Layer** | `processing-batch/` | PySpark SQL, PySpark MLlib, `clickhouse-connect` | Reads 3-level partitioned Parquet from MinIO; computes 5m OHLCV (`closeTime = openTime + 299999`), `MA20`, `MA50`, `Bollinger Bands`, `RSI-14`, rule-based signals, and KMeans ML anomalies. |
| **Serving / OLAP** | `backend-api/` | NestJS, `@clickhouse/client`, Swagger | Exposes REST endpoints (`/api/kline/*`, `/api/indicators`, `/api/signals/active`, `/api/signals/ml-anomalies`, `/api/overview/*`, `/api/news*`, `/api/news-impact/*`). |
| **Presentation** | `frontend-dashboard/` | React 19, Vite, Tailwind CSS, `lightweight-charts` | Left-sidebar executive dashboard with Unified Market Terminal (70/30 split-grid), ML Anomalies & Signals monitor, and News Sentiment Impact analytics. |
| **Infrastructure** | `infra-k8s/` | Kubernetes, Spark Operator, Prometheus, Grafana, Loki | StatefulSets for Kafka, Zookeeper, MinIO (`bitnamilegacy/minio`), ClickHouse, Redis; `SparkApplication` & `ScheduledSparkApplication` CRDs; full observability stack. |

---

## 3. Data Sources & Big Data Characteristics (3Vs)

### External APIs & Core Schemas
1. **Binance Futures Public API** (`https://fapi.binance.com/fapi/v2/ticker/price`, `/fapi/v1/klines`)
   - **Schema**: `ticker` (String), `openTime` (UInt64 ms), `closeTime` (UInt64 ms), `open`, `high`, `low`, `close`, `volume`, `quoteAssetVolume`, `takerBuyBaseAssetVolume`, `takerBuyQuoteAssetVolume` (`Decimal(38, 18)`), `numOfTrades` (`UInt32`).
2. **CoinDesk / Crypto News API** (`ingestion-collector/src/libs/coindesk`)
   - **Schema**: `id` (UInt64), `guid`, `url`, `publishedOn` (UInt64 sec), `title`, `subtitle`, `rawBody` (unstructured text), `authors`, `keywords`, `sentiment` (`positive`/`neutral`/`negative`), `sourceName`, `categories` (JSON array).

### Demonstrating the 3Vs & Real-World Data Challenges
- **Volume**: Continuous ingestion of 300+ perpetual futures tickers at 1-minute resolution yields **~432,000+ raw candles/day (~158M rows/year)** archived in Snappy-compressed Parquet on MinIO and stored in monthly-partitioned (`toYYYYMM`) columnar ClickHouse tables.
- **Velocity**: Sub-minute ingestion via Kafka (3 partitions/topic) feeding PySpark Structured Streaming with 30-second micro-batch triggers and fault-tolerant S3A checkpoints.
- **Variety**: Combines **structured financial time-series** (high-precision `Decimal(38, 18)` OHLCV streams) with **semi-structured/unstructured text** (news articles, HTML/raw bodies, keyword lists, category arrays, and sentiment labels).
- **Real-World Engineering Challenges Solved**:
  - *Duplicate & Late Events*: Handled via ClickHouse `ReplacingMergeTree(version)` + `FINAL` deduplication and Redis checkpoint locks.
  - *Schema Heterogeneity*: Unified JSON event envelopes (`Klines1mSynced`, `NewsSynced`) routed cleanly across MinIO partitions and ClickHouse tables.
  - *Missing Candles & Edge-Case Windows*: Batch jobs compute rolling lookback windows (100-candle lookback for Wilder's RSI) and only upsert the 3 most recent 5m candles to avoid boundary distortion.

---

## 4. Storage Requirements Estimation

Assuming **300 active Binance Futures pairs** (1m raw klines + 5m aggregated klines + indicators + signals + ~1,000 crypto news articles/day):

| Storage Layer | Table / Dataset | Est. Rows / Day | Avg. Raw Row Size | Compressed Size / Day | Est. / Month (30d) | Est. / Year (365d) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| **MinIO Data Lake (Parquet + Snappy)** | Raw Kafka `klines-1m` + `news` | ~433,000 | ~320 B (kline) / ~4 KB (news) | ~42 MB | ~1.26 GB | ~15.3 GB |
| **ClickHouse OLAP (LZ4 Columnar)** | `future_kline_1m` | 432,000 | ~160 B | ~20 MB | ~600 MB | ~7.3 GB |
| **ClickHouse OLAP (LZ4 Columnar)** | `future_kline_5m` | 86,400 | ~160 B | ~4.2 MB | ~126 MB | ~1.53 GB |
| **ClickHouse OLAP (LZ4 Columnar)** | `kline_indicators` | 86,400 | ~110 B | ~3.0 MB | ~90 MB | ~1.10 GB |
| **ClickHouse OLAP (LZ4 Columnar)** | `news` | 1,000 | ~4 KB | ~1.8 MB | ~54 MB | ~657 MB |
| **ClickHouse OLAP (LZ4 Columnar)** | `signals` + `ml_anomalies` | ~1,500 | ~140 B | ~0.1 MB | ~3 MB | ~37 MB |
| **Total Platform Footprint** | **MinIO + ClickHouse Combined** | **~1.04M records/day** | — | **~71.1 MB / day** | **~2.13 GB / mo** | **~25.9 GB / yr** |

*(With 3x replication in production Kubernetes clusters, budget ~80 GB/year total persistent volume capacity across MinIO and ClickHouse.)*

---

## 5. Analytics, Statistics & Machine Learning (Spark MLlib)

### Financial Technical Indicators (`processing-batch/kline_batch_job.py`)
- **Moving Averages**: `MA20` and `MA50` via PySpark SQL sliding `Window.rowsBetween(-19, 0)` and `rowsBetween(-49, 0)`.
- **Bollinger Bands (20, 2σ)**: `bb_upper = ma20 + 2 * stddev(close)` and `bb_lower = ma20 - 2 * stddev(close)`.
- **RSI-14 (Wilder's Smoothing)**: Custom PySpark UDF over a 100-candle lookback array for recursive exponential smoothing accuracy.
- **Volume Spike Flag**: Marks candles where `volume > 3 * avg_vol_prev_7`.
- **Higher Timeframes (`15m`, `1h`, `4h`, `1d`)**: Dynamically aggregated on-the-fly in ClickHouse SQL window functions (`backend-api/src/indicators`).

### Unsupervised Anomaly Detection (`processing-batch/ml_anomaly_job.py`)
To satisfy the Big Data ML requirement (*discovering hidden patterns beyond static thresholds*), we implemented a **PySpark MLlib KMeans Clustering Pipeline**:

1. **Feature Engineering**: Computes `price_change_pct = ((close - open) / open) * 100` and `volatility_pct = ((high - low) / open) * 100` alongside `volume`.
2. **MLlib Pipeline**: `VectorAssembler(["volume", "price_change_pct", "volatility_pct"])` → `StandardScaler(withMean=True, withStd=True)` → `KMeans(k=4, seed=42)`.
3. **Anomaly Scoring**: Computes Euclidean distance from each normalized candle to its assigned cluster centroid (`anomaly_score`). Candles exceeding `mean + 2.0 * stddev` are flagged as hidden market anomalies and stored in ClickHouse (`ml_anomalies`), then surfaced via `GET /api/signals/ml-anomalies` in the dashboard.

**Empirical Validation Results (77,187 Real 5m ClickHouse Candles):**
- **Cluster 0 (75,036 candles)**: Normal baseline trading (`avg_price_change_pct: +0.005%`, `avg_volatility: 0.28%`).
- **Cluster 1 (922 candles)**: High-volatility bullish surges (`avg_price_change_pct: +1.20%`, `avg_volatility: 2.11%`).
- **Cluster 2 (199 candles)**: Extreme volume-spike outliers (`avg_volume: 651M`, `avg_volatility: 2.42%`).
- **Cluster 3 (1,030 candles)**: High-volatility bearish selloffs (`avg_price_change_pct: -1.08%`, `avg_volatility: 1.94%`).
- **Detected Anomalies**: **1,233 anomalous candles** (threshold `2.7409`), surfacing extreme events such as `AKEUSDT` (-12.99% drop, 16.73% volatility, score `61.25`) and `PLAYUSDT` (+9.20% pump, score `33.29`).

---

## 6. 4-Member Team Roles & Git Workflow

| Team Member | Git Branch | Owned Directories | Core Responsibilities |
| :--- | :--- | :--- | :--- |
| **Member 1** | `feat/member1-ingestion-stream` | `ingestion-collector/`, `processing-stream/` | NestJS Binance/CoinDesk collectors, Kafka producers, PySpark Structured Streaming to MinIO Parquet & ClickHouse. |
| **Member 2** | `feat/member2-batch-ml` | `processing-batch/` | PySpark 1m→5m aggregation (`closeTime`), Technical Indicators (MA/BB/RSI), Rule-based Signals, and Spark MLlib KMeans Anomaly Detection. |
| **Member 3** | `feat/member3-infra-docs` | `infra-k8s/`, `docs/` | Kubernetes manifests (Kafka, ClickHouse, Bitnami MinIO, Spark Operator CRDs), Prometheus/Grafana/Loki monitoring, and architecture documentation. |
| **Member 4** | `feat/member4-api-dashboard` | `backend-api/`, `frontend-dashboard/` | NestJS ClickHouse OLAP REST API (including `/api/signals/ml-anomalies`) and Executive Left-Sidebar Split-Grid React + Lightweight Charts UI. |

---

## 7. Step-by-Step Setup & Execution Guide

### A. Local Development & Demo Execution (Docker + Node.js)

1. **Start ClickHouse OLAP Database**:
   ```powershell
   docker compose -f backend-api/docker-compose.yml up -d clickhouse
   ```

2. **Build & Run Spark Batch + MLlib Jobs (`processing-batch`)**:
   ```powershell
   docker build -t crypto-batch-job:local ./processing-batch

   # Run 5m Aggregation & Technical Indicators
   docker run --rm `
     -e MINIO_ENDPOINT=http://host.docker.internal:9002 `
     -e MINIO_ACCESS_KEY=development -e MINIO_SECRET_KEY=123456789 `
     -e RAW_OUTPUT_PATH=s3a://development/raw/kafka -e KAFKA_TOPIC_PREFIX=local `
     -e CLICKHOUSE_HOST=host.docker.internal -e CLICKHOUSE_HTTP_PORT=8123 `
     crypto-batch-job:local python kline_batch_job.py

   # Run Rule-Based Pump/Dump Signal Detection
   docker run --rm `
     -e CLICKHOUSE_HOST=host.docker.internal -e CLICKHOUSE_HTTP_PORT=8123 `
     crypto-batch-job:local python signal_batch_job.py

   # Run Spark MLlib KMeans Anomaly Detection
   docker run --rm `
     -e CLICKHOUSE_HOST=host.docker.internal -e CLICKHOUSE_HTTP_PORT=8123 `
     crypto-batch-job:local python ml_anomaly_job.py
   ```

3. **Start Backend Serving API (`USE_MOCK=false`)**:
   ```powershell
   cd backend-api
   npm install && npm run build
   $env:USE_MOCK="false"; $env:CLICKHOUSE_URL="http://localhost:8123"; $env:PORT="3000"
   node dist/main.js
   ```

4. **Start Executive Frontend Dashboard**:
   ```powershell
   cd frontend-dashboard
   npm install
   $env:VITE_USE_MOCK="false"; $env:VITE_API_BASE_URL="/api"
   npm run dev -- --host localhost --port 5173
   ```
   Open **http://localhost:5173/** in your browser.

5. **5-Second Pre-Defense Health Check**:
   ```powershell
   .\scripts\check_health.ps1
   ```

### B. Kubernetes Deployment (`infra-k8s/`)

```bash
# 1. Core namespaces, messaging (Kafka + Zookeeper), and storage (Redis, Bitnami MinIO, ClickHouse)
kubectl apply -f infra-k8s/kafka/
kubectl apply -f infra-k8s/app/001-namespace.yml
kubectl apply -f infra-k8s/app/002-redis.yml
kubectl apply -f infra-k8s/app/003-minio.yml
kubectl apply -f infra-k8s/app/004-clickhouse.yml

# 2. Apply cluster ConfigMaps/Secrets (minio-env, clickhouse-env, backend-api-env, processing-*-config)

# 3. Deploy Ingestion, Spark Operator Jobs (Speed + Batch), Serving API, and Dashboard
kubectl apply -f infra-k8s/app/005-ingestion-collector.yml
kubectl apply -f infra-k8s/spark/
kubectl apply -f infra-k8s/app/006-backend-api.yml
kubectl apply -f infra-k8s/app/007-frontend-dashboard.yml

# 4. Deploy Observability Stack (Prometheus, Grafana, Loki, Promtail, Exporters)
kubectl apply -f infra-k8s/monitor/
```
