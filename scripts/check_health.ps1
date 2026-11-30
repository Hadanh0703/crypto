<#
.SYNOPSIS
    5-second Pre-Defense Health Check for Crypto BigData Lambda Pipeline.
.DESCRIPTION
    Verifies Docker containers (ClickHouse/MinIO), ClickHouse table row counts
    (future_kline_5m, kline_indicators, signals, ml_anomalies), and live Backend API endpoints.
#>

param(
    [string]$ClickHouseUrl = "http://localhost:8123",
    [string]$ApiBaseUrl = "http://localhost:3000/api",
    [string]$FrontendUrl = "http://localhost:5173"
)

$ErrorActionPreference = "SilentlyContinue"

function Write-Check {
    param([string]$Label, [string]$Status, [string]$Detail)
    $color = switch ($Status) {
        "PASS" { "Green" }
        "WARN" { "Yellow" }
        default { "Red" }
    }
    Write-Host ("[{0,-4}] {1,-34} {2}" -f $Status, $Label, $Detail) -ForegroundColor $color
}

Write-Host "`n================================================================" -ForegroundColor Cyan
Write-Host "  Crypto BigData Pipeline - Pre-Defense Health Check" -ForegroundColor Cyan
Write-Host "================================================================`n" -ForegroundColor Cyan

# 1. Docker Containers
Write-Host "--- 1. Docker Infrastructure ---" -ForegroundColor White
$dockerOutput = docker ps --format "{{.Names}}|{{.Status}}|{{.Ports}}" 2>$null
if ($LASTEXITCODE -eq 0 -and $dockerOutput) {
    $chContainer = $dockerOutput | Where-Object { $_ -match "clickhouse" }
    if ($chContainer) {
        Write-Check "ClickHouse Container" "PASS" ($chContainer -join "; ")
    } else {
        Write-Check "ClickHouse Container" "FAIL" "Not running. Start via: docker compose -f backend-api/docker-compose.yml up -d clickhouse"
    }

    $minioContainer = $dockerOutput | Where-Object { $_ -match "minio" }
    if ($minioContainer) {
        Write-Check "MinIO Container" "PASS" ($minioContainer -join "; ")
    } else {
        Write-Check "MinIO Container" "WARN" "Not running locally (optional if using K8s MinIO or Binance fallback)"
    }
} else {
    Write-Check "Docker Daemon" "FAIL" "Docker is not reachable or no containers running"
}

# 2. ClickHouse Connectivity & Table Row Counts
Write-Host "`n--- 2. ClickHouse OLAP Tables ($ClickHouseUrl) ---" -ForegroundColor White
try {
    $ping = Invoke-RestMethod -Uri "$ClickHouseUrl/ping" -TimeoutSec 3
    if ($ping -match "Ok") {
        Write-Check "ClickHouse HTTP Ping" "PASS" "Healthy ($ClickHouseUrl)"
    } else {
        Write-Check "ClickHouse HTTP Ping" "WARN" "Unexpected response: $ping"
    }

    foreach ($table in @("future_kline_5m", "kline_indicators", "signals", "ml_anomalies")) {
        try {
            $q = [uri]::EscapeDataString("SELECT count() FROM $table")
            $count = (Invoke-RestMethod -Uri "$ClickHouseUrl/?query=$q" -TimeoutSec 3).ToString().Trim()
            if ([int64]$count -gt 0) {
                Write-Check "Table: $table" "PASS" "$count rows"
            } else {
                Write-Check "Table: $table" "WARN" "0 rows (run processing-batch jobs to populate)"
            }
        } catch {
            Write-Check "Table: $table" "WARN" "Table does not exist yet"
        }
    }
} catch {
    Write-Check "ClickHouse HTTP Ping" "FAIL" "Unreachable at $ClickHouseUrl"
}

# 3. Backend API Endpoints
Write-Host "`n--- 3. Backend Serving API ($ApiBaseUrl) ---" -ForegroundColor White
$endpoints = @(
    @{ Name = "GET /kline/time-now"; Path = "/kline/time-now" },
    @{ Name = "GET /signals/active"; Path = "/signals/active?limit=5" },
    @{ Name = "GET /signals/ml-anomalies"; Path = "/signals/ml-anomalies?limit=5" },
    @{ Name = "GET /indicators (BTCUSDT 5m)"; Path = "/indicators?ticker=BTCUSDT&interval=300000&indicators=ma,rsi,bb" }
)

foreach ($ep in $endpoints) {
    try {
        $resp = Invoke-WebRequest -Uri "$ApiBaseUrl$($ep.Path)" -TimeoutSec 4 -UseBasicParsing
        if ($resp.StatusCode -eq 200) {
            $len = $resp.Content.Length
            Write-Check $ep.Name "PASS" "HTTP 200 ($len bytes)"
        } else {
            Write-Check $ep.Name "WARN" "HTTP $($resp.StatusCode)"
        }
    } catch {
        Write-Check $ep.Name "FAIL" "Unreachable (start via: cd backend-api; node dist/main.js)"
    }
}

# 4. Frontend Dashboard
Write-Host "`n--- 4. Frontend Dashboard ($FrontendUrl) ---" -ForegroundColor White
try {
    $fe = Invoke-WebRequest -Uri $FrontendUrl -TimeoutSec 3 -UseBasicParsing
    if ($fe.StatusCode -eq 200) {
        Write-Check "Frontend Dev Server" "PASS" "HTTP 200 at $FrontendUrl"
    } else {
        Write-Check "Frontend Dev Server" "WARN" "HTTP $($fe.StatusCode)"
    }
} catch {
    Write-Check "Frontend Dev Server" "WARN" "Not running (start via: cd frontend-dashboard; npm run dev)"
}

Write-Host "`n================================================================`n" -ForegroundColor Cyan
