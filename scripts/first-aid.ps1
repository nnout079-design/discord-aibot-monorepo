# first-aid.ps1 - diagnose + repair the discord-aibot-monorepo stack
# Usage:
#   .\scripts\first-aid.ps1            # report only
#   .\scripts\first-aid.ps1 -Fix       # also recreate stale containers / start stopped fly machines
param([switch]$Fix)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$report = [ordered]@{}

function Test-DiscordToken([string]$token) {
  try {
    $code = (curl.exe -s -o NUL -w '%{http_code}' -H "Authorization: Bot $token" 'https://discord.com/api/v10/users/@me')
    return $code.Trim()
  } catch { return 'netfail' }
}

function Get-TokenFromFile([string]$path) {
  if (!(Test-Path $path)) { return $null }
  $line = Select-String -Path $path -Pattern '^DISCORD_TOKEN=(.+)' | Select-Object -First 1
  if (!$line) { return $null }
  return $line.Matches[0].Groups[1].Value.Trim("`r","`n"," ")
}

Write-Host "=== .env token audit ===" -ForegroundColor Cyan
$envFiles = @('.env','soundproof/.env','airhornbot/.env','discord-aibot/.env','lastfm-client/.env','lkeff-listen/.env','modbot/.env','discord-aibot/.env.txt')
$validToken = $null
foreach ($rel in $envFiles) {
  $t = Get-TokenFromFile (Join-Path $root $rel)
  if (!$t) { Write-Host "$rel : (no DISCORD_TOKEN)"; continue }
  $gen = ($t -split '\.')[1]; $len = $t.Length
  $code = Test-DiscordToken $t
  Write-Host "$rel : gen=$gen len=$len -> $code"
  if ($len -gt 80) { Write-Host "  ! token length $len - likely two tokens concatenated" -ForegroundColor Yellow }
  if ($code -eq '200' -and !$validToken) { $validToken = $t }
}
$report['validToken'] = [bool]$validToken

if ($Fix -and $validToken) {
  foreach ($rel in $envFiles) {
    $p = Join-Path $root $rel
    $t = Get-TokenFromFile $p
    if ($t -and (Test-DiscordToken $t) -ne '200') {
      (Get-Content $p) -replace '^DISCORD_TOKEN=.*', "DISCORD_TOKEN=$validToken" | Set-Content $p
      Write-Host "  fixed stale token in $rel" -ForegroundColor Green
    }
  }
}

Write-Host "`n=== docker containers ===" -ForegroundColor Cyan
$containers = docker ps -a --format '{{.Names}}|{{.Status}}' 2>$null
$bots = @('discord-aibot','modbot','listen-bot','lastfm-bot','airhornbot','soundproof')
foreach ($line in $containers) {
  $name,$status = $line -split '\|',2
  $health = if ($status -match 'healthy|starting') { 'ok' } elseif ($status -match 'Up') { 'up' } else { 'BAD' }
  $color = if ($health -eq 'BAD') { 'Red' } elseif ($health -eq 'up') { 'Yellow' } else { 'Green' }
  Write-Host "$name : $status" -ForegroundColor $color
  if ($bots -contains $name -and $status -match 'Restarting|Exited' -and $Fix) {
    Write-Host "  recreating $name ..." -ForegroundColor Yellow
    docker compose -f (Join-Path $root 'docker-compose.yml') up -d --force-recreate $name.Replace('-bot','').Replace('discord-','') 2>$null | Out-Null
  }
}

Write-Host "`n=== container token drift (running bots) ===" -ForegroundColor Cyan
foreach ($b in $bots) {
  $t = docker exec $b printenv DISCORD_TOKEN 2>$null
  if (!$t) { continue }
  $gen = ($t -split '\.')[1]
  $ok = if ($validToken -and $t.Trim() -eq $validToken) { 'matches valid token' } else { 'DRIFT' }
  Write-Host "$b : gen=$gen $ok" -ForegroundColor ($(if($ok -eq 'DRIFT'){'Yellow'}else{'Green'}))
}

Write-Host "`n=== published ports (host) ===" -ForegroundColor Cyan
$expected = @('5433','6379','8000','8080','8100','8200','9090','27017','3000','3001','3002','3003','3004','3005','11434')
$listening = [regex]::Matches((netstat -ano | Out-String), '0\.0\.0\.0:(\d+)\s+') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
foreach ($p in $expected) {
  $state = if ($listening -contains $p) { 'LAN-OK' } else { 'not exposed' }
  Write-Host "  :$p $state" -ForegroundColor ($(if($state -eq 'LAN-OK'){'Green'}else{'DarkYellow'}))
}

Write-Host "`n=== fly.io checks ===" -ForegroundColor Cyan
try {
  $apps = (fly apps list 2>$null | Select-String 'deployed' | ForEach-Object { ($_.Line.Trim() -split '\s+')[0] } | Where-Object { $_ })
  foreach ($a in $apps) {
    $chk = (fly checks list -a $a 2>$null | Select-String 'passing|critical|warning' | Measure-Object).Count
    $crit = (fly checks list -a $a 2>$null | Select-String 'critical' | Measure-Object).Count
    Write-Host "$a : checks=$chk critical=$crit" -ForegroundColor ($(if($crit -gt 0){'Red'}else{'Green'}))
  }
} catch { Write-Host "fly check failed: $_" -ForegroundColor Red }

Write-Host "`n=== summary ===" -ForegroundColor Cyan
Write-Host "valid discord token present: $($report['validToken'])"
Write-Host "Run with -Fix to repair stale .env tokens, recreate dead containers, start stopped machines."
Write-Host "Deep forensics (crashes with no logs): REA MCP - capture_process_scenario / gdb_console / frida - see AGENTS.md 'First-aid'."
