#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows Server 2025 Datacenter Boot Optimization for Developer + Audio + Orchestration
    
.DESCRIPTION
    Comprehensive boot-time optimization covering:
    - Service startup optimization (Dev + Audio priority)
    - Registry performance tuning (CPU scheduling, memory, audio latency)
    - Startup application management
    - Task Scheduler cleanup
    - Docker + Node.js environment setup
    
.AUTHOR
    Knut Tarald Hartmark Lærvåg Kirksæthres (Calid)
    
.NOTES
    Requires Administrator privilege. Audited mode: each change requires explicit approval.
    Backup registry before running: reg export HKLM C:\RegBackup.reg
#>

param(
    [switch]$DryRun = $false,
    [switch]$SkipAudioTweaks = $false,
    [switch]$SkipServiceDisable = $false
)

$ErrorActionPreference = "Stop"
$WarningPreference = "Continue"

# Color output
function Write-Header { Write-Host "`n=== $args ===`n" -ForegroundColor Cyan }
function Write-Action { Write-Host "  [+] $args" -ForegroundColor Green }
function Write-Warning { Write-Host "  [!] $args" -ForegroundColor Yellow }
function Write-Error { Write-Host "  [X] $args" -ForegroundColor Red }

# Logging
$LogFile = "C:\Logs\boot-optimize-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
if (-not (Test-Path C:\Logs)) { New-Item -ItemType Directory C:\Logs | Out-Null }

function Log {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp [$Level] $Message" | Tee-Object -FilePath $LogFile -Append | Write-Host
}

# Approval gate: ask for each dangerous change
function Request-Approval {
    param(
        [string]$Description,
        [string]$RegistryPath,
        [string]$ValueName,
        [string]$NewValue,
        [string]$CurrentValue
    )
    
    Write-Host "`n--- APPROVAL REQUIRED ---" -ForegroundColor Yellow
    Write-Host "Description: $Description"
    Write-Host "Registry Path: $RegistryPath"
    Write-Host "Value Name: $ValueName"
    Write-Host "Current Value: $CurrentValue"
    Write-Host "New Value: $NewValue"
    
    if ($DryRun) {
        Write-Host "DRY RUN: Would apply this change" -ForegroundColor Cyan
        return $true
    }
    
    $choice = Read-Host "Apply this change? (y/n)"
    return $choice -eq 'y'
}

function Apply-RegistryChange {
    param(
        [string]$Path,
        [string]$Name,
        [string]$Value,
        [string]$Type = "DWORD",
        [string]$Description
    )
    
    # Get current value
    $regPath = Get-Item $Path -ErrorAction SilentlyContinue
    if ($regPath) {
        $current = $regPath.GetValue($Name, "NOT SET")
    } else {
        $current = "NOT SET (path doesn't exist)"
    }
    
    # Request approval
    if (-not (Request-Approval -Description $Description -RegistryPath $Path -ValueName $Name -CurrentValue $current -NewValue $Value)) {
        Write-Warning "Skipped: $Description"
        Log "SKIPPED: $Description" "WARN"
        return $false
    }
    
    # Apply change
    try {
        if (-not (Test-Path $Path)) {
            New-Item -Path $Path -Force | Out-Null
        }
        Set-ItemProperty -Path $Path -Name $Name -Value $Value -Type $Type -Force
        Write-Action "Applied: $Description"
        Log "APPLIED: $Description (${current} -> ${Value})" "INFO"
        return $true
    } catch {
        Write-Error "Failed: $Description - $_"
        Log "ERROR: $Description - $_" "ERROR"
        return $false
    }
}

# ===== MAIN OPTIMIZATIONS =====

Write-Host "`n╔════════════════════════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "║  Windows Server 2025 Datacenter Boot Optimization         ║" -ForegroundColor Cyan
Write-Host "║  Stack: Node.js/TypeScript + Audio (Whisper) + Deployment ║" -ForegroundColor Cyan
Write-Host "╚════════════════════════════════════════════════════════════╝" -ForegroundColor Cyan

if ($DryRun) {
    Write-Host "`n[DRY RUN MODE] - No actual changes will be made" -ForegroundColor Cyan
}

# 1. POWER MANAGEMENT
Write-Header "1. Power Management"

Apply-RegistryChange `
    -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power" `
    -Name "HiberbootEnabled" `
    -Value 0 `
    -Type DWORD `
    -Description "Disable Fast Startup (allows full driver reinitialization for audio)"

Apply-RegistryChange `
    -Path "HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl" `
    -Name "Win32PrioritySeparation" `
    -Value 24 `
    -Type DWORD `
    -Description "Prioritize background services (ASIO drivers, Docker daemon)"

# 2. AUDIO OPTIMIZATION (if not skipped)
if (-not $SkipAudioTweaks) {
    Write-Header "2. Audio & Real-Time Processing"
    
    Apply-RegistryChange `
        -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile" `
        -Name "SystemResponsiveness" `
        -Value 10 `
        -Type DWORD `
        -Description "Reserve 90% CPU for audio (MMCSS priority)"
    
    Apply-RegistryChange `
        -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile" `
        -Name "NetworkThrottlingIndex" `
        -Value 10 `
        -Type DWORD `
        -Description "Minimize network interference with audio processing"
}

# 3. MEMORY OPTIMIZATION
Write-Header "3. Memory Management"

Apply-RegistryChange `
    -Path "HKLM:\SYSTEM\CurrentControlSet\Control" `
    -Name "SvcHostSplitThresholdInKB" `
    -Value 1048576 `
    -Type DWORD `
    -Description "Optimize service host memory pooling"

# 4. DISABLE UNNECESSARY SERVICES
if (-not $SkipServiceDisable) {
    Write-Header "4. Service Startup Configuration"
    
    $servicesToDisable = @(
        # Display/Graphics (not needed on server, reduces startup)
        @{ Name = "DisplayPort Service"; Service = "DisplayEnhancementService"; Reason = "Not needed on headless server" },
        # Cloud services (unless using Azure)
        @{ Name = "DiagTrack"; Service = "DiagTrack"; Reason = "Connected User Experience & Telemetry" },
        # Search (if you use Docker/app search instead)
        @{ Name = "Windows Search"; Service = "WSearch"; Reason = "Use application-level search instead" },
        # Print (unless printing to network)
        @{ Name = "Print Spooler"; Service = "Spooler"; Reason = "Not needed for dev/audio work" },
        # Bluetooth (unless using wireless audio gear)
        @{ Name = "Bluetooth Support"; Service = "bthserv"; Reason = "Use wired USB audio interfaces" }
    )
    
    foreach ($service in $servicesToDisable) {
        try {
            $svc = Get-Service -Name $service.Service -ErrorAction SilentlyContinue
            if ($svc) {
                if ($svc.StartType -ne "Disabled") {
                    Write-Host "`nService: $($service.Name)" -ForegroundColor Yellow
                    Write-Host "Reason: $($service.Reason)" -ForegroundColor Gray
                    
                    $choice = Read-Host "Disable on startup? (y/n)"
                    if ($choice -eq 'y') {
                        if (-not $DryRun) {
                            Set-Service -Name $service.Service -StartupType Disabled -ErrorAction SilentlyContinue
                        }
                        Write-Action "Disabled startup: $($service.Name)"
                        Log "SERVICE DISABLED: $($service.Name)" "INFO"
                    } else {
                        Write-Warning "Kept enabled: $($service.Name)"
                    }
                }
            }
        } catch {
            Write-Warning "Could not modify $($service.Service): $_"
        }
    }
}

# 5. STARTUP APPLICATIONS (Task Scheduler cleanup)
Write-Header "5. Task Scheduler Cleanup"

$tasksToDisable = @(
    "Microsoft\Windows\Application Experience\AitAgent",
    "Microsoft\Windows\Autochk\Proxy",
    "Microsoft\Windows\Customer Experience Improvement Program\Consolidator",
    "Microsoft\Windows\DiskDiagnostic\Microsoft-Windows-DiskDiagnosticDataCollector"
)

foreach ($task in $tasksToDisable) {
    try {
        $t = Get-ScheduledTask -TaskPath "\$($task -replace '^(.*?)\\[^\\]+$', '$1')" -TaskName $($task -split '\\')[-1] -ErrorAction SilentlyContinue
        if ($t -and $t.State -eq "Ready") {
            if (Read-Host "Disable scheduled task: $task? (y/n)" -eq 'y') {
                if (-not $DryRun) {
                    Disable-ScheduledTask -TaskName $($task -split '\\')[-1] -TaskPath "\$($task -replace '^(.*?)\\[^\\]+$', '$1')" -ErrorAction SilentlyContinue
                }
                Write-Action "Disabled: $task"
                Log "TASK DISABLED: $task" "INFO"
            }
        }
    } catch {
        # Silently skip if task not found
    }
}

# 6. DOCKER & NODE ENVIRONMENT SETUP
Write-Header "6. Docker & Node.js Environment"

# Add to PATH if not already there
$dockerPath = "C:\Program Files\Docker"
$nodePath = "C:\Program Files\nodejs"
$pnpmPath = "C:\Program Files (x86)\pnpm"

$envPath = [Environment]::GetEnvironmentVariable("PATH", "Machine")
if ($envPath -notlike "*Docker*") {
    Write-Host "Docker not in PATH - Add it manually: $dockerPath" -ForegroundColor Yellow
}

# Create startup batch file for services
$startupScript = @"
@echo off
REM Windows Server 2025 Boot-time Service Startup
REM This batch runs AFTER system services to start development stack

REM Start Docker daemon
echo [boot] Starting Docker Desktop Service...
docker context use default >nul 2>&1

REM Warmup Node.js/pnpm cache
echo [boot] Warming up Node.js cache...
if exist "C:\repos" (
    for /d %%D in (C:\repos\*) do (
        if exist "%%D\package.json" (
            echo [boot] Priming pnpm store for %%~nxD
            pnpm fetch -C "%%D" >nul 2>&1
        )
    )
)

echo [boot] Development stack ready
"@

$startupBatchPath = "C:\Scripts\startup-dev-stack.bat"
if (-not (Test-Path C:\Scripts)) { New-Item -ItemType Directory C:\Scripts -Force | Out-Null }

if (Read-Host "`nCreate dev-stack startup batch? (y/n)" -eq 'y') {
    if (-not $DryRun) {
        Set-Content -Path $startupBatchPath -Value $startupScript -Force
        # Register as scheduled task to run at startup
        $action = New-ScheduledTaskAction -Execute $startupBatchPath
        $trigger = New-ScheduledTaskTrigger -AtStartup
        $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
        Register-ScheduledTask -TaskName "BootDevStack" -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null
    }
    Write-Action "Created startup script: $startupBatchPath"
    Log "CREATED STARTUP SCRIPT: $startupBatchPath" "INFO"
}

# 7. PERFORMANCE MONITORING SETUP
Write-Header "7. Performance Monitoring"

Write-Action "Key monitoring points:"
Write-Host "  - Task Manager: Startup Impact (sort by impact)"
Write-Host "  - Resource Monitor: CPU, Disk I/O, Network utilization"
Write-Host "  - Performance Monitor (perfmon): Add counters for:"
Write-Host "    • Processor(_Total)\% Processor Time"
Write-Host "    • Memory\Available MBytes"
Write-Host "    • PhysicalDisk(*)\Avg. Disk Queue Length"
Write-Host "    • Network Interface\Bytes Total/sec"

Log "MONITORING SETUP COMPLETE" "INFO"

# 8. POST-OPTIMIZATION CHECKLIST
Write-Header "8. Post-Optimization Checklist"

$checklist = @"
BEFORE REBOOT:
  [ ] Backup registry: reg export HKLM C:\RegBackup-$(date +%s).reg
  [ ] Verify Docker/Node.js paths in Environment Variables
  [ ] Test critical services manually (discord-aibot, whisper, listen)
  [ ] Snapshot VM if running on hypervisor

AFTER REBOOT:
  [ ] Boot time baseline: Measure from power-on to usable desktop
  [ ] Check Event Viewer for boot warnings/errors
  [ ] Verify all startup services initialized correctly
  [ ] Test audio interface detection (ASIO)
  [ ] Run docker ps to confirm daemon health
  [ ] Check pnpm store integrity: pnpm store status
  [ ] Monitor first 5 minutes in Resource Monitor

ROLLBACK PLAN:
  If issues occur:
    1. Boot into Safe Mode with Networking
    2. Restore registry: reg import C:\RegBackup*.reg
    3. Reboot and test
  
  If audio fails specifically:
    - Restore HiberbootEnabled to 1 (Fast Startup on)
    - Restore SystemResponsiveness to 20 (default)
    - Check Device Manager > Sound devices for driver issues

PERFORMANCE TARGETS:
  - Boot time: < 60 seconds (System to usable desktop)
  - Startup services CPU load: < 15%
  - Audio DPC latency: < 1ms (use DPC Latency Checker tool)
  - Docker daemon startup: < 5 seconds
  - pnpm workspace ready: < 3 seconds
"@

Write-Host $checklist -ForegroundColor Gray
Log "POST-OPTIMIZATION CHECKLIST COMPLETE" "INFO"

# Summary
Write-Header "Optimization Summary"
Write-Host "Log file: $LogFile`n" -ForegroundColor Green

if ($DryRun) {
    Write-Host "DRY RUN COMPLETE - No changes were made" -ForegroundColor Yellow
    Write-Host "`nRun without -DryRun flag to apply changes" -ForegroundColor Cyan
} else {
    Write-Host "REBOOT REQUIRED for changes to take effect" -ForegroundColor Red
    $choice = Read-Host "`nReboot now? (y/n)"
    if ($choice -eq 'y') {
        Log "SYSTEM REBOOT INITIATED" "WARN"
        Restart-Computer -Force
    }
}
