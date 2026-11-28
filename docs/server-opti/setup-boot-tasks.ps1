#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Register Windows Task Scheduler tasks for optimized boot sequence on Windows Server 2025
    
.DESCRIPTION
    Creates scheduled tasks that run at system startup in the correct order:
    1. Docker daemon initialization (waits for network readiness)
    2. pnpm workspace cache warmup
    3. Environment validation
    4. Service health checks
    
.USAGE
    .\setup-boot-tasks.ps1 -ComposeFile "C:\docker\docker-compose-boot.yml" -RepoPath "C:\repos"
#>

param(
    [Parameter(Mandatory=$true)]
    [string]$ComposeFile,
    
    [Parameter(Mandatory=$true)]
    [string]$RepoPath,
    
    [string]$LogPath = "C:\Logs\boot-tasks"
)

$ErrorActionPreference = "Stop"

# Setup logging
if (-not (Test-Path $LogPath)) { New-Item -ItemType Directory $LogPath -Force | Out-Null }

function Log {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "[$timestamp] $Message" | Tee-Object -FilePath "$LogPath\boot-sequence.log" -Append
}

Write-Host "Registering Boot Sequence Tasks for Windows Server 2025" -ForegroundColor Cyan
Log "Starting boot task registration"

# ===== TASK 1: Docker Daemon Startup =====
Write-Host "`n[1/4] Registering Docker Startup Task..." -ForegroundColor Yellow

$dockerStartScript = @"
`$retries = 0
`$maxRetries = 30
`$dockerReady = `$false

while (`$retries -lt `$maxRetries) {
    try {
        `$dockerInfo = docker info 2>"`$null"
        if (`$LASTEXITCODE -eq 0) {
            "Docker daemon is ready" | Out-File -FilePath '$LogPath\docker-startup.log' -Encoding UTF8 -Append
            `$dockerReady = `$true
            break
        }
    } catch {
        # Docker not yet ready
    }
    
    Start-Sleep -Seconds 1
    `$retries++
}

if (`$dockerReady) {
    # Start docker-compose services
    Set-Location (Split-Path '$ComposeFile')
    docker-compose -f '$ComposeFile' up -d | Out-File -FilePath '$LogPath\docker-compose.log' -Encoding UTF8 -Append
    "Docker Compose services started at " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') | Out-File -FilePath '$LogPath\docker-startup.log' -Encoding UTF8 -Append
} else {
    "Docker daemon failed to start within timeout" | Out-File -FilePath '$LogPath\docker-startup.log' -Encoding UTF8 -Append
}
"@

$taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$dockerStartScript`""
$taskTrigger = New-ScheduledTaskTrigger -AtStartup -RandomDelay (New-TimeSpan -Seconds 5)
$taskPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest

Register-ScheduledTask -TaskName "Boot-Docker-Startup" `
    -Action $taskAction `
    -Trigger $taskTrigger `
    -Principal $taskPrincipal `
    -Description "Waits for network, then starts Docker daemon and docker-compose services" `
    -Force | Out-Null

Log "Registered task: Boot-Docker-Startup"

# ===== TASK 2: pnpm Workspace Cache Warmup =====
Write-Host "`n[2/4] Registering pnpm Cache Warmup Task..." -ForegroundColor Yellow

$pnpmWarmupScript = @"
`$startTime = Get-Date
Write-Output "pnpm cache warmup started at `$startTime" | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append

# Ensure pnpm is available
pnpm --version | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append

# Discover all workspace roots
`$repos = Get-ChildItem '$RepoPath' -Directory | Where-Object { `$_.GetFiles('pnpm-workspace.yaml', 'package.json') }

foreach (`$repo in `$repos) {
    `$repoName = `$repo.Name
    Write-Output "Priming cache for: `$repoName" | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
    
    try {
        Push-Location `$repo.FullName
        
        # Fetch all dependencies (offline fetch, no install)
        `$fetchStart = Get-Date
        pnpm fetch 2>&1 | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
        `$fetchDuration = (Get-Date) - `$fetchStart
        
        Write-Output "  Fetch completed in `$(`$fetchDuration.TotalSeconds)s" | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
        
        # Verify store integrity
        pnpm store status 2>&1 | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
        
        Pop-Location
    } catch {
        Write-Output "  ERROR: `$_" | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
    }
}

`$endTime = Get-Date
`$duration = `$endTime - `$startTime
Write-Output "pnpm cache warmup completed in `$(`$duration.TotalSeconds)s" | Out-File -FilePath '$LogPath\pnpm-warmup.log' -Encoding UTF8 -Append
"@

$taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$pnpmWarmupScript`""
$taskTrigger = New-ScheduledTaskTrigger -AtStartup -RandomDelay (New-TimeSpan -Seconds 15)
$taskPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest

Register-ScheduledTask -TaskName "Boot-pnpm-Warmup" `
    -Action $taskAction `
    -Trigger $taskTrigger `
    -Principal $taskPrincipal `
    -Description "Warm up pnpm package cache for all workspace repositories" `
    -Force | Out-Null

Log "Registered task: Boot-pnpm-Warmup"

# ===== TASK 3: Environment Validation =====
Write-Host "`n[3/4] Registering Environment Validation Task..." -ForegroundColor Yellow

$envValidationScript = @"
`$validationLog = '$LogPath\environment-validation.log'
`$timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

@"
`n=== Environment Validation at `$timestamp ===
"@ | Out-File -FilePath `$validationLog -Encoding UTF8 -Append

# Check Node.js
try {
    `$nodeVersion = node --version
    "✓ Node.js: `$nodeVersion" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
} catch {
    "✗ Node.js: NOT FOUND" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
}

# Check pnpm
try {
    `$pnpmVersion = pnpm --version
    "✓ pnpm: `$pnpmVersion" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
} catch {
    "✗ pnpm: NOT FOUND" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
}

# Check Docker
try {
    `$dockerVersion = docker --version
    "✓ Docker: `$dockerVersion" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
} catch {
    "✗ Docker: NOT FOUND" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
}

# Check Python (for Whisper)
try {
    `$pythonVersion = python --version 2>&1
    "✓ Python: `$pythonVersion" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
} catch {
    "✗ Python: NOT FOUND" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
}

# Verify critical paths
`$criticalPaths = @(
    'C:\Program Files\Docker',
    'C:\Program Files\nodejs',
    '$RepoPath'
)

"" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
"Critical Paths:" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
foreach (`$path in `$criticalPaths) {
    if (Test-Path `$path) {
        "✓ `$path" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
    } else {
        "✗ `$path - NOT FOUND" | Out-File -FilePath `$validationLog -Encoding UTF8 -Append
    }
}
"@

$taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$envValidationScript`""
$taskTrigger = New-ScheduledTaskTrigger -AtStartup -RandomDelay (New-TimeSpan -Seconds 30)
$taskPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest

Register-ScheduledTask -TaskName "Boot-Environment-Validation" `
    -Action $taskAction `
    -Trigger $taskTrigger `
    -Principal $taskPrincipal `
    -Description "Validate all critical development tools and paths are available" `
    -Force | Out-Null

Log "Registered task: Boot-Environment-Validation"

# ===== TASK 4: Service Health Check =====
Write-Host "`n[4/4] Registering Service Health Check Task..." -ForegroundColor Yellow

$healthCheckScript = @"
`$healthLog = '$LogPath\service-health.log'
`$timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

@"
`n=== Service Health Check at `$timestamp ===
"@ | Out-File -FilePath `$healthLog -Encoding UTF8 -Append

# Wait a bit for services to stabilize
Start-Sleep -Seconds 10

# Check Docker containers
try {
    `$containers = docker ps --format "table {{.Names}}\t{{.Status}}"
    "Docker Containers:" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
    `$containers | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
} catch {
    "Docker not accessible: `$_" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
}

# Check Redis connectivity
try {
    `$redis = redis-cli ping
    if (`$redis -eq "PONG") {
        "✓ Redis: Connected" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
    } else {
        "✗ Redis: Unexpected response" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
    }
} catch {
    "✗ Redis: Not available" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
}

# Check PostgreSQL
try {
    `$pgConn = psql -h localhost -U studiouser -d studios -c "SELECT version();" 2>&1
    if (`$LASTEXITCODE -eq 0) {
        "✓ PostgreSQL: Connected" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
    }
} catch {
    "✗ PostgreSQL: Not available" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
}

# System resource snapshot
"" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
"System Resources:" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
`$sysInfo = Get-ComputerInfo
"CPU Cores: $(`$sysInfo.CsProcessors[0].NumberOfCores)" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
`$memInfo = Get-CimInstance Win32_OperatingSystem
"Memory Available: `$([math]::Round(`$memInfo.FreePhysicalMemory / 1MB, 2)) MB" | Out-File -FilePath `$healthLog -Encoding UTF8 -Append
"@

$taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -Command `"$healthCheckScript`""
$taskTrigger = New-ScheduledTaskTrigger -AtStartup -RandomDelay (New-TimeSpan -Seconds 45)
$taskPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest

Register-ScheduledTask -TaskName "Boot-Service-HealthCheck" `
    -Action $taskAction `
    -Trigger $taskTrigger `
    -Principal $taskPrincipal `
    -Description "Verify all services started correctly and resources are available" `
    -Force | Out-Null

Log "Registered task: Boot-Service-HealthCheck"

# ===== SUMMARY =====
Write-Host "`n" -ForegroundColor Green
Write-Host "╔═══════════════════════════════════════════════════════╗" -ForegroundColor Green
Write-Host "║  Boot Tasks Successfully Registered                   ║" -ForegroundColor Green
Write-Host "╚═══════════════════════════════════════════════════════╝" -ForegroundColor Green

Write-Host "`nBoot Sequence Order:" -ForegroundColor Cyan
Write-Host "  1. System startup (OS + drivers)" -ForegroundColor Gray
Write-Host "  2. Boot-Docker-Startup (after 5s delay)" -ForegroundColor Cyan
Write-Host "  3. Boot-pnpm-Warmup (after 15s delay)" -ForegroundColor Cyan
Write-Host "  4. Boot-Environment-Validation (after 30s delay)" -ForegroundColor Cyan
Write-Host "  5. Boot-Service-HealthCheck (after 45s delay)" -ForegroundColor Cyan

Write-Host "`nLog Files:" -ForegroundColor Cyan
Write-Host "  $LogPath\boot-sequence.log" -ForegroundColor Gray
Write-Host "  $LogPath\docker-startup.log" -ForegroundColor Gray
Write-Host "  $LogPath\docker-compose.log" -ForegroundColor Gray
Write-Host "  $LogPath\pnpm-warmup.log" -ForegroundColor Gray
Write-Host "  $LogPath\environment-validation.log" -ForegroundColor Gray
Write-Host "  $LogPath\service-health.log" -ForegroundColor Gray

Write-Host "`nTo view registered tasks:" -ForegroundColor Cyan
Write-Host "  Get-ScheduledTask -TaskName 'Boot-*'" -ForegroundColor Gray

Write-Host "`nTo test boot sequence (without reboot):" -ForegroundColor Cyan
Write-Host "  Get-ScheduledTask -TaskName 'Boot-*' | Start-ScheduledTask" -ForegroundColor Gray

Log "Boot task registration completed successfully"
Log "System ready for reboot"
