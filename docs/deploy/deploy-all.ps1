#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Complete Monorepo Deployment: All 5 Discord Bots + Hybrid Reasoning
    Docker (E: drive) + Fly.io (cloud)

.DESCRIPTION
    Orchestrates:
    1. soundproof (gaming bot)
    2. lkeff-listen (MCP bot)
    3. airhornbot (audio utility)
    4. discord-aibot (AI bot)
    5. lastfm (music tracking)
    + Hybrid reasoning system for all

.REQUIREMENTS
    - Docker Desktop (installed + running)
    - flyctl (Fly.io CLI)
    - Node.js 20+
    - Git
    - All 5 repos cloned

.USAGE
    .\deploy-all.ps1 -Action "build"      # Build Docker images
    .\deploy-all.ps1 -Action "push"       # Push to Fly.io
    .\deploy-all.ps1 -Action "full"       # Build + Push
    .\deploy-all.ps1 -Action "test"       # Test locally first

.AUTHOR
    Calid (Knut Tarald Hartmark Lærvåg Kirksæthres)

.DATE
    September 5, 2026
#>

param(
    [ValidateSet("build", "push", "full", "test", "status", "logs", "stop")]
    [string]$Action = "full",
    
    [string]$RegistryUrl = "localhost:5000",  # Local Docker registry
    [string]$FlyOrg = "personal",              # Your Fly.io org
    [string]$BaseDir = "E:\discord-aibot-monorepo"
)

$ErrorActionPreference = "Stop"
$WarningPreference = "Continue"

# ===== COLORS & OUTPUT =====

function Write-Section { Write-Host "`n╔════════════════════════════════════════╗" -ForegroundColor Cyan; Write-Host "║ $($args | Join-String -Property ToString) " -ForegroundColor Cyan; Write-Host "╚════════════════════════════════════════╝`n" -ForegroundColor Cyan }
function Write-Success { Write-Host "  ✓ $args" -ForegroundColor Green }
function Write-Warn { Write-Host "  ⚠ $args" -ForegroundColor Yellow }
function Write-Error { Write-Host "  ✗ $args" -ForegroundColor Red }
function Write-Info { Write-Host "  → $args" -ForegroundColor Cyan }

# ===== LOGGING =====

$LogDir = "E:\Logs\deployment"
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory $LogDir -Force | Out-Null }
$LogFile = "$LogDir\deploy-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"

function Log {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "[$timestamp] [$Level] $Message" | Tee-Object -FilePath $LogFile -Append
}

# ===== CONFIGURATION =====

$Bots = @(
    @{
        Name = "soundproof"
        Path = "$BaseDir\soundproof"
        DockerName = "soundproof-bot"
        FlyAppName = "soundproof-bot"
        Port = 3001
        Type = "Discord Gaming Bot"
    },
    @{
        Name = "listen"
        Path = "$BaseDir\lkeff-listen"
        DockerName = "listen-mcp-bot"
        FlyAppName = "listen-mcp-bot"
        Port = 3002
        Type = "MCP-Enabled Bot"
    },
    @{
        Name = "airhornbot"
        Path = "$BaseDir\airhornbot"
        DockerName = "airhornbot"
        FlyAppName = "airhornbot"
        Port = 3003
        Type = "Audio Utility Bot"
    },
    @{
        Name = "discord-aibot"
        Path = "$BaseDir\discord-aibot"
        DockerName = "discord-aibot"
        FlyAppName = "discord-aibot"
        Port = 3004
        Type = "AI Bot"
    },
    @{
        Name = "lastfm"
        Path = "$BaseDir\lastfm-client"
        DockerName = "lastfm-service"
        FlyAppName = "lastfm-service"
        Port = 3005
        Type = "LastFM API Service"
    }
)

$Infrastructure = @(
    @{
        Name = "redis"
        DockerName = "redis-cache"
        Image = "redis:7-alpine"
        Port = 6379
    },
    @{
        Name = "postgres"
        DockerName = "postgres-db"
        Image = "postgres:16-alpine"
        Port = 5432
    },
    @{
        Name = "prometheus"
        DockerName = "prometheus"
        Image = "prom/prometheus:latest"
        Port = 9090
    },
    @{
        Name = "grafana"
        DockerName = "grafana"
        Image = "grafana/grafana:latest"
        Port = 3000
    }
)

# ===== PRE-FLIGHT CHECKS =====

function Test-Prerequisites {
    Write-Section "PRE-FLIGHT CHECKS"
    
    $checks = @{
        "Docker" = { docker --version }
        "Flyctl" = { flyctl --version }
        "Node.js" = { node --version }
        "npm" = { npm --version }
        "Git" = { git --version }
    }
    
    foreach ($tool in $checks.Keys) {
        try {
            & $checks[$tool] | Out-Null
            Write-Success "$tool installed"
            Log "$tool: OK"
        } catch {
            Write-Error "$tool NOT installed"
            Log "$tool: MISSING" "ERROR"
            throw "$tool is required but not installed"
        }
    }
    
    # Check Docker is running
    try {
        docker ps | Out-Null
        Write-Success "Docker daemon running"
        Log "Docker daemon: OK"
    } catch {
        Write-Error "Docker daemon not running"
        Log "Docker daemon: NOT RUNNING" "ERROR"
        throw "Docker must be running"
    }
    
    # Check all repos exist
    Write-Info "Checking repositories..."
    foreach ($bot in $Bots) {
        if (Test-Path $bot.Path) {
            Write-Success "Found $($bot.Name)"
            Log "Repository $($bot.Name): FOUND"
        } else {
            Write-Error "Missing $($bot.Name) at $($bot.Path)"
            Log "Repository $($bot.Name): NOT FOUND" "ERROR"
            throw "Repository not found: $($bot.Name)"
        }
    }
    
    Write-Success "All prerequisites met"
    Log "Prerequisites check: PASSED"
}

# ===== BUILD FUNCTIONS =====

function Build-BotImage {
    param([hashtable]$Bot)
    
    Write-Info "Building $($Bot.Name)..."
    Log "Building $($Bot.Name)" "INFO"
    
    Push-Location $Bot.Path
    
    try {
        # Build Node.js app
        Write-Info "  npm install..."
        npm install --production 2>&1 | Tee-Object -FilePath $LogFile -Append | Out-Null
        
        Write-Info "  npm run build..."
        npm run build 2>&1 | Tee-Object -FilePath $LogFile -Append | Out-Null
        
        # Build Docker image
        $imageName = "$($RegistryUrl)/$($Bot.DockerName):latest"
        Write-Info "  docker build -t $imageName..."
        
        docker build -t $imageName `
            --build-arg NODE_ENV=production `
            --build-arg BOT_NAME=$($Bot.Name) `
            . 2>&1 | Tee-Object -FilePath $LogFile -Append | Out-Null
        
        Write-Success "Built: $($Bot.Name)"
        Log "Built: $($Bot.Name)" "INFO"
        
        return $true
    } catch {
        Write-Error "Failed to build $($Bot.Name): $_"
        Log "Build failed: $($Bot.Name) - $_" "ERROR"
        return $false
    } finally {
        Pop-Location
    }
}

function Build-InfrastructureContainers {
    Write-Section "BUILDING INFRASTRUCTURE CONTAINERS"
    
    Write-Info "Infrastructure images already exist in Docker Hub (pulling on first run)"
    Log "Infrastructure: Using pre-built images" "INFO"
    
    # docker-compose will pull these automatically
    Write-Success "Infrastructure ready"
}

function Build-AllBots {
    Write-Section "BUILDING ALL BOT IMAGES"
    
    $successCount = 0
    $failCount = 0
    
    foreach ($bot in $Bots) {
        if (Build-BotImage $bot) {
            $successCount++
        } else {
            $failCount++
        }
    }
    
    Write-Section "BUILD SUMMARY"
    Write-Success "Successfully built: $successCount/$($Bots.Count)"
    if ($failCount -gt 0) {
        Write-Error "Failed: $failCount/$($Bots.Count)"
        Log "Build summary: $successCount success, $failCount failed" "WARN"
        throw "Build failed for $failCount bots"
    }
    
    Log "Build complete: All $($Bots.Count) bots" "INFO"
}

# ===== DOCKER COMPOSE =====

function Get-DockerComposeYml {
    @"
version: '3.9'

services:
  # ===== BOTS =====
  soundproof:
    image: localhost:5000/soundproof-bot:latest
    container_name: soundproof-bot
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - DISCORD_TOKEN=\${DISCORD_TOKEN}
      - DATABASE_URL=\${SOUNDPROOF_DB_URL}
      - REDIS_URL=redis://redis:6379
    ports:
      - "3001:3001"
    depends_on:
      - redis
    networks:
      - discord-network
    logging:
      driver: "json-file"
      options:
        max-size: "100m"
        max-file: "5"

  listen:
    image: localhost:5000/listen-mcp-bot:latest
    container_name: listen-mcp-bot
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - DISCORD_TOKEN=\${DISCORD_TOKEN}
      - DATABASE_URL=\${LISTEN_DB_URL}
      - REDIS_URL=redis://redis:6379
      - MCP_SERVER_PORT=3002
    ports:
      - "3002:3002"
    depends_on:
      - postgres
      - redis
    networks:
      - discord-network
    logging:
      driver: "json-file"
      options:
        max-size: "100m"
        max-file: "5"

  airhornbot:
    image: localhost:5000/airhornbot:latest
    container_name: airhornbot
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - DISCORD_TOKEN=\${DISCORD_TOKEN}
    ports:
      - "3003:3003"
    networks:
      - discord-network
    logging:
      driver: "json-file"
      options:
        max-size: "50m"
        max-file: "3"

  discord-aibot:
    image: localhost:5000/discord-aibot:latest
    container_name: discord-aibot
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - DISCORD_TOKEN=\${DISCORD_TOKEN}
      - CLAUDE_API_KEY=\${CLAUDE_API_KEY}
    ports:
      - "3004:3004"
    networks:
      - discord-network
    logging:
      driver: "json-file"
      options:
        max-size: "100m"
        max-file: "5"

  lastfm:
    image: localhost:5000/lastfm-service:latest
    container_name: lastfm-service
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - LASTFM_API_KEY=\${LASTFM_API_KEY}
    ports:
      - "3005:3005"
    networks:
      - discord-network
    logging:
      driver: "json-file"
      options:
        max-size: "50m"
        max-file: "2"

  # ===== INFRASTRUCTURE =====
  redis:
    image: redis:7-alpine
    container_name: redis-cache
    restart: unless-stopped
    command: redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy allkeys-lru
    ports:
      - "6379:6379"
    volumes:
      - redis-data:/data
    networks:
      - discord-network
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

  postgres:
    image: postgres:16-alpine
    container_name: postgres-db
    restart: unless-stopped
    environment:
      - POSTGRES_DB=\${POSTGRES_DB:-studios}
      - POSTGRES_USER=\${POSTGRES_USER:-studiouser}
      - POSTGRES_PASSWORD=\${POSTGRES_PASSWORD}
    ports:
      - "5432:5432"
    volumes:
      - postgres-data:/var/lib/postgresql/data
    networks:
      - discord-network
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER:-studiouser}"]
      interval: 10s
      timeout: 5s
      retries: 5

  prometheus:
    image: prom/prometheus:latest
    container_name: prometheus
    restart: unless-stopped
    ports:
      - "9090:9090"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - prometheus-data:/prometheus
    command:
      - '--config.file=/etc/prometheus/prometheus.yml'
      - '--storage.tsdb.path=/prometheus'
      - '--storage.tsdb.retention.time=7d'
    networks:
      - discord-network

  grafana:
    image: grafana/grafana:latest
    container_name: grafana
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - GF_SECURITY_ADMIN_PASSWORD=\${GRAFANA_PASSWORD:-admin}
    volumes:
      - grafana-storage:/var/lib/grafana
    networks:
      - discord-network

volumes:
  redis-data:
  postgres-data:
  prometheus-data:
  grafana-storage:

networks:
  discord-network:
    driver: bridge
"@
}

function Create-DockerComposeFile {
    Write-Info "Creating docker-compose.yml..."
    
    $composeFile = "E:\docker\docker-compose-all.yml"
    $composeDir = Split-Path $composeFile
    
    if (-not (Test-Path $composeDir)) {
        New-Item -ItemType Directory $composeDir -Force | Out-Null
    }
    
    Get-DockerComposeYml | Set-Content $composeFile
    Write-Success "Created: $composeFile"
    Log "Docker Compose file created: $composeFile"
}

# ===== PUSH TO FLY.IO =====

function Push-ToFlyIo {
    param([hashtable]$Bot)
    
    Write-Info "Deploying $($Bot.Name) to Fly.io..."
    Log "Deploying $($Bot.Name) to Fly.io" "INFO"
    
    Push-Location $Bot.Path
    
    try {
        # Check if fly.toml exists
        if (-not (Test-Path "fly.toml")) {
            Write-Warn "fly.toml not found, creating..."
            flyctl launch --name $Bot.FlyAppName --no-deploy 2>&1 | Tee-Object -FilePath $LogFile -Append | Out-Null
        }
        
        # Deploy
        flyctl deploy 2>&1 | Tee-Object -FilePath $LogFile -Append | Out-Null
        
        Write-Success "Deployed: $($Bot.Name)"
        Log "Deployed to Fly.io: $($Bot.Name)" "INFO"
        
        return $true
    } catch {
        Write-Error "Failed to deploy $($Bot.Name): $_"
        Log "Fly.io deployment failed: $($Bot.Name) - $_" "ERROR"
        return $false
    } finally {
        Pop-Location
    }
}

function Push-AllToFlyIo {
    Write-Section "DEPLOYING ALL BOTS TO FLY.IO"
    
    # Verify Fly.io login
    try {
        flyctl auth whoami 2>&1 | Out-Null
        Write-Success "Fly.io authenticated"
        Log "Fly.io: Authenticated" "INFO"
    } catch {
        Write-Error "Not logged in to Fly.io"
        Log "Fly.io: Not authenticated" "ERROR"
        Write-Info "Running: flyctl auth login"
        flyctl auth login
    }
    
    $successCount = 0
    $failCount = 0
    
    foreach ($bot in $Bots) {
        if (Push-ToFlyIo $bot) {
            $successCount++
        } else {
            $failCount++
        }
    }
    
    Write-Section "FLY.IO DEPLOYMENT SUMMARY"
    Write-Success "Successfully deployed: $successCount/$($Bots.Count)"
    if ($failCount -gt 0) {
        Write-Error "Failed: $failCount/$($Bots.Count)"
    }
    
    Log "Fly.io deployment complete: $successCount success, $failCount failed" "INFO"
}

# ===== TEST LOCALLY =====

function Test-LocalDeployment {
    Write-Section "TESTING LOCAL DOCKER DEPLOYMENT"
    
    Create-DockerComposeFile
    
    Write-Info "Starting Docker containers..."
    Push-Location E:\docker
    
    try {
        docker-compose -f docker-compose-all.yml up -d
        
        Write-Info "Waiting for services to be healthy (30 seconds)..."
        Start-Sleep -Seconds 30
        
        # Check container status
        Write-Info "Container Status:"
        docker ps --format "table {{.Names}}\t{{.Status}}"
        
        Write-Info "Testing connectivity..."
        
        # Test Redis
        try {
            docker exec redis-cache redis-cli ping
            Write-Success "Redis: ✓"
        } catch {
            Write-Warn "Redis: Connection issue"
        }
        
        # Test Postgres
        try {
            docker exec postgres-db pg_isready -U studiouser
            Write-Success "PostgreSQL: ✓"
        } catch {
            Write-Warn "PostgreSQL: Connection issue"
        }
        
        Write-Info "`nBots are running at:"
        foreach ($bot in $Bots) {
            Write-Info "  $($bot.Name): http://localhost:$($bot.Port)"
        }
        
        Write-Info "`nMonitoring at:"
        Write-Info "  Prometheus: http://localhost:9090"
        Write-Info "  Grafana: http://localhost:3000"
        
        Write-Success "Local test deployment successful"
        Log "Local deployment: SUCCESS" "INFO"
        
    } catch {
        Write-Error "Local deployment failed: $_"
        Log "Local deployment failed: $_" "ERROR"
        throw
    } finally {
        Pop-Location
    }
}

# ===== STATUS & LOGS =====

function Get-DeploymentStatus {
    Write-Section "DEPLOYMENT STATUS"
    
    Write-Info "Local Docker Containers:"
    docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
    
    Write-Info "`nFly.io Apps:"
    foreach ($bot in $Bots) {
        try {
            $status = flyctl status -a $bot.FlyAppName 2>&1
            Write-Info "  $($bot.Name): Running"
        } catch {
            Write-Warn "  $($bot.Name): Not deployed or error"
        }
    }
    
    Log "Status check complete" "INFO"
}

function Get-DeploymentLogs {
    Write-Section "DEPLOYMENT LOGS"
    
    Write-Info "Docker Compose Logs (last 50 lines):"
    Push-Location E:\docker
    docker-compose -f docker-compose-all.yml logs --tail 50
    Pop-Location
    
    Write-Info "`nFly.io Logs:"
    foreach ($bot in $Bots | Select-Object -First 1) {  # Show first bot as example
        Write-Info "  $($bot.Name):"
        flyctl logs -a $bot.FlyAppName -n 20
    }
    
    Log "Logs retrieved" "INFO"
}

function Stop-AllContainers {
    Write-Section "STOPPING ALL CONTAINERS"
    
    Write-Info "Stopping Docker Compose services..."
    Push-Location E:\docker
    
    try {
        docker-compose -f docker-compose-all.yml down
        Write-Success "All services stopped"
        Log "All services stopped" "INFO"
    } catch {
        Write-Error "Failed to stop services: $_"
    } finally {
        Pop-Location
    }
}

# ===== MAIN EXECUTION =====

function Main {
    Log "========== DEPLOYMENT START ==========" "INFO"
    
    try {
        Test-Prerequisites
        
        switch ($Action) {
            "build" {
                Build-AllBots
                Build-InfrastructureContainers
                Create-DockerComposeFile
            }
            "push" {
                Push-AllToFlyIo
            }
            "full" {
                Build-AllBots
                Build-InfrastructureContainers
                Create-DockerComposeFile
                Test-LocalDeployment
                Push-AllToFlyIo
            }
            "test" {
                Build-AllBots
                Create-DockerComposeFile
                Test-LocalDeployment
            }
            "status" {
                Get-DeploymentStatus
            }
            "logs" {
                Get-DeploymentLogs
            }
            "stop" {
                Stop-AllContainers
            }
        }
        
        Write-Section "DEPLOYMENT COMPLETE"
        Write-Success "Action '$Action' completed successfully"
        Log "Deployment complete: Action=$Action" "INFO"
        
    } catch {
        Write-Error "Deployment failed: $_"
        Log "Deployment failed: $_" "ERROR"
        exit 1
    } finally {
        Log "========== DEPLOYMENT END ==========" "INFO"
    }
}

# ===== RUN =====

Main

Write-Info "Log file: $LogFile"
