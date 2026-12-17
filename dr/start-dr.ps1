# Switches ON the backup server on this PC from the latest backup.
#   -Drill : practice run - loads the backup locally and checks it, but does NOT tell the phones.
param([switch]$Drill)
. "$PSScriptRoot\common.ps1"
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
Start-Transcript "$Logs\start-dr-$stamp.log" | Out-Null
$mode = $(if ($Drill) { 'PRACTICE RUN' } else { 'SWITCH ON BACKUP SERVER' })
Say "=== Adarsh Billing - $mode ===" Cyan

$restart = $false
if ((Test-Path $Flag) -and -not $Drill) {
  Say "The backup server is already the live one since: $(Get-Content $Flag)" Yellow
  Say 'It will be restarted WITHOUT reloading old data (bills made on it are kept).' Yellow
  $restart = $true
} else {
  $last = Latest-Backup
  if (-not $last) { Fail 'No backup found on this PC. Run "DR - Backup now" first.' }
  $when = [datetime]::ParseExact($last.Name, 'yyyy-MM-dd_HHmm', $null)
  Say "Latest backup: $($when.ToString('dd-MM-yyyy hh:mm tt'))" White
  if (-not $Drill) {
    Say 'IMPORTANT: bills and payments made AFTER this time are NOT in the backup.' Yellow
    Say 'Use this only when the main (cloud) server is really down.' Yellow
    if ((Read-Host 'Type YES to switch on the backup server') -ne 'YES') { Say 'Cancelled.'; Stop-Transcript | Out-Null; exit 0 }
  }
}

Need-Docker
Say '1/5  Starting the local server (first time downloads about 2 GB)...'
try { SB start -x $Skip } catch { Fail "Could not start the local server: $_" }

if (-not $restart) {
  Say '2/5  Loading the backup into the local server...'
  try { SB db reset --no-seed } catch { Fail "Could not clear the local database: $_" }
  $err = "$Logs\restore-$stamp.txt"
  Psql @("$($last.FullName)\roles.sql", "$($last.FullName)\schema.sql") *> $err
  Psql @("$($last.FullName)\data_auth.sql", "$($last.FullName)\data_public.sql") -Pre 'SET session_replication_role = replica' *>> $err
  $n = (Select-String -Path $err -Pattern 'ERROR' | Measure-Object).Count
  if ($n) { Say "     $n notices while loading (usually harmless 'already exists'). Details: $err" DarkYellow }
  $L = Get-Local
  Say '3/5  Loading item photos...'
  Npm-Dr
  & node "$App\dr\storage.mjs" upload $L.Api $L.Secret $Photos
} else {
  Say '2/5  (data kept)'; Say '3/5  (photos kept)'
  $L = Get-Local
}

# Check
$inv = Sql "select count(*) || ' bills, last ' || coalesce((select no || ' on ' || to_char(date,'DD-MM-YYYY') from invoices where not coalesce(cancelled,false) order by created_at desc limit 1),'-') from invoices"
$its = Sql 'select count(*) from items'
$stf = Sql 'select count(*) from auth.users'
Say "     Check: $inv | $its items | $stf staff logins" Green

if ($Drill) {
  Say "`nPRACTICE RUN OK. Compare the last bill above with the app." Green
  Say "You can look at the data in your browser: $($L.Studio)" White
  Say 'The phones were NOT switched. The local server will now be stopped.' White
  try { SB stop } catch { }
  Stop-Transcript | Out-Null; Read-Host 'Press Enter to close' | Out-Null; exit 0
}

Say '4/5  Opening a secure internet link for the phones...'
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
$tlog = "$Logs\tunnel.log"; Remove-Item $tlog -ErrorAction SilentlyContinue
Start-Process -WindowStyle Minimized "$Tools\cloudflared.exe" -ArgumentList @('tunnel', '--no-autoupdate', '--url', $L.Api, '--logfile', $tlog)
$url = $null
for ($i = 0; $i -lt 45 -and -not $url; $i++) {
  Start-Sleep 2
  if (Test-Path $tlog) { $m = Select-String -Path $tlog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
}
if (-not $url) { Fail 'Could not open the internet link (cloudflared). Check the internet on this PC and run this again.' }
Say "     Link: $url" Green
# photos: point item pictures at this server
Sql "set session_replication_role = replica; update public.items set image_url = regexp_replace(image_url, '^https?://[^/]+/storage/', '$url/storage/') where image_url ~ '/storage/v1/object/public/'" | Out-Null

if (-not (Test-Path $Flag)) { Set-Content $Flag "$(Get-Date -Format 'dd-MM-yyyy hh:mm tt') from backup $($last.Name)" }

Say '5/5  Telling all phones and computers to switch...'
if (Set-Pointer 'dr' $url $L.Anon) { Say '     Published. Phones will ask to switch within about 5 minutes (after GitHub updates).' Green }

Say "`n==============================================================" Green
Say ' BACKUP SERVER IS ON.' Green
Say ' - Keep this PC switched ON, awake and on the internet.' White
Say ' - Staff: open the app, tap "Switch" when asked, log in again.' White
Say ' - If this PC restarts, double-click "DR - Switch ON backup server" again.' White
Say ' - When the cloud works again, use "DR - Back to main server".' White
Say '==============================================================' Green
Stop-Transcript | Out-Null
Read-Host 'Press Enter to close this window (the server keeps running)' | Out-Null
