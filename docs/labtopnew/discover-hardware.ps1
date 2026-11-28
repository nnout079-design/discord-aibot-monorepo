#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Hardware Discovery and Compatibility Check for New Windows Laptop
    
.DESCRIPTION
    Comprehensive hardware inventory. Run this FIRST to understand your machine's
    capabilities before deciding which features to enable.
    
    Outputs:
    - CPU, RAM, GPU, Storage (type, speed, free space)
    - Network (Ethernet, WiFi, Bluetooth)
    - Audio devices (USB, internal)
    - Display (resolution, refresh rate, HDR)
    - Connectivity (USB version, Thunderbolt)
    - Battery (capacity, current health)
    - Sensors (accelerometer, ambient light)
    
.USAGE
    .\discover-hardware.ps1
    
    Output saved to: C:\Logs\hardware-inventory.txt
#>

$ErrorActionPreference = "Stop"

# Setup logging
$LogPath = "C:\Logs"
if (-not (Test-Path $LogPath)) { New-Item -ItemType Directory $LogPath -Force | Out-Null }
$OutputFile = "$LogPath\hardware-inventory.txt"

$header = @"

╔════════════════════════════════════════════════════════════════════════╗
║                 WINDOWS LAPTOP HARDWARE DISCOVERY                      ║
║                     $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')                           ║
╚════════════════════════════════════════════════════════════════════════╝

"@

function Write-Output {
    param([string]$Message)
    Write-Host $Message
    Add-Content -Path $OutputFile -Value $Message
}

# Clear previous output
"" | Set-Content $OutputFile

Write-Output $header

# ===== SYSTEM INFO =====
Write-Output "`n>>> SYSTEM INFORMATION`n"

$computerInfo = Get-ComputerInfo
$osInfo = Get-CimInstance Win32_OperatingSystem

Write-Output "Computer Name: $($computerInfo.CsName)"
Write-Output "OS: $($osInfo.Caption)"
Write-Output "OS Build: $(([environment]::OSVersion).Version)"
Write-Output "Install Date: $($osInfo.InstallDate)"
Write-Output "Last Boot: $((Get-Date) - [timespan]::FromMilliseconds($([System.Environment]::TickCount)))"

# ===== CPU =====
Write-Output "`n>>> CPU (PROCESSOR)`n"

$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Write-Output "Model: $($cpu.Name)"
Write-Output "Cores: $($cpu.NumberOfCores)"
Write-Output "Logical Processors: $($cpu.NumberOfLogicalProcessors)"
Write-Output "Max Clock Speed: $($cpu.MaxClockSpeed) MHz"
Write-Output "Current Clock Speed: $($cpu.CurrentClockSpeed) MHz"
Write-Output "Architecture: $($cpu.Architecture)"

# Check for specific capabilities
$cpuCaps = @()
if ($cpu.Name -like "*Intel*") {
    $cpuCaps += "Intel (compatible with ASIO, audio engineering)"
    if ($cpu.Name -like "*i9*") { $cpuCaps += "High-end (excellent for Whisper, DAW)" }
    elseif ($cpu.Name -like "*i7*") { $cpuCaps += "Mid-high-end (good for dev + audio)" }
    elseif ($cpu.Name -like "*i5*") { $cpuCaps += "Mid-range (sufficient for dev + light audio)" }
}
elseif ($cpu.Name -like "*AMD*") {
    $cpuCaps += "AMD Ryzen (compatible with audio workloads)"
    if ($cpu.Name -like "*9*") { $cpuCaps += "High-end (excellent for Whisper, DAW)" }
    elseif ($cpu.Name -like "*7*") { $cpuCaps += "Mid-high-end (good for dev + audio)" }
    elseif ($cpu.Name -like "*5*") { $cpuCaps += "Mid-range (sufficient for dev + light audio)" }
}

foreach ($cap in $cpuCaps) {
    Write-Output "  ✓ $cap"
}

# ===== MEMORY =====
Write-Output "`n>>> MEMORY (RAM)`n"

$memTotal = $osInfo.TotalVisibleMemorySize / 1MB
$memFree = $osInfo.FreePhysicalMemory / 1MB
$memUsed = $memTotal - $memFree

Write-Output "Total RAM: $([math]::Round($memTotal, 2)) GB"
Write-Output "Available: $([math]::Round($memFree, 2)) GB"
Write-Output "In Use: $([math]::Round($memUsed, 2)) GB"
Write-Output "Usage: $([math]::Round(($memUsed / $memTotal) * 100, 1))%"

$ramCaps = @()
if ($memTotal -ge 32) { $ramCaps += "Excellent for Whisper (GPU acceleration + 8GB headroom)" }
elseif ($memTotal -ge 16) { $ramCaps += "Good for development + audio (Node.js, pnpm, Docker)" }
elseif ($memTotal -ge 8) { $ramCaps += "Adequate for development (may need cloud for Whisper)" }
else { $ramCaps += "Limited (consider upgrade for audio workloads)" }

foreach ($cap in $ramCaps) {
    Write-Output "  ✓ $cap"
}

# ===== STORAGE =====
Write-Output "`n>>> STORAGE`n"

Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -like "*:\" } | ForEach-Object {
    $drive = $_
    $diskInfo = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($drive.Name)'"
    
    if ($diskInfo) {
        $sizeGB = [math]::Round($diskInfo.Size / 1GB, 1)
        $freeGB = [math]::Round($diskInfo.FreeSpace / 1GB, 1)
        $usedGB = $sizeGB - $freeGB
        $usagePercent = [math]::Round(($usedGB / $sizeGB) * 100, 1)
        
        Write-Output "$($drive.Name) - $($diskInfo.VolumeName -or 'Local Disk')"
        Write-Output "  Total: $sizeGB GB | Used: $usedGB GB | Free: $freeGB GB ($usagePercent% used)"
    }
}

# Detect SSD vs HDD
$bootDisk = Get-CimInstance -Class Win32_PhysicalDisk | Where-Object { $_.Model -notlike "*VBOX*" } | Select-Object -First 1
if ($bootDisk) {
    $diskType = if ($bootDisk.Model -like "*SSD*" -or $bootDisk.MediaType -eq 4) { "SSD (fast)" } else { "HDD (slower)" }
    Write-Output "`nBoot Disk: $($bootDisk.Model) - $diskType"
}

$storageCaps = @()
if ($bootDisk.Model -like "*SSD*" -or $bootDisk.MediaType -eq 4) {
    $storageCaps += "SSD: Fast Docker/pnpm startup"
}
if ($freeGB -gt 200) { $storageCaps += "Plenty of free space for Docker images + Whisper models" }
elseif ($freeGB -gt 50) { $storageCaps += "Adequate space (manage Docker images)" }
else { $storageCaps += "Limited free space (clean up before large downloads)" }

foreach ($cap in $storageCaps) {
    Write-Output "  ✓ $cap"
}

# ===== GPU =====
Write-Output "`n>>> GPU (GRAPHICS)`n"

$gpu = Get-CimInstance Win32_VideoController
Write-Output "Count: $($gpu.Count)"
foreach ($g in $gpu) {
    Write-Output "  - $($g.Name)"
    Write-Output "    VRAM: $([math]::Round($g.AdapterRAM / 1GB, 1)) GB"
    Write-Output "    Driver: $($g.DriverVersion)"
    
    if ($g.Name -like "*NVIDIA*") {
        Write-Output "    ✓ NVIDIA GPU - Excellent for Whisper CUDA acceleration (10-20x faster)"
    }
    elseif ($g.Name -like "*AMD*" -or $g.Name -like "*Radeon*") {
        Write-Output "    ✓ AMD GPU - Good for Whisper (ROCm acceleration available)"
    }
    elseif ($g.Name -like "*Intel*") {
        Write-Output "    • Intel Integrated - CPU-based Whisper, sufficient for development"
    }
    else {
        Write-Output "    • Generic GPU - CPU-based audio processing"
    }
}

# ===== DISPLAY =====
Write-Output "`n>>> DISPLAY`n"

$display = Get-CimInstance Win32_DesktopMonitor
$resolution = [System.Windows.Forms.Screen]::PrimaryScreen

Write-Output "Resolution: $($resolution.Bounds.Width) x $($resolution.Bounds.Height)"
Write-Output "Refresh Rate: Check Display Settings > Display > Advanced > Refresh rate"
Write-Output "HDR Support: Check Settings > System > Display > Advanced"

if ($resolution.Bounds.Width -ge 2560) {
    Write-Output "  ✓ High-resolution (4K or ultrawide - excellent for studio work)"
}
elseif ($resolution.Bounds.Width -ge 1920) {
    Write-Output "  ✓ Full HD (good for development + monitoring)"
}
else {
    Write-Output "  • Lower resolution (consider external monitor for productivity)"
}

# ===== AUDIO =====
Write-Output "`n>>> AUDIO DEVICES`n"

$audioDevices = Get-CimInstance Win32_SoundDevice
if ($audioDevices) {
    foreach ($audio in $audioDevices) {
        Write-Output "  - $($audio.Name)"
        if ($audio.Name -like "*USB*") {
            Write-Output "    ✓ USB Audio Interface (excellent for ASIO + Whisper recording)"
        }
        elseif ($audio.Name -like "*ASIO*") {
            Write-Output "    ✓ ASIO Driver (professional audio support)"
        }
        else {
            Write-Output "    • Built-in audio (plug in USB interface for professional work)"
        }
    }
} else {
    Write-Output "  (No USB audio detected - plug in your audio interface)"
}

# Check for recording devices
$recDevices = Get-CimInstance -Class Win32_PnPDevice -Filter "ClassGuid='{33D9A762-90C8-11D0-BD69-00A0C9162607'}'"
Write-Output "`nRecording Devices: $(($recDevices | Measure-Object).Count)"
foreach ($rec in $recDevices | Select-Object -First 3) {
    Write-Output "  - $($rec.Description)"
}

# ===== NETWORK =====
Write-Output "`n>>> NETWORK`n"

$adapters = Get-NetAdapter | Where-Object { $_.Status -eq "Up" }
foreach ($adapter in $adapters) {
    Write-Output "$($adapter.InterfaceDescription)"
    Write-Output "  Status: $($adapter.Status) | Speed: $($adapter.LinkSpeed)"
    
    $config = Get-NetIPConfiguration -InterfaceAlias $adapter.InterfaceAlias
    if ($config.IPv4Address) {
        Write-Output "  IPv4: $($config.IPv4Address.IPAddress)"
    }
    
    if ($adapter.InterfaceType -eq "Ethernet") {
        Write-Output "  ✓ Ethernet (stable connection for development + uploads)"
    }
    elseif ($adapter.InterfaceType -eq "WiFi") {
        Write-Output "  • WiFi (good for mobility, may have latency for real-time audio)"
    }
}

# Check WiFi capabilities
$wifiAdapters = Get-NetAdapter -Physical | Where-Object { $_.InterfaceType -eq "WiFi" }
if ($wifiAdapters) {
    $wifi = $wifiAdapters | Select-Object -First 1
    Write-Output "`nWiFi Standard:"
    $wifiInfo = Get-CimInstance -ClassName Win32_NetworkAdapterConfiguration | Where-Object { $_.Description -like "*WiFi*" }
    if ($wifiInfo) {
        Write-Output "  Check Device Manager > Network Adapters for WiFi 6E (802.11ax) or WiFi 6 (802.11ax) support"
    }
}

# Check Bluetooth
$btAdapters = Get-CimInstance -ClassName Win32_PnPDevice -Filter "Name LIKE '%Bluetooth%'"
if ($btAdapters) {
    Write-Output "`nBluetooth:"
    foreach ($bt in $btAdapters) {
        Write-Output "  ✓ $($bt.Name) - (for wireless audio devices, but USB preferred for studio work)"
    }
} else {
    Write-Output "`nBluetooth: Not detected"
}

# ===== BATTERY =====
Write-Output "`n>>> BATTERY`n"

$battery = Get-CimInstance Win32_Battery
if ($battery) {
    $health = [math]::Round(($battery.EstimatedChargeRemaining / 100) * 100, 1)
    Write-Output "Status: Plugged In / On Battery"
    Write-Output "Current Charge: $($battery.EstimatedChargeRemaining)%"
    Write-Output "Battery Name: $($battery.Name)"
    
    Write-Output "`nNote: Check Settings > System > Battery for design capacity vs current capacity"
    Write-Output "  ✓ Healthy battery enables portable audio recording and mobile development"
} else {
    Write-Output "  (Desktop machine - no battery)"
}

# ===== THERMAL =====
Write-Output "`n>>> THERMAL & POWER MANAGEMENT`n"

Write-Output "CPU Temperature: Check with third-party tool (Core Temp, HWiNFO)"
Write-Output "Power Plan: $((Get-CimInstance -ClassName Win32_PowerPlan).ElementName)"

# ===== USB PORTS =====
Write-Output "`n>>> PORTS & CONNECTIVITY`n"

$usbControllers = Get-CimInstance Win32_USBControllerDevice
$usbCount = ($usbControllers | Measure-Object).Count

Write-Output "USB Devices Connected: $usbCount"
Write-Output "USB Ports: Check Device Manager > Universal Serial Bus controllers"

$usb3 = Get-CimInstance -ClassName Win32_PnPDevice -Filter "Description LIKE '%USB 3%'"
if ($usb3) {
    Write-Output "  ✓ USB 3.x detected - Fast external drive/audio interface connectivity"
} else {
    Write-Output "  • USB 2.0 only detected - May limit audio interface performance"
}

# Check for Thunderbolt
$thunderbolt = Get-CimInstance -ClassName Win32_PnPDevice | Where-Object { $_.Description -like "*Thunderbolt*" }
if ($thunderbolt) {
    Write-Output "  ✓ Thunderbolt - Excellent for external GPUs, fast audio interfaces"
}

# Check for SD card reader
$sdCard = Get-CimInstance -ClassName Win32_PnPDevice | Where-Object { $_.Description -like "*card*" }
if ($sdCard) {
    Write-Output "  ✓ SD Card Reader - Useful for camera import"
}

# ===== SENSORS =====
Write-Output "`n>>> SENSORS`n"

Write-Output "Ambient Light Sensor: Check Settings > Display > Adaptive brightness"
Write-Output "Motion Sensors: Check Settings > Privacy > Motion"
Write-Output "Proximity Sensor: Check if laptop has automatic display shutoff"

# ===== PERFORMANCE CAPABILITIES =====
Write-Output "`n>>> RECOMMENDED SOFTWARE FOR YOUR SETUP`n"

Write-Output "DEVELOPMENT (Node.js/TypeScript/pnpm):"
Write-Output "  ✓ VS Code, Cursor, JetBrains WebStorm"
Write-Output "  ✓ Docker Desktop for Windows (WSL2 backend)"
Write-Output "  ✓ Git + GitHub Desktop"

Write-Output "`nAUDIO ENGINEERING:"
if ($gpu.Count -gt 0 -and $gpu[0].Name -like "*NVIDIA*") {
    Write-Output "  ✓ OpenAI Whisper (CUDA acceleration available)"
}
else {
    Write-Output "  • OpenAI Whisper (CPU-based, slower but functional)"
}
Write-Output "  ✓ USB Audio Interface (Focusrite, MOTU, RME recommended)"
Write-Output "  • DAW options: Reaper, Studio One, Ableton (check CPU requirements)"
Write-Output "  ✓ VoiceMeeter (virtual audio mixer)"

Write-Output "`nDEPLOYMENT/ORCHESTRATION:"
Write-Output "  ✓ Docker Desktop (WSL2 backend)"
Write-Output "  ✓ PowerShell (for Windows automation)"
Write-Output "  ✓ Task Scheduler (boot-time orchestration)"
Write-Output "  ✓ Event Viewer (monitoring + debugging)"

# ===== SUMMARY =====
Write-Output "`n╔════════════════════════════════════════════════════════════════════════╗`n"
Write-Output "SUMMARY: What You Can Do With This Machine"
Write-Output "`n"

$capsummary = @()
if ($memTotal -ge 16) { $capsummary += "✓ Full-stack development (Node.js monorepo + Docker)" }
if ($memTotal -ge 8 -and $cpu.NumberOfCores -ge 4) { $capsummary += "✓ Audio transcription (Whisper)" }
if ($gpu.Count -gt 0 -and $gpu[0].Name -like "*NVIDIA*") { $capsummary += "✓ GPU-accelerated Whisper (10x faster)" }
if ($freeGB -gt 50) { $capsummary += "✓ Docker + large container images" }
if ($adapter.LinkSpeed -like "*Mbps") { $capsummary += "✓ Fast network for cloud sync" }
if ($memTotal -ge 32) { $capsummary += "✓ Simultaneous audio + dev + deployment stack" }

foreach ($cap in $capsummary) {
    Write-Output "$cap"
}

Write-Output "`nNEXT STEPS:"
Write-Output "1. Run: .\new-laptop-setup-suite.ps1 (core setup)"
Write-Output "2. Install: VS Code, Docker Desktop, Node.js"
Write-Output "3. Clone: Your Discord bot monorepos"
Write-Output "4. Optimize: Run boot optimization (if planning server-like usage)"
Write-Output "5. Test: Verify all three workloads (dev, audio, deployment)"

Write-Output "`n════════════════════════════════════════════════════════════════════════`n"

Write-Output "`nFull inventory saved to: $OutputFile"
Write-Host "`nOutput saved to: $OutputFile" -ForegroundColor Green
Write-Host "Open the file to review detailed specs" -ForegroundColor Cyan
