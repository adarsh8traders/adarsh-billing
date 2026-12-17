# Shared settings and helpers for the Adarsh Billing backup / DR scripts (Windows).
$ErrorActionPreference = 'Continue'          # native tools report through $LASTEXITCODE
$Root   = 'C:\AdarshDR'
$App    = "$Root\app"                        # git clone of adarsh8traders/adarsh-billing
$Bk     = "$Root\backups"
$Photos = "$Bk\photos"                       # rolling copy of item photos
$Logs   = "$Root\logs"
$Tools  = "$Root\tools"
$Flag   = "$Root\DR_ACTIVE.txt"              # exists while the backup server is the live one
$CloudUrl = 'https://nyuenbvsssujfyrrkdkc.supabase.co'
$SBVer  = 'supabase@3.7.0'                   # pinned CLI version
$DbCont = 'supabase_db_adarsh-billing'       # local database container
$Skip   = 'vector,logflare,imgproxy,mailpit,supavisor'
foreach ($d in $Bk, $Photos, $Logs, $Tools) { New-Item -ItemType Directory -Force $d | Out-Null }

function Say($m, $c = 'White') { Write-Host $m -ForegroundColor $c }
function Fail($m) { Say "`n$m" Red; if (-not $script:Auto) { Read-Host 'Press Enter to close' | Out-Null }; exit 1 }

function Get-Secrets {
  if (-not (Test-Path "$Root\secrets.env")) { Fail 'Secrets file missing. Run DR-Setup first.' }
  $h = @{}
  Get-Content "$Root\secrets.env" | ForEach-Object { if ($_ -match '^(\w+)=(.*)$') { $h[$matches[1]] = $matches[2].Trim() } }
  if (-not $h.DB_URL -or -not $h.SECRET_KEY) { Fail 'secrets.env is incomplete. Run DR-Setup again.' }
  $h
}

function Need-Docker {
  docker info *> $null
  if ($LASTEXITCODE -eq 0) { return }
  Say 'Starting Docker Desktop (can take 1-2 minutes)...' Yellow
  $exe = "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
  if (Test-Path $exe) { Start-Process $exe }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep 5; docker info *> $null; if ($LASTEXITCODE -eq 0) { return } }
  Fail 'Docker Desktop is not running. Open "Docker Desktop" from the Start menu, wait until it says "Engine running", then try again.'
}

# Run the Supabase CLI; throws on failure.
function SB {
  Push-Location $App
  & npx -y $SBVer @args
  $code = $LASTEXITCODE
  Pop-Location
  if ($code -ne 0) { throw "supabase $($args[0]) $($args[1]) failed (code $code)" }
}

# Local server keys/URLs from `supabase status -o env`.
function Get-Local {
  Push-Location $App
  $lines = & npx -y $SBVer status -o env 2>$null
  Pop-Location
  $h = @{}
  $lines | ForEach-Object { if ($_ -match '^([A-Z_]+)="?([^"]*)"?$') { $h[$matches[1]] = $matches[2] } }
  [pscustomobject]@{
    Api    = $(if ($h.API_URL) { $h.API_URL } else { 'http://127.0.0.1:54321' })
    Anon   = $(if ($h.ANON_KEY) { $h.ANON_KEY } else { $h.PUBLISHABLE_KEY })
    Secret = $(if ($h.SERVICE_ROLE_KEY) { $h.SERVICE_ROLE_KEY } else { $h.SECRET_KEY })
    Studio = $h.STUDIO_URL
  }
}

# Run SQL files / commands inside the local database container with psql.
# $target: '' for the local database, or a postgres:// URL for another server.
function Psql([string[]]$files, [string]$target = '', [switch]$Single, [string]$Pre = '') {
  $a = @('exec', $DbCont, 'psql')
  if ($target) { $a += $target } else { $a += @('-U', 'postgres', '-d', 'postgres') }
  $a += @('-q', '-v', "ON_ERROR_STOP=$(if ($Single) {1} else {0})")
  if ($Single) { $a += '--single-transaction' }
  if ($Pre) { $a += @('-c', $Pre) }
  foreach ($f in $files) {
    $n = '/tmp/' + [IO.Path]::GetFileName($f)
    docker cp $f "${DbCont}:$n" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "could not copy $f into the database container" }
    $a += @('-f', $n)
  }
  & docker @a
  return $LASTEXITCODE
}
function Sql([string]$q, [string]$target = '') {
  $a = @('exec', $DbCont, 'psql')
  if ($target) { $a += $target } else { $a += @('-U', 'postgres', '-d', 'postgres') }
  & docker @($a + @('-tA', '-c', $q))
}

function Latest-Backup {
  Get-ChildItem $Bk -Directory | Where-Object { $_.Name -match '^\d{4}-\d\d-\d\d_\d{4}$' -and (Test-Path "$($_.FullName)\data_public.sql") } |
    Sort-Object Name -Descending | Select-Object -First 1
}

function Npm-Dr {
  if (-not (Test-Path "$App\dr\node_modules\@supabase\supabase-js")) {
    Push-Location "$App\dr"; & npm install --no-audit --no-fund --loglevel=error | Out-Null; Pop-Location
  }
}

# Publish where the phones should connect: mode 'dr' (with url/key) or 'cloud'.
function Set-Pointer($mode, $url = '', $key = '') {
  $o = [ordered]@{ mode = $mode }
  if ($mode -eq 'dr') { $o.url = $url; $o.key = $key; $o.since = (Get-Date).ToString('yyyy-MM-dd HH:mm') }
  $json = ($o | ConvertTo-Json -Compress)
  [IO.File]::WriteAllText("$App\public\server.json", $json + "`n")
  git -C $App add public/server.json
  git -C $App commit -q -m "DR: phones -> $mode" | Out-Null
  git -C $App pull -q --rebase origin main
  git -C $App push -q origin HEAD:main
  if ($LASTEXITCODE -ne 0) {
    Say "Could not publish automatically. Do it by hand:" Yellow
    Say "  Open https://github.com/adarsh8traders/adarsh-billing/edit/main/public/server.json" Yellow
    Say "  Replace everything with:  $json   and click 'Commit changes'." Yellow
    return $false
  }
  return $true
}
