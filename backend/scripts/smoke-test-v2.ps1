$ErrorActionPreference = "Stop"
$API = "http://localhost:4000/api"
function J($o) { $o | ConvertTo-Json -Depth 8 -Compress }

# Auth
$email = "smoke2-$(Get-Random)@example.com"
try { Invoke-RestMethod -Method Post -Uri "$API/auth/register" -ContentType "application/json" -Body (J @{email=$email; password="testpass123"}) | Out-Null } catch {}
$login = Invoke-RestMethod -Method Post -Uri "$API/auth/login" -ContentType "application/json" -Body (J @{email=$email; password="testpass123"})
$H = @{ Authorization = "Bearer $($login.token)" }
Write-Output "1. AUTH OK"

# Markets
$markets = Invoke-RestMethod -Uri "$API/markets" -Headers $H
$usa = $markets | Where-Object { $_.market -eq "USA" }
Write-Output "2. MARKETS: INDIA+USA | USA providerConfigured=$($usa.providerConfigured) note=[$($usa.note)]"

# Search: India by symbol
$s1 = Invoke-RestMethod -Uri "$API/instruments/search?q=NIFTY&market=INDIA" -Headers $H
$niftySearch = $s1 | Where-Object { $_.symbol -eq "NIFTY" }
Write-Output "3. SEARCH NIFTY (India): found=$($s1.Count) verifiedDays=$($niftySearch.verifiedDays)"

# Search: USA ETF
$s2 = Invoke-RestMethod -Uri "$API/instruments/search?q=SPY&market=USA" -Headers $H
Write-Output "4. SEARCH SPY (USA): count=$(@($s2).Count) verifiedDays=$($s2[0].verifiedDays) (expect 0, no fake data)"

# Search by company name
$s3 = Invoke-RestMethod -Uri "$API/instruments/search?q=Apple&market=USA" -Headers $H
Write-Output "5. SEARCH Apple: $($s3[0].symbol)"

# Type filter
$s5 = Invoke-RestMethod -Uri "$API/instruments/search?q=A&market=USA&type=ETF" -Headers $H
Write-Output "6. TYPE FILTER ETF (USA): $(@($s5).Count) ETFs found"

# Replay on NIFTY verified day via API only (no prisma/tsx dependency)
$inst = Invoke-RestMethod -Uri "$API/instruments?market=INDIA" -Headers $H
$nifty = $inst | Where-Object { $_.symbol -eq "NIFTY" } | Select-Object -First 1
if (-not $nifty) { Write-Output "FAIL: NIFTY instrument not found"; exit 1 }
$days = Invoke-RestMethod -Uri "$API/trading-days?instrumentId=$($nifty.id)" -Headers $H
if (@($days).Count -eq 0) { Write-Output "FAIL: no verified days for NIFTY"; exit 1 }
$dateStr = ([string]$days[0].date).Substring(0,10)
$replay = Invoke-RestMethod -Method Post -Uri "$API/replay/create-by-date" -Headers $H -ContentType "application/json" -Body (J @{instrumentId=$nifty.id; date=$dateStr; startCapital=100000})
$rid = $replay.replayId
Write-Output "7. REPLAY CREATED on NIFTY $dateStr"

# Advance 45 candles (~09:15 to ~10:00 IST)
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=45}) | Out-Null

# Scanner at cutoff
$scan = Invoke-RestMethod -Uri "$API/replay/$rid/scanner" -Headers $H
Write-Output "8. SCANNER rows=$(@($scan.rows).Count)"
foreach ($r in $scan.rows) {
  $chg = "?"; if ($null -ne $r.changePct) { $chg = [math]::Round($r.changePct,2) }
  Write-Output "   $($r.symbol) LTP=$($r.ltp) chg=$chg relVol=$($r.relVolume) vwap=$($r.vwap) rsi=$($r.rsi14)"
}

# Future-leak check: scannedAt must not exceed server-side replay time
$state = Invoke-RestMethod -Uri "$API/replay/$rid/state" -Headers $H
if ([DateTime]$scan.scannedAt -gt [DateTime]$state.replayDatetime) { Write-Output "!!! SCANNER FUTURE LEAK !!!"; exit 1 }
Write-Output "9. SCANNER CUTOFF OK (scannedAt <= replayDatetime)"

# USA replay must be rejected (no verified data)
try {
  $usInst = Invoke-RestMethod -Uri "$API/instruments?market=USA" -Headers $H
  $spy = $usInst | Where-Object { $_.symbol -eq "SPY" } | Select-Object -First 1
  Invoke-RestMethod -Method Post -Uri "$API/replay/create-by-date" -Headers $H -ContentType "application/json" -Body (J @{instrumentId=$spy.id; date="2026-08-20"; startCapital=100000}) | Out-Null
  Write-Output "10. FAIL: USA fake replay allowed"; exit 1
} catch { Write-Output "10. USA NO-DATA GUARD OK (replay rejected)" }

# Trading flow still works end-to-end
$order = Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/orders" -Headers $H -ContentType "application/json" -Body (J @{side="BUY"; type="MARKET"; quantity=10; slPrice=($state.ltp - 50); targetPrice=($state.ltp + 100)})
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=30}) | Out-Null
$trades = Invoke-RestMethod -Uri "$API/replay/$rid/trades" -Headers $H
if (@($trades).Count -eq 0) { Write-Output "11. NOTE: SL/Target not hit in window (no closed trade)"; }
else {
  $t = $trades[@($trades).Count-1]
  Write-Output "11. TRADE CLOSED: entry=$($t.entryPrice) exit=$($t.exitPrice) net=$($t.netPnl) charges=$($t.charges)"
}
$perf = Invoke-RestMethod -Uri "$API/replay/$rid/performance" -Headers $H
Write-Output "12. PERF: trades=$($perf.totalTrades) netPnl=$($perf.netPnl) winRate=$([math]::Round($perf.winRate,1))%"

Write-Output "ALL EXTENDED SMOKE TESTS PASSED"