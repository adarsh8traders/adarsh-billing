# Copies everything done on the backup server back to the cloud, then switches the phones back.
. "$PSScriptRoot\common.ps1"
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
Start-Transcript "$Logs\back-to-cloud-$stamp.log" | Out-Null
Say '=== Adarsh Billing - BACK TO MAIN (CLOUD) SERVER ===' Cyan
if (-not (Test-Path $Flag)) { Fail 'The backup server is not live (DR is OFF). Nothing to copy back.' }
Say "Backup server live since: $(Get-Content $Flag)" White
Say ''
Say 'Before you continue:' Yellow
Say ' 1. Check the cloud app opens: https://adarsh8traders.github.io/adarsh-billing/ (it will offer to switch - say Cancel for now).' Yellow
Say ' 2. Tell ALL staff to STOP billing for about 10 minutes.' Yellow
Say ' 3. The cloud data will be REPLACED by the data on this PC (a safety copy of the cloud is taken first).' Yellow
if ((Read-Host 'Type YES to copy back to the cloud') -ne 'YES') { Say 'Cancelled.'; exit 0 }

$s = Get-Secrets
Need-Docker
$L = Get-Local
$d = "$Bk\return-$stamp"; New-Item -ItemType Directory -Force $d | Out-Null

Say '1/5  Safety copy of the cloud as it is now...'
try { SB db dump "--remote=$($s.DB_URL)" --data-only --use-copy -s public -f "$d\cloud_before.sql" }
catch { Fail "Cannot reach the cloud database yet: $_`nThe cloud may still be down. Keep using the backup server and try later." }

Say '2/5  Taking the data from this PC...'
Sql "set session_replication_role = replica; update public.items set image_url = regexp_replace(image_url, '^https?://[^/]+/storage/', '$CloudUrl/storage/') where image_url ~ '/storage/v1/object/public/'" | Out-Null
try { SB db dump --data-only --use-copy -s public -f "$d\from_backup_pc.sql" } catch { Fail "Could not read the local data: $_" }

Say '3/5  Copying item photos to the cloud...'
Npm-Dr
& node "$App\dr\storage.mjs" download $L.Api $L.Secret $Photos | Out-Null
& node "$App\dr\storage.mjs" upload $CloudUrl $s.SECRET_KEY $Photos

Say '4/5  Replacing the cloud data (all or nothing)...'
$tables = Sql "select string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname = 'public'" $s.DB_URL
if (-not $tables) { Fail 'Could not read the cloud table list. Nothing was changed.' }
[IO.File]::WriteAllText("$d\truncate.sql", "truncate table $tables restart identity cascade;`nset session_replication_role = replica;`n")
$code = Psql @("$d\truncate.sql", "$d\from_backup_pc.sql") $s.DB_URL -Single
if ($code -ne 0) { Fail "Copy to the cloud FAILED - the cloud was NOT changed (all or nothing). Keep using the backup server and send the log in $Logs to Claude." }
$inv = Sql "select count(*) || ' bills, last ' || coalesce((select no from invoices order by created_at desc limit 1),'-') from invoices" $s.DB_URL
Say "     Cloud now has: $inv" Green

Say '5/5  Switching phones back to the main server...'
if (Set-Pointer 'cloud') { Say '     Published. Phones will ask to switch back within about 5 minutes.' Green }
Remove-Item $Flag
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
try { SB stop } catch { }

Say "`nDONE. The main cloud server is live again with everything from the backup server." Green
Say 'Note: staff logins or passwords created/changed during DR are not copied back - redo them in Staff logins.' Yellow
Stop-Transcript | Out-Null
Read-Host 'Press Enter to close' | Out-Null
