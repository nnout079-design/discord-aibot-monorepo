# New Windows Laptop — Complete Reference Guide

**For:** Knut Tarald Hartmark Lærvåg Kirksæthres  
**Machine:** New Windows Laptop (Developer + Audio + Deployment)  
**Date:** September 2026

---

## Table of Contents

1. [Setup Overview](#setup-overview)
2. [Post-Setup Configuration](#post-setup-configuration)
3. [Development Workflow](#development-workflow)
4. [Audio Engineering](#audio-engineering)
5. [Deployment & Orchestration](#deployment--orchestration)
6. [Optimization Strategies](#optimization-strategies)
7. [Troubleshooting](#troubleshooting)
8. [Maintenance](#maintenance)

---

## Setup Overview

### What the Setup Scripts Do

**discover-hardware.ps1**
- Inventories CPU, RAM, GPU, storage, network, audio devices
- Assesses capabilities for dev/audio/deployment
- Creates hardware report → `C:\Logs\hardware-inventory.txt`

**new-laptop-setup-suite.ps1**
- Installs all required tools (Git, Node.js, Python, Docker)
- Configures environment variables and Git
- Clones your monorepos (soundproof, listen, airhornbot)
- Installs pnpm dependencies in each repo
- Sets up VS Code with extensions

**ws2025-boot-optimize.ps1** (optional, for production/24-7 use)
- Optimizes Windows registry for performance
- Disables unnecessary services
- Prioritizes audio drivers (MMCSS)
- Reduces boot time 40-50%

---

## Post-Setup Configuration

### 1. GitHub SSH Keys

SSH key generation was included in setup, but verify it worked:

```powershell
# Check if key exists
Test-Path $env:USERPROFILE\.ssh\id_ed25519

# If not, create it
ssh-keygen -t ed25519 -C "kthlke@github.com"

# Copy to clipboard
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub | Set-Clipboard

# Add to GitHub: https://github.com/settings/keys
```

### 2. Git Credentials

```powershell
# Verify configuration
git config --list

# Update if needed
git config --global user.name "Knut Tarald Hartmark Lærvåg Kirksæthres"
git config --global user.email "kthlke@github.com"
git config --global core.editor "code"  # VS Code as default editor
```

### 3. Docker Desktop Configuration

**Critical: Enable WSL2 Backend**

1. Open Docker Desktop
2. Settings (gear icon)
3. Resources > WSL Integration
4. ✓ Enable WSL 2 backend
5. ✓ Enable integration with: Default (and any extra distributions)

**Verify:**
```powershell
docker --version
docker run hello-world
```

### 4. VS Code Setup

Open VS Code and configure:

**Settings (Ctrl+,)**
```json
{
    "editor.formatOnSave": true,
    "editor.defaultFormatter": "esbenp.prettier-vscode",
    "[python]": {
        "editor.defaultFormatter": "ms-python.python"
    },
    "python.linting.enabled": true,
    "python.linting.pylintEnabled": true,
    "terminal.integrated.shell.windows": "C:\\Program Files\\PowerShell\\7\\pwsh.exe"
}
```

**Extensions Tab** → Verify these are installed:
- Prettier (code formatter)
- ESLint (JavaScript linting)
- Python (Python support)
- Docker (Docker support)
- PowerShell (PS support)
- GitLens (Git integration)

### 5. USB Audio Interface Setup

**If you have an external audio interface:**

```powershell
# Check detected audio devices
Get-CimInstance Win32_SoundDevice

# Verify in Windows Sound settings
Settings > Sound > Volume mixer
# Your interface should appear in "Apps" section
```

**ASIO Driver (if supported by your interface):**
- Download from manufacturer (Focusrite, MOTU, RME, etc.)
- Install drivers
- Verify in Control Panel > Sound & Audio Devices

### 6. Whisper Model Download

Choose model based on your hardware:

```powershell
# tiny (39M, fast CPU)
whisper --model tiny audio.mp3

# base (141M, good balance)
whisper --model base audio.mp3

# small (244M, more accurate)
whisper --model small audio.mp3

# medium (769M, very accurate, needs 16GB+ RAM)
whisper --model medium audio.mp3

# large (2.9GB, highest accuracy, needs 24GB+ RAM + GPU recommended)
whisper --model large audio.mp3
```

Models download to `~\.cache\whisper\` on first use.

**GPU Acceleration (if NVIDIA):**
```powershell
# Install CUDA
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu118

# Verify
python -c "import torch; print(torch.cuda.is_available())"

# Whisper will auto-use GPU if available
whisper --model base audio.mp3 --device 0
```

---

## Development Workflow

### Cloned Repositories

After setup, you should have:

```
C:\repos\
├── soundproof/           # Discord gaming bot
│   ├── src/
│   ├── package.json
│   └── pnpm-workspace.yaml
├── lkeff-listen/         # MCP-enabled bot
│   ├── src/
│   ├── package.json
│   └── ...
└── airhornbot/           # Audio utility
    ├── src/
    ├── package.json
    └── ...
```

### Daily Development

```powershell
# Start your day
cd C:\repos\soundproof
code .

# In VS Code terminal:
pnpm install              # If dependencies changed
pnpm run build            # Compile TypeScript
pnpm run dev              # Start dev server
pnpm run test             # Run test suite
pnpm run lint             # Check code style
```

### Adding Dependencies

```powershell
cd C:\repos\soundproof

# Add to this package only
pnpm add lodash

# Add to workspace root
pnpm add -w some-package

# Add dev dependency
pnpm add -D @types/node

# Update all dependencies
pnpm update
pnpm store status         # Verify store health
```

### Monorepo Packages

View your workspace structure:

```powershell
cd C:\repos\soundproof
pnpm ls -a                # List all packages
pnpm run --filter soundproof-core build  # Run command in specific package
```

### Git Workflow

```powershell
cd C:\repos\soundproof

# Create feature branch
git checkout -b feature/my-feature

# Commit changes
git add .
git commit -m "feat: add new feature"

# Push
git push origin feature/my-feature

# Create PR on GitHub
```

---

## Audio Engineering

### Recording with Whisper

**Simple transcription:**
```powershell
whisper "C:\projects\audio\meeting.mp3" --model base --output_format vtt
```

**Full options:**
```powershell
whisper audio.mp3 `
  --model base `
  --language English `
  --output_format vtt `
  --output_dir C:\projects\audio\transcripts `
  --verbose True
```

**Python script for batch processing:**
```python
import whisper
import glob

model = whisper.load_model("base")

for audio_file in glob.glob("C:/projects/audio/*.mp3"):
    print(f"Transcribing {audio_file}...")
    result = model.transcribe(audio_file)
    
    with open(audio_file.replace(".mp3", ".txt"), "w") as f:
        f.write(result["text"])
    
    print(f"  → {audio_file.replace('.mp3', '.txt')}")
```

### Real-Time Audio Recording

Using Discord.js (in soundproof bot context):

```javascript
// Your bot records audio from Discord voice channel
// → Saved to C:\projects\audio\recordings\
// → Automatically transcribed by Whisper
// → Results logged back to Discord
```

### ASIO Audio Input

For professional audio interface:

```python
# Test ASIO device detection
import sounddevice as sd
print(sd.query_devices())  # Lists all devices

# Find your ASIO device by name
# Use it in your recording script

# Example: Record from ASIO device
import sounddevice as sd
import soundfile as sf

# Record 30 seconds at 44.1kHz
recording = sd.rec(int(44100 * 30), samplerate=44100, channels=2, device=2)
sd.wait()
sf.write('recording.wav', recording, 44100)
```

### Audio Processing Pipeline

```
USB Audio Interface
         ↓
    Soundproof Discord Bot (captures voice)
         ↓
    WAV file saved to C:\projects\audio\
         ↓
    Whisper transcription
         ↓
    Text output to Discord
         ↓
    Optional: Further processing (NLP, storage)
```

---

## Deployment & Orchestration

### Docker Basics

```powershell
# List running containers
docker ps

# See all containers (including stopped)
docker ps -a

# Check logs
docker logs container-name

# Execute command in container
docker exec -it container-name bash

# Stop a container
docker stop container-name

# Remove a container
docker rm container-name
```

### Docker Compose (Multi-Service)

If using `docker-compose-boot.yml`:

```powershell
cd C:\docker

# Start all services
docker-compose -f docker-compose-boot.yml up -d

# View logs
docker-compose logs -f soundproof

# Restart a service
docker-compose restart listen-bot

# Stop everything
docker-compose down

# Clean up volumes (careful!)
docker-compose down -v
```

### Building Images

For your own projects:

```powershell
cd C:\repos\soundproof

# Build image
docker build -t soundproof:latest .

# Run container
docker run -d `
  -e DISCORD_TOKEN=your-token `
  -e DATABASE_URL=postgres://... `
  soundproof:latest

# Tag for registry
docker tag soundproof:latest your-registry/soundproof:latest
docker push your-registry/soundproof:latest
```

### Kubernetes (if needed later)

Windows Laptop → Docker Desktop includes Kubernetes:

```powershell
# Enable Kubernetes in Docker Desktop Settings

# Verify
kubectl version

# Deploy your app
kubectl apply -f deployment.yaml
```

---

## Optimization Strategies

### Performance Monitoring

**Task Manager (Ctrl+Shift+Esc)**
- Processes: Which apps use most CPU/RAM
- Performance: CPU, Memory, GPU, Disk real-time graphs
- Startup: What slows down boot

**Disk Space**
```powershell
# Check Docker disk usage
docker system df

# Clean up unused images/containers
docker system prune

# Check pnpm cache size
pnpm store status
```

**Memory**
```powershell
# Top memory consumers
Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 10

# If memory low, restart Docker
Stop-Service -Name "com.docker.service"
Start-Service -Name "com.docker.service"
```

### Development Environment Optimization

**VS Code Performance**
- Disable unnecessary extensions
- Use Remote development for large projects
- Close unused terminals/files

**pnpm Optimization**
```powershell
# Clean up broken packages
pnpm store prune

# Verify store health
pnpm store status

# Force re-download dependencies
pnpm install --force
```

**Docker Performance**
- Allocate enough CPU cores (Settings > Resources)
- Allocate enough memory (8GB+ recommended)
- Use WSL2 backend (faster than Hyper-V)
- Keep images up-to-date

### Battery/Power (If Laptop)

**Power Settings**
```powershell
# Check current power plan
powercfg /getactivescheme

# List available plans
powercfg /list

# Set to Power Saver when unplugged
powercfg /change monitor-timeout-ac 15  # 15 min plugged
powercfg /change monitor-timeout-dc 5   # 5 min battery
```

---

## Troubleshooting

### Docker Won't Start

```powershell
# Restart Docker service
net stop com.docker.service
net start com.docker.service

# Or restart Docker Desktop application
# Settings > Troubleshoot > Restart Docker Desktop

# Check if WSL2 is enabled
wsl --list -v
# Should show: * Ubuntu (or your distro)

# If WSL2 isn't installed:
wsl --install
wsl --set-default-version 2
```

### pnpm Install Fails

```powershell
# Clear cache
pnpm store prune

# Delete node_modules and lock files
rm -r node_modules pnpm-lock.yaml

# Reinstall
pnpm install

# If still fails, check internet
ping 1.1.1.1
```

### Git Authentication Issues

```powershell
# Test SSH connection
ssh -T git@github.com

# If fails, verify key is added to GitHub
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub

# Or use HTTPS with credentials
git clone https://github.com/username/repo.git
# Windows will prompt for GitHub token or password
```

### Whisper Hangs / Slow

```powershell
# If CPU-bound and slow:
# 1. Download smaller model (--model tiny)
# 2. If GPU available, verify it's being used:
python -c "import torch; print(torch.cuda.is_available())"

# 3. Process audio in batches instead of all at once

# If GPU shows False, install CUDA:
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu118
```

### Out of Disk Space

```powershell
# Check space
Get-PSDrive C

# Free up Docker stuff
docker system prune -a

# Clean pnpm cache
pnpm store prune

# Find large files
Get-ChildItem -Path C:\ -Recurse -ErrorAction SilentlyContinue | Sort-Object Length -Descending | Select-Object -First 20 | Format-Table @{Label="Size (MB)";Expression={[math]::Round($_.Length/1MB,2)}}, FullName
```

### Port Already in Use

```powershell
# Find what's using port (e.g., 3000)
Get-NetTCPConnection -LocalPort 3000 | Format-List

# Or using netstat
netstat -ano | findstr :3000

# Kill process
Stop-Process -Id <PID> -Force
```

---

## Maintenance

### Weekly

```powershell
# Check for updates
pnpm update --interactive

# Review Docker logs for errors
docker-compose logs | grep ERROR

# Clean up old files in C:\projects\temp
Get-ChildItem C:\projects\temp -recurse -force | Where-Object {$_.LastWriteTime -lt (get-date).AddDays(-7)} | Remove-Item -Force
```

### Monthly

```powershell
# Update VS Code and extensions
# (Auto-updates, but check manually: Help > Check for Updates)

# Update Node.js (if LTS version bumped)
node --version

# Backup repositories
Compress-Archive -Path C:\repos -DestinationPath "C:\Backups\repos-$(Get-Date -Format 'yyyyMMdd').zip"

# Review storage usage
docker system df
pnpm store status
Get-PSDrive C
```

### Quarterly

```powershell
# Full system update
winget upgrade --all

# Prune Docker system
docker system prune -a

# Rebuild pnpm cache
pnpm store prune

# Windows Update
Settings > Update & Security > Check for updates
```

---

## File Locations Reference

| What | Where |
|------|-------|
| Your code | `C:\repos\*` |
| Projects/work | `C:\projects\*` |
| Whisper audio | `C:\projects\audio\*` |
| Whisper models | `C:\Users\<you>\.cache\whisper\` |
| Docker images | `C:\ProgramData\Docker\` |
| VS Code settings | `C:\Users\<you>\AppData\Roaming\Code\User\` |
| Node modules | `C:\repos\<project>\node_modules\` |
| pnpm store | `C:\Users\<you>\.pnpm-store\` |
| Logs | `C:\Logs\*` |
| Backups | `C:\Backups\*` |

---

## Environment Variables

Set during setup, available globally:

```powershell
$env:REPOS              # C:\repos
$env:PROJECTS           # C:\projects
$env:GITHUB_USERNAME    # kthlke
$env:WORKMODE           # all|dev|audio|deployment
$env:NODE_ENV           # development
```

Access in scripts:
```powershell
Write-Host $env:REPOS
```

---

## Quick Commands Cheat Sheet

```powershell
# Development
cd $env:REPOS\soundproof
code .
pnpm run dev

# Audio
whisper recording.mp3 --model base
python audio_processor.py

# Deployment
docker-compose ps
docker logs -f soundproof

# System
Get-Process | Sort-Object WorkingSet -Descending | Select-Object -First 10
Get-PSDrive
Task Manager (Ctrl+Shift+Esc)

# Maintenance
pnpm store status
docker system df
winget list
```

---

## Support Resources

- **Microsoft Learn:** https://learn.microsoft.com/windows
- **Node.js Docs:** https://nodejs.org/docs
- **pnpm:** https://pnpm.io
- **Docker:** https://docs.docker.com
- **OpenAI Whisper:** https://github.com/openai/whisper
- **Discord.js:** https://discord.js.org

---

**Status:** ✅ Setup Complete  
**Last Updated:** September 2026  
**Next Review:** After first month of use

