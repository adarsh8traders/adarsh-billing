# Copies the cloud database, staff logins, item photos and the app code to this PC.
param([switch]$Auto)
$script:Auto = $Auto
. "$PSScriptRoot\common.ps1"
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
Start-Transcript "$Logs\backup-$stamp.log" | Out-Null
Say "=== Adarsh Billing backup  $stamp ===" Cyan

if (Test-Path $Flag) {
  Say 'The BACKUP server is live right now (DR is ON), so the nightly cloud copy is skipped.' Yellow
  Say 'Use "DR - Back to main server" when the cloud is working again.' Yellow
  Stop-Transcript | Out-Null; if (-not $Auto) { Read-Host 'Press Enter to close' | Out-Null }; exit 0
}
$s = Get-Secrets
Need-Docker

Say '1/4  Updating app code from GitHub...'
git -C $App fetch -q origin
if ($LASTEXITCODE -eq 0) { git -C $App reset -q --hard origin/main } else { Say '     GitHub not reachable - keeping the code already on this PC.' Yellow }

$d = "$Bk\$stamp"; New-Item -ItemType Directory -Force $d | Out-Null
Say '2/4  Copying the database from the cloud...'
try {
  SB db dump "--remote=$($s.DB_URL)" --role-only -f "$d\roles.sql"
  SB db dump "--remote=$($s.DB_URL)" -f "$d\schema.sql"
  SB db dump "--remote=$($s.DB_URL)" --data-only --use-copy -s public -f "$d\data_public.sql"
  SB db dump "--remote=$($s.DB_URL)" --data-only --use-copy -s auth -x auth.schema_migrations -f "$d\data_auth.sql"
} catch {
  Remove-Item -Recurse -Force $d
  Fail "Database copy FAILED: $_`nCheck the internet connection. If it keeps failing, the database password may have changed - run DR-Setup again."
}
$ok = (Select-String -Path "$d\data_public.sql" -Pattern 'COPY "?public"?\."?invoices' -Quiet) -and (Select-String -Path "$d\data_auth.sql" -Pattern 'auth"?\."?users' -Quiet)
if (-not $ok) { Fail "The copy in $d looks incomplete (bills or staff logins missing). Send this message to Claude." }

Say '3/4  Copying item photos...'
Npm-Dr
& node "$App\dr\storage.mjs" download $CloudUrl $s.SECRET_KEY $Photos
if ($LASTEXITCODE -ne 0) { Say '     Some photos could not be copied (bills are safe; only pictures affected).' Yellow }

Say '4/4  Cleaning up old copies (keeping the last 30)...'
Get-ChildItem $Bk -Directory | Where-Object { $_.Name -match '^\d{4}-\d\d-\d\d_\d{4}$' } | Sort-Object Name -Descending | Select-Object -Skip 30 | Remove-Item -Recurse -Force

$mb = [math]::Round(((Get-ChildItem $d -File | Measure-Object Length -Sum).Sum) / 1MB, 1)
Set-Content "$Bk\LAST_OK.txt" "$stamp  ($mb MB)"
Say "`nBACKUP OK  -  $d  ($mb MB)" Green
Stop-Transcript | Out-Null
if (-not $Auto) { Read-Host 'Press Enter to close' | Out-Null }
