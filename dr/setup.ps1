# One-time setup of the backup / DR PC. Started by DR-Setup.bat.
. "$PSScriptRoot\common.ps1"
Start-Transcript "$Logs\setup-$(Get-Date -Format 'yyyy-MM-dd_HHmm').log" | Out-Null
Say '=== Adarsh Billing - backup PC setup ===' Cyan

# 1. Programs
$miss = @()
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { $miss += 'Node.js (LTS)  https://nodejs.org/en/download' ; Start-Process 'https://nodejs.org/en/download' }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { $miss += 'Docker Desktop  https://www.docker.com/products/docker-desktop/'; Start-Process 'https://www.docker.com/products/docker-desktop/' }
if ($miss) { Fail ("Please install these first, restart the PC, then run DR-Setup again:`n  " + ($miss -join "`n  ")) }
Say 'Programs: OK' Green
git -C $App config user.name 'Adarsh Traders'
git -C $App config user.email 'adarsh8traders@users.noreply.github.com'

# 2. Secrets (typed by you, kept only on this PC)
if ((Test-Path "$Root\secrets.env") -and ((Read-Host 'Saved connection details found. Keep them? (Y/N)') -notmatch '^[Nn]')) {
  Say 'Keeping saved details.' Green
} else {
  Say "`nSTEP A - database connection (see the guide, step 4)." Cyan
  Say 'In Supabase: Connect button > "Session pooler" > copy the URI. Put your database password in place of [YOUR-PASSWORD].'
  do {
    $db = (Read-Host 'Paste it here (right-click pastes) and press Enter').Trim()
    $bad = $null
    if ($db -notmatch '^postgres(ql)?://[^:]+:[^@]+@[^/]+/\w+') { $bad = 'That does not look like a connection string (it should start with postgresql://).' }
    elseif ($db -match 'YOUR-PASSWORD') { $bad = 'Replace [YOUR-PASSWORD] with the real database password.' }
    elseif ($db -match '^postgres(ql)?://[^:]+:([^@]+)@' -and $matches[2] -notmatch '^[A-Za-z0-9]+$') { $bad = 'The password has special characters. Reset the database password using only letters and numbers (guide step 4), then paste again.' }
    if ($bad) { Say $bad Red }
  } while ($bad)
  Say "`nSTEP B - secret key (see the guide, step 4)." Cyan
  Say 'In Supabase: Project Settings > API Keys > Secret keys > copy (starts with sb_secret_).'
  do { $sk = (Read-Host 'Paste it here and press Enter').Trim() } while ($sk -notmatch '^(sb_secret_|eyJ)')
  Set-Content "$Root\secrets.env" "DB_URL=$db`nSECRET_KEY=$sk" -Encoding ASCII
  icacls "$Root\secrets.env" /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  Say 'Saved (only your Windows user can read it).' Green
}

# 3. Helper programs
Npm-Dr
if (-not (Test-Path "$Tools\cloudflared.exe")) {
  Say 'Downloading cloudflared (secure link for phones)...'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile "$Tools\cloudflared.exe" -UseBasicParsing
}
Say 'Helpers: OK' Green

# 4. Desktop shortcuts
$ws = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop')
foreach ($p in @(@('DR - Backup now', 'Backup-Now.bat'), @('DR - Switch ON backup server', 'Switch-ON-Backup-Server.bat'), @('DR - Back to main server', 'Back-To-Main-Server.bat'), @('DR - Practice run', 'Practice-Run.bat'))) {
  $l = $ws.CreateShortcut("$desk\$($p[0]).lnk"); $l.TargetPath = "$App\dr\$($p[1])"; $l.WorkingDirectory = "$App\dr"; $l.Save()
}
Say 'Desktop shortcuts: OK' Green

# 5. Nightly backup at 11:45 PM (runs later if the PC was off)
$act = New-ScheduledTaskAction -Execute "$App\dr\Backup-Now.bat" -Argument 'auto'
$trg = New-ScheduledTaskTrigger -Daily -At '11:45 PM'
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'AdarshBilling Nightly Backup' -Action $act -Trigger $trg -Settings $set -Force | Out-Null
Say 'Nightly backup at 11:45 PM: OK' Green

# 6. First backup + practice run
Need-Docker
Say "`nTaking the first backup now..." Cyan
& powershell -NoProfile -ExecutionPolicy Bypass -File "$App\dr\backup.ps1" -Auto
if (-not (Test-Path "$Bk\LAST_OK.txt")) { Fail 'The first backup did not finish. Send the newest file in C:\AdarshDR\logs to Claude.' }
Say "`nPractice run: loading that backup into the local server (first time downloads about 2 GB)..." Cyan
& powershell -NoProfile -ExecutionPolicy Bypass -File "$App\dr\start-dr.ps1" -Drill
Say "`nSETUP COMPLETE." Green
Stop-Transcript | Out-Null
