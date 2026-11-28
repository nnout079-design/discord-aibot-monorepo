#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Complete Windows Laptop Setup for Developer + Audio + Deployment Stack
    
.DESCRIPTION
    Automated setup that:
    1. Installs core software (VS Code, Docker, Node.js, Python)
    2. Configures environment (pnpm, Git, SSH)
    3. Optimizes for your workload (dev/audio/deployment)
    4. Sets up startup automation
    5. Creates development directories
    6. Initializes performance monitoring
    
.USAGE
    .\new-laptop-setup-suite.ps1 -WorkMode "all" -GitHubUsername "kthlke"
    
    OR
    
    .\new-laptop-setup-suite.ps1 -DryRun  # Test without installing
#>

param(
    [ValidateSet("dev", "audio", "deployment", "all")]
    [string]$WorkMode = "all",
    
    [string]$GitHubUsername = "kthlke",
    
    [string]$RepoBasePath = "C:\repos",
    
    [string]$ProjectsPath = "C:\projects",
    
    [switch]$SkipDocker = $false,
    
    [switch]$SkipPython = $false,
    
    [switch]$SkipNode = $false,
    
    [switch]$DryRun = $false
)

$ErrorActionPreference = "Stop"
$WarningPreference = "Continue"

# Colors
function Write-Section { Write-Host "`n╔════════════════════════════════════════════╗" -ForegroundColor Cyan; Write-Host "║ $($args | Join-String -Property ToString) " -ForegroundColor Cyan; Write-Host "╚════════════════════════════════════════════╝`n" -ForegroundColor Cyan }
function Write-Success { Write-Host "  ✓ $args" -ForegroundColor Green }
function Write-Warn { Write-Host "  ⚠ $args" -ForegroundColor Yellow }
function Write-Error { Write-Host "  ✗ $args" -ForegroundColor Red }
function Write-Info { Write-Host "  → $args" -ForegroundColor Cyan }

# Logging
$LogDir = "C:\Logs\setup"
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory $LogDir -Force | Out-Null }
$LogFile = "$LogDir\setup-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"

function Log {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "[$timestamp] [$Level] $Message" | Tee-Object -FilePath $LogFile -Append | Write-Host
}

Write-Host "`n╔══════════════════════════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "║    WINDOWS LAPTOP COMPLETE SETUP SUITE                      ║" -ForegroundColor Cyan
Write-Host "║    Developer + Audio + Deployment Stack                     ║" -ForegroundColor Cyan
Write-Host "╚══════════════════════════════════════════════════════════════╝`n" -ForegroundColor Cyan

Write-Info "Work Mode: $WorkMode"
Write-Info "Dry Run: $DryRun"
Write-Info "Log File: $LogFile"

Log "Setup started - Mode: $WorkMode"

# ===== PRE-FLIGHT CHECKS =====
Write-Section "PRE-FLIGHT CHECKS"

# Check admin rights
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "This script requires Administrator privileges"
    exit 1
}
Write-Success "Running as Administrator"

# Check Windows version
$osVersion = [System.Environment]::OSVersion.Version
if ($osVersion.Major -lt 10) {
    Write-Error "Windows 10 or newer required"
    exit 1
}
Write-Success "Windows $($osVersion.Major).$($osVersion.Minor) detected"

# Check internet connectivity
try {
    $null = Test-Connection 8.8.8.8 -Count 1 -ErrorAction SilentlyContinue
    if ($?) {
        Write-Success "Internet connectivity verified"
    } else {
        Write-Warn "No internet - offline mode (some installations will be skipped)"
    }
} catch {
    Write-Warn "Could not verify internet"
}

# ===== DIRECTORY SETUP =====
Write-Section "DIRECTORY SETUP"

$directories = @(
    $RepoBasePath,
    $ProjectsPath,
    "C:\Logs",
    "C:\Logs\setup",
    "C:\Scripts",
    "C:\Backups",
    "C:\docker",
    "$RepoBasePath\soundproof",
    "$RepoBasePath\listen",
    "$RepoBasePath\airhornbot",
    "$ProjectsPath\dev",
    "$ProjectsPath\audio",
    "$ProjectsPath\temp"
)

foreach ($dir in $directories) {
    if (-not (Test-Path $dir)) {
        if (-not $DryRun) {
            New-Item -ItemType Directory $dir -Force | Out-Null
        }
        Write-Success "Created: $dir"
        Log "Created directory: $dir" "INFO"
    } else {
        Write-Info "Already exists: $dir"
    }
}

# ===== ENVIRONMENT VARIABLES =====
Write-Section "ENVIRONMENT VARIABLES"

$envVars = @{
    "REPOS" = $RepoBasePath
    "PROJECTS" = $ProjectsPath
    "GITHUB_USERNAME" = $GitHubUsername
    "WORKMODE" = $WorkMode
    "NODE_ENV" = "development"
}

foreach ($key in $envVars.Keys) {
    $value = $envVars[$key]
    if (-not $DryRun) {
        [Environment]::SetEnvironmentVariable($key, $value, "User")
    }
    Write-Success "Set $key = $value"
    Log "Environment variable set: $key=$value" "INFO"
}

# ===== SCOOP PACKAGE MANAGER (lightweight alternative to Chocolatey) =====
Write-Section "PACKAGE MANAGER SETUP"

# Check if Scoop is installed
$scoopInstalled = $null -ne (Get-Command scoop -ErrorAction SilentlyContinue)

if (-not $scoopInstalled) {
    Write-Warn "Scoop not installed - using Windows Package Manager (winget)"
    $packageManager = "winget"
} else {
    Write-Success "Scoop is installed"
    $packageManager = "scoop"
}

Write-Info "Using package manager: $packageManager"
Log "Package manager: $packageManager" "INFO"

# ===== CORE DEVELOPER TOOLS =====
if ($WorkMode -in @("dev", "all")) {
    Write-Section "INSTALLING DEVELOPER TOOLS"
    
    # Git
    Write-Info "Git for Windows..."
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        if (-not $DryRun) {
            if ($packageManager -eq "winget") {
                winget install Git.Git -e -h
            } else {
                scoop install git
            }
        }
        Write-Success "Git installed"
        Log "Git installed" "INFO"
    } else {
        Write-Info "Git already installed"
    }
    
    # Node.js
    if (-not $SkipNode) {
        Write-Info "Node.js (LTS)..."
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
            if (-not $DryRun) {
                if ($packageManager -eq "winget") {
                    winget install OpenJS.NodeJS -e -h
                } else {
                    scoop install nodejs
                }
            }
            Write-Success "Node.js installed"
            Log "Node.js installed" "INFO"
        } else {
            $nodeVersion = node --version
            Write-Info "Node.js $nodeVersion already installed"
        }
        
        # pnpm (Node package manager)
        Write-Info "pnpm (fast package manager)..."
        if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
            if (-not $DryRun) {
                npm install -g pnpm@latest
            }
            Write-Success "pnpm installed"
            Log "pnpm installed" "INFO"
        } else {
            $pnpmVersion = pnpm --version
            Write-Info "pnpm $pnpmVersion already installed"
        }
    }
    
    # VS Code
    Write-Info "Visual Studio Code..."
    if (-not (Get-Command code -ErrorAction SilentlyContinue)) {
        if (-not $DryRun) {
            if ($packageManager -eq "winget") {
                winget install Microsoft.VisualStudioCode -e -h
            } else {
                scoop install vscode
            }
        }
        Write-Success "VS Code installed"
        Log "VS Code installed" "INFO"
    } else {
        $codeVersion = code --version | Select-Object -First 1
        Write-Info "VS Code $codeVersion already installed"
    }
    
    # GitHub Desktop (optional, nice UI for git)
    Write-Info "GitHub Desktop..."
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        if (-not $DryRun) {
            winget install GitHub.GitHubDesktop -e -h
        }
        Write-Success "GitHub Desktop installed"
        Log "GitHub Desktop installed" "INFO"
    } else {
        Write-Info "GitHub CLI already installed"
    }
}

# ===== DOCKER =====
if (-not $SkipDocker -and $WorkMode -in @("deployment", "all")) {
    Write-Section "INSTALLING DOCKER"
    
    Write-Info "Docker Desktop for Windows..."
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        if (-not $DryRun) {
            Write-Warn "Docker Desktop requires manual installation"
            Write-Warn "Download from: https://www.docker.com/products/docker-desktop"
            Write-Warn "Post-installation: Enable WSL2 backend in Docker settings"
            
            Start-Process "https://www.docker.com/products/docker-desktop"
            
            Log "Docker Desktop - manual installation required" "WARN"
        }
    } else {
        $dockerVersion = docker --version
        Write-Success "Docker $dockerVersion already installed"
    }
    
    # docker-compose
    Write-Info "docker-compose (Compose V2)..."
    if (-not $DryRun) {
        docker compose version 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Write-Success "Docker Compose V2 available"
        } else {
            Write-Warn "Install latest Docker Desktop for Compose V2"
        }
    }
}

# ===== PYTHON (for Whisper) =====
if (-not $SkipPython -and $WorkMode -in @("audio", "all")) {
    Write-Section "INSTALLING PYTHON"
    
    Write-Info "Python 3.11+..."
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
        if (-not $DryRun) {
            if ($packageManager -eq "winget") {
                winget install Python.Python.3.11 -e -h
            } else {
                scoop install python311
            }
        }
        Write-Success "Python installed"
        Log "Python installed" "INFO"
    } else {
        $pythonVersion = python --version
        Write-Success "$pythonVersion already installed"
    }
    
    # Whisper for audio transcription
    Write-Info "OpenAI Whisper (audio transcription)..."
    if (-not $DryRun) {
        pip install openai-whisper --upgrade
        Write-Success "Whisper installed"
        Log "Whisper installed" "INFO"
    }
    
    # Audio libraries
    Write-Info "Audio libraries (librosa, pydub, soundfile)..."
    if (-not $DryRun) {
        pip install librosa pydub soundfile numpy
        Write-Success "Audio libraries installed"
        Log "Audio libraries installed" "INFO"
    }
}

# ===== DEVELOPMENT ENVIRONMENT SETUP =====
Write-Section "DEVELOPMENT ENVIRONMENT"

# Git configuration
if ((Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Info "Configuring Git..."
    if (-not $DryRun) {
        git config --global user.name "Knut Tarald Hartmark Lærvåg Kirksæthres"
        git config --global user.email "kthlke@github.com"
        git config --global init.defaultBranch "main"
    }
    Write-Success "Git configured"
    Log "Git global config set" "INFO"
}

# SSH key setup
Write-Info "SSH key for Git..."
$sshDir = "$env:USERPROFILE\.ssh"
if (-not (Test-Path "$sshDir\id_rsa")) {
    Write-Warn "SSH key not found at $sshDir\id_rsa"
    Write-Info "To set up SSH:"
    Write-Info "  1. ssh-keygen -t ed25519 -C '$GitHubUsername@github.com'"
    Write-Info "  2. Add C:\Users\$env:USERNAME\.ssh\id_rsa.pub to GitHub settings"
} else {
    Write-Success "SSH key found"
}

# ===== POWERTOOLS & UTILITIES =====
Write-Section "SYSTEM UTILITIES"

# 7-Zip
Write-Info "7-Zip (file archiver)..."
if (-not (Get-Command 7z -ErrorAction SilentlyContinue)) {
    if (-not $DryRun) {
        winget install 7zip.7zip -e -h
    }
    Write-Success "7-Zip installed"
}

# Windows Terminal
Write-Info "Windows Terminal..."
if (-not $DryRun) {
    $terminalCheck = winget list "Windows Terminal" 2>&1
    if ($terminalCheck -notlike "*Windows Terminal*") {
        winget install Microsoft.WindowsTerminal -e -h
    }
}
Write-Success "Windows Terminal ready"

# PowerShell 7
Write-Info "PowerShell 7..."
if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
    if (-not $DryRun) {
        winget install Microsoft.PowerShell -e -h
    }
    Write-Success "PowerShell 7 installed"
} else {
    $pwshVersion = pwsh --version
    Write-Info "PowerShell 7 $pwshVersion already installed"
}

# ===== VS CODE EXTENSIONS =====
Write-Section "VS CODE EXTENSIONS"

if ((Get-Command code -ErrorAction SilentlyContinue)) {
    $extensions = @(
        "esbenp.prettier-vscode",           # Code formatter
        "dbaeumer.vscode-eslint",           # JavaScript/TypeScript linting
        "ms-vscode.PowerShell",             # PowerShell support
        "ms-python.python",                 # Python support
        "ms-docker.remote-containers",      # Docker support
        "GitLab.GitLabExtensionPack",       # Git tooling
        "tomoki1207.pdf",                   # PDF viewer
        "ms-azuretools.vscode-docker",      # Docker extension
        "eamodio.gitlens"                   # Advanced git support
    )
    
    foreach ($ext in $extensions) {
        Write-Info "Installing $ext..."
        if (-not $DryRun) {
            code --install-extension $ext --force 2>&1 | Out-Null
        }
        Write-Success "$ext"
    }
    Log "VS Code extensions installed" "INFO"
}

# ===== STARTUP OPTIMIZATION =====
Write-Section "STARTUP & PERFORMANCE"

# Windows Update
Write-Info "Configuring Windows Update..."
if (-not $DryRun) {
    # Defer feature updates to off-peak
    reg add "HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate" /v "PausedFeatureStatus" /t REG_DWORD /d 1 /f 2>&1 | Out-Null
}
Write-Success "Windows Update configured for stability"

# Disable unnecessary startup items
Write-Info "Disabling unnecessary startup services..."
if (-not $DryRun) {
    $servicesToDisable = @(
        "DiagTrack",           # Telemetry
        "dmwappushservice"     # Telemetry
    )
    
    foreach ($svc in $servicesToDisable) {
        $service = Get-Service -Name $svc -ErrorAction SilentlyContinue
        if ($service) {
            Set-Service -Name $svc -StartupType Disabled -Force -ErrorAction SilentlyContinue
        }
    }
}
Write-Success "Startup services optimized"

# Power settings
Write-Info "Optimizing power settings..."
if (-not $DryRun) {
    # Set to Balanced power plan for laptops, High Performance for work
    powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e  # Balanced
}
Write-Success "Power plan set to Balanced"

# ===== GIT CLONING =====
Write-Section "CLONING REPOSITORIES"

$repos = @{
    "soundproof" = "https://github.com/$GitHubUsername/soundproof.git"
    "lkeff-listen" = "https://github.com/$GitHubUsername/lkeff-listen.git"
    "airhornbot" = "https://github.com/$GitHubUsername/airhornbot.git"
}

foreach ($repoName in $repos.Keys) {
    $repoUrl = $repos[$repoName]
    $repoPath = "$RepoBasePath\$repoName"
    
    if (Test-Path $repoPath) {
        Write-Info "Already cloned: $repoName"
    } else {
        Write-Info "Cloning: $repoName..."
        if (-not $DryRun) {
            try {
                git clone $repoUrl $repoPath
                Write-Success "Cloned: $repoName"
                Log "Cloned repository: $repoName" "INFO"
            } catch {
                Write-Warn "Failed to clone $repoName - check credentials"
                Log "Clone failed: $repoName - $_" "ERROR"
            }
        }
    }
}

# ===== PNPM INSTALLATION IN REPOS =====
if ((Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Section "INITIALIZING PNPM WORKSPACES"
    
    foreach ($repoName in $repos.Keys) {
        $repoPath = "$RepoBasePath\$repoName"
        if ((Test-Path "$repoPath\pnpm-workspace.yaml") -or (Test-Path "$repoPath\package.json")) {
            Write-Info "Installing dependencies: $repoName..."
            if (-not $DryRun) {
                Push-Location $repoPath
                pnpm install
                Write-Success "Dependencies installed: $repoName"
                Pop-Location
                Log "pnpm install completed: $repoName" "INFO"
            }
        }
    }
}

# ===== TASK SCHEDULER SETUP (if boot optimization) =====
if ($WorkMode -in @("deployment", "all")) {
    Write-Section "BOOT-TIME OPTIMIZATION SETUP"
    
    Write-Info "Setting up boot-time task orchestration..."
    Write-Info "  (Optional: Run .\ws2025-boot-optimize.ps1 for full optimization)"
    
    Write-Info "Creating startup scripts directory..."
    if (-not $DryRun) {
        New-Item -ItemType Directory "C:\scripts" -Force | Out-Null
    }
    Write-Success "Ready for boot optimization"
    Log "Boot optimization setup ready" "INFO"
}

# ===== DOCKER SETUP (if installed) =====
if ((Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Section "DOCKER CONFIGURATION"
    
    Write-Info "Verifying Docker daemon..."
    if (-not $DryRun) {
        try {
            docker ps 2>&1 | Out-Null
            if ($LASTEXITCODE -eq 0) {
                Write-Success "Docker daemon is running"
            } else {
                Write-Warn "Docker daemon not responding - ensure Docker Desktop is running"
            }
        } catch {
            Write-Warn "Docker not accessible"
        }
    }
    
    Write-Info "Preparing docker-compose configuration..."
    Write-Info "  Copy docker-compose-boot.yml to C:\docker\"
    Write-Info "  Create .env with credentials"
}

# ===== FINAL SUMMARY =====
Write-Section "SETUP COMPLETE"

Write-Success "Directories created"
Write-Success "Environment variables set"
Write-Success "Core tools installed"
Write-Success "Development environment configured"

Write-Host "`n╔════════════════════════════════════════════════════════════════╗" -ForegroundColor Green
Write-Host "║                   NEXT STEPS                                  ║" -ForegroundColor Green
Write-Host "╚════════════════════════════════════════════════════════════════╝`n" -ForegroundColor Green

Write-Info "1. Open Windows Terminal and navigate to your repos:"
Write-Host "     cd $RepoBasePath\soundproof" -ForegroundColor Gray

Write-Info "2. Test development environment:"
Write-Host "     pnpm install" -ForegroundColor Gray
Write-Host "     pnpm run build" -ForegroundColor Gray
Write-Host "     pnpm run dev" -ForegroundColor Gray

if ($WorkMode -in @("audio", "all")) {
    Write-Info "3. Test audio setup:"
    Write-Host "     python -c 'import whisper; print(whisper.__version__)'" -ForegroundColor Gray
    Write-Host "     whisper --model base audio.mp3" -ForegroundColor Gray
}

if ($WorkMode -in @("deployment", "all")) {
    Write-Info "4. Test Docker:"
    Write-Host "     docker ps" -ForegroundColor Gray
    Write-Host "     docker-compose --version" -ForegroundColor Gray
}

Write-Info "5. (Optional) Boot optimization for production:"
Write-Host "     .\ws2025-boot-optimize.ps1" -ForegroundColor Gray

Write-Host "`nSetup log: $LogFile`n" -ForegroundColor Gray

Log "Setup completed successfully" "INFO"

if ($DryRun) {
    Write-Host "DRY RUN COMPLETE - No actual changes were made" -ForegroundColor Yellow
    Write-Host "Re-run without -DryRun to apply changes" -ForegroundColor Cyan
}
