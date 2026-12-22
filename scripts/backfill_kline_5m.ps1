<#
.SYNOPSIS
    Backfill real 5m futures klines from Binance public API into ClickHouse `future_kline_5m`.
.DESCRIPTION
    Populates historical 5m OHLCV candles (~3.5 days per ticker with Limit=1000) so that
    the News Impact page can accurately compute +5m/+15m/+1h/+4h price reactions for real
    RSS news articles, and Market Terminal shows a continuous candlestick chart.
#>

param(
    [string[]]$Tickers = @("BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT"),
    [int]$Limit = 1000,
    [string]$ClickHouseUrl = "http://localhost:8123"
)

$ErrorActionPreference = "Stop"

foreach ($ticker in $Tickers) {
    Write-Host "Fetching $Limit real 5m klines for $ticker from Binance Futures..." -ForegroundColor Cyan
    $binanceUrl = "https://fapi.binance.com/fapi/v1/klines?symbol=$ticker&interval=5m&limit=$Limit"
    $klines = Invoke-RestMethod -Uri $binanceUrl -TimeoutSec 20

    if (-not $klines -or $klines.Count -eq 0) {
        Write-Warning "No klines returned for $ticker"
        continue
    }

    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($k in $klines) {
        $obj = [ordered]@{
            ticker                   = $ticker
            openTime                 = [int64]$k[0]
            open                     = "$($k[1])"
            high                     = "$($k[2])"
            low                      = "$($k[3])"
            close                    = "$($k[4])"
            volume                   = "$($k[5])"
            closeTime                = [int64]$k[6]
            quoteAssetVolume         = "$($k[7])"
            numOfTrades              = [int64]$k[8]
            takerBuyBaseAssetVolume  = "$($k[9])"
            takerBuyQuoteAssetVolume = "$($k[10])"
            ignore                   = "$($k[11])"
        }
        $lines.Add(($obj | ConvertTo-Json -Compress))
    }

    $payload = ($lines -join "`n") + "`n"
    $query = [uri]::EscapeDataString("INSERT INTO future_kline_5m FORMAT JSONEachRow")
    $insertUrl = "$ClickHouseUrl/?query=$query"

    Invoke-RestMethod -Uri $insertUrl -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($payload)) -ContentType "application/x-ndjson" -TimeoutSec 30 | Out-Null
    Write-Host "Inserted $($lines.Count) rows into future_kline_5m for $ticker." -ForegroundColor Green
}

Write-Host "`nDone! Run OPTIMIZE TABLE future_kline_5m FINAL to compact duplicates if needed." -ForegroundColor Yellow
