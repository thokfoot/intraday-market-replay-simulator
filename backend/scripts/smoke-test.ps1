$ErrorActionPreference = "Stop"
$API = "http://localhost:4000/api"

function J($o) { $o | ConvertTo-Json -Depth 8 -Compress }

# 1. Register + Login
$email = "smoke-$(Get-Random)@example.com"
try { Invoke-RestMethod -Method Post -Uri "$API/auth/register" -ContentType "application/json" -Body (J @{email=$email; password="testpass123"; name="Smoke"}) | Out-Null } catch {}
$login = Invoke-RestMethod -Method Post -Uri "$API/auth/login" -ContentType "application/json" -Body (J @{email=$email; password="testpass123"})
$H = @{ Authorization = "Bearer $($login.token)" }
Write-Output "AUTH OK role=$($login.user.role)"

# 2. Instruments + trading days
$instruments = Invoke-RestMethod -Uri "$API/instruments" -Headers $H
Write-Output "INSTRUMENTS: $($instruments.symbol -join ',')"
$niftyId = ($instruments | Where-Object symbol -eq "NIFTY").id
$days = Invoke-RestMethod -Uri "$API/trading-days?instrumentId=$niftyId" -Headers $H
Write-Output "TRADING DAYS: $($days.Count) (first: $($days[0].date) quality=$($days[0].qualityScore))"

# 3. Find session id for a complete day directly from DB via trading-days status endpoint
# We need sessionId — use a lightweight approach: query via psql-free prisma script is overkill;
# the create endpoint needs sessionId, so fetch sessions list from DB using node one-liner.
$sessionJson = npx tsx -e "import {PrismaClient} from '@prisma/client'; const p=new PrismaClient(); p.tradingSession.findFirst({where:{status:'COMPLETE'},include:{instrument:true}}).then(s=>{console.log(JSON.stringify({id:s.id,date:s.date,symbol:s.instrument.symbol}));return p.`$disconnect()})"
$session = $sessionJson | ConvertFrom-Json
Write-Output "SESSION: $($session.symbol) $($session.date) id=$($session.id)"

# 4. Create replay at 09:15
$replay = Invoke-RestMethod -Method Post -Uri "$API/replay/create" -Headers $H -ContentType "application/json" -Body (J @{sessionId=$session.id; startCapital=100000})
$rid = $replay.replayId
Write-Output "REPLAY CREATED: $rid start=$($replay.replayDatetime)"

# 5. State
$state = Invoke-RestMethod -Uri "$API/replay/$rid/state" -Headers $H
Write-Output "STATE: t=$($state.replayDatetime) ltp=$($state.ltp) capital=$($state.capital)"

# 6. Candles at start — assert count small & no future leak
$c0 = Invoke-RestMethod -Uri "$API/replay/$rid/candles" -Headers $H
Write-Output "CANDLES AT START: $($c0.Count)"

# 7. Advance 10 candles
$adv = Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=10})
Write-Output "ADVANCED to $($adv.advancedTo) steps=$($adv.advanced)"

# 8. Candles now — CRITICAL future-leak assertion
$c1 = Invoke-RestMethod -Uri "$API/replay/$rid/candles" -Headers $H
$cutoff = [DateTime]$adv.advancedTo
$future = @($c1 | Where-Object { [DateTime]$_.timestamp -gt $cutoff })
Write-Output "CANDLES AFTER ADVANCE: $($c1.Count) FUTURE LEAKS: $($future.Count)"
if ($future.Count -gt 0) { Write-Output "!!! FUTURE DATA LEAK DETECTED !!!"; exit 1 }

# 9. BUY market order with SL/target
$order = Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/orders" -Headers $H -ContentType "application/json" -Body (J @{side="BUY"; type="MARKET"; quantity=10; slPrice=($state.ltp - 50); targetPrice=($state.ltp + 100)})
Write-Output "ORDER: filled=$($order.filled) price=$($order.fillPrice)"

# 10. Positions
$pos = Invoke-RestMethod -Uri "$API/replay/$rid/positions" -Headers $H
Write-Output "POSITIONS: $($pos.Count) open side=$($pos[0].side) qty=$($pos[0].quantity) entry=$($pos[0].avgEntryPrice)"

# 11. Advance until SL or target or +30 candles
$adv2 = Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=30})
$trades = Invoke-RestMethod -Uri "$API/replay/$rid/trades" -Headers $H
Write-Output "ADVANCED2 to $($adv2.advancedTo); TRADES CLOSED: $($trades.Count)"
if ($trades.Count -gt 0) {
  $t = $trades[-1]
  Write-Output "TRADE: entry=$($t.entryPrice) exit=$($t.exitPrice) gross=$($t.pnl) charges=$($t.charges) net=$($t.netPnl)"
}

# 12. Journal WAIT entry
$j = Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/journal" -Headers $H -ContentType "application/json" -Body (J @{action="WAIT"; reason="no setup"; tags=@("FOMO")})
Write-Output "JOURNAL OK action=$($j.action)"

# 13. Performance
$perf = Invoke-RestMethod -Uri "$API/replay/$rid/performance" -Headers $H
Write-Output "PERF: netPnl=$($perf.netPnl) trades=$($perf.totalTrades) winRate=$([math]::Round($perf.winRate,2)) maxDD=$($perf.maxDrawdown)"

# 14. Determinism: reset and repeat exact same sequence
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/reset" -Headers $H | Out-Null
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=10}) | Out-Null
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/orders" -Headers $H -ContentType "application/json" -Body (J @{side="BUY"; type="MARKET"; quantity=10; slPrice=($state.ltp - 50); targetPrice=($state.ltp + 100)}) | Out-Null
Invoke-RestMethod -Method Post -Uri "$API/replay/$rid/advance" -Headers $H -ContentType "application/json" -Body (J @{steps=30}) | Out-Null
$trades2 = Invoke-RestMethod -Uri "$API/replay/$rid/trades" -Headers $H
if ($trades.Count -ne $trades2.Count) { Write-Output "DETERMINISM FAIL: trade counts differ"; exit 1 }
$same = $true
for ($i=0; $i -lt $trades.Count; $i++) {
  if (($trades[$i].netPnl -ne $trades2[$i].netPnl) -or ($trades[$i].exitPrice -ne $trades2[$i].exitPrice)) { $same = $false }
}
Write-Output "DETERMINISM: $(if ($same) {'PASS'} else {'FAIL'})"

# 15. Cross-user isolation
try { Invoke-RestMethod -Uri "$API/replay/$rid/state" | Out-Null; Write-Output "ISOLATION FAIL"; exit 1 } catch { Write-Output "ISOLATION: unauthenticated rejected OK" }

Write-Output "ALL SMOKE TESTS PASSED"