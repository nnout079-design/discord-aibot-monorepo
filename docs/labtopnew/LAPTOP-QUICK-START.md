# New Windows Laptop Setup — 5 Minute Quick Start

## Prerequisites
- Administrator access
- Internet connection
- 30 minutes for downloads + installations

## Step 1: Check Hardware (5 min)

Open PowerShell as Administrator and run:

```powershell
cd C:\
.\discover-hardware.ps1
```

This outputs a complete hardware inventory to `C:\Logs\hardware-inventory.txt`. Review it to understand your machine's capabilities.

---

## Step 2: Run Setup Suite (20 min)

Still in PowerShell, run:

```powershell
# Full setup (dev + audio + deployment)
.\new-laptop-setup-suite.ps1 -WorkMode "all"

# OR just development
.\new-laptop-setup-suite.ps1 -WorkMode "dev"

# OR dry-run (test without installing)
.\new-laptop-setup-suite.ps1 -DryRun
```

The script will:
- ✓ Create directories (C:\repos, C:\projects, C:\Logs)
- ✓ Set environment variables
- ✓ Install: Git, Node.js, pnpm, VS Code, Docker, Python, Whisper
- ✓ Configure Git and SSH
- ✓ Install VS Code extensions
- ✓ Clone your repos (soundproof, listen, airhornbot)
- ✓ Run `pnpm install` in each repo
- ✓ Optimize Windows startup services

---

## Step 3: Verify Everything Works (5 min)

Open **Windows Terminal** (new default shell) and test each workload:

### Development
```powershell
cd C:\repos\soundproof
node --version
pnpm --version
pnpm run build
```

### Audio
```powershell
python --version
python -c "import whisper; print('Whisper ready')"
```

### Deployment
```powershell
docker --version
docker ps
```

---

## Step 4: Manual Installations (If Needed)

Some tools require manual download:

### Docker Desktop
1. Download: https://www.docker.com/products/docker-desktop
2. Run installer
3. Enable **WSL2 backend** in Docker Settings
4. Restart

### GitHub SSH Key
```powershell
# Generate SSH key
ssh-keygen -t ed25519 -C "kthlke@github.com"

# Copy public key to clipboard
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub | Set-Clipboard

# Paste into GitHub Settings > SSH Keys
# https://github.com/settings/keys
```

### USB Audio Interface
1. Plug in your audio interface
2. Windows should auto-install drivers
3. Verify in: Settings > Sound > Advanced > Volume mixer

---

## Step 5: Optional — Boot Optimization

If planning to run this as a **24/7 server** or heavy multi-tasking:

```powershell
.\ws2025-boot-optimize.ps1 -DryRun     # Test first
.\ws2025-boot-optimize.ps1              # Apply optimizations
```

This provides:
- 40-50% faster boot time
- Audio DPC latency < 1ms (professional grade)
- Docker services auto-start at boot
- pnpm cache warmup

**Not needed for typical laptop development.**

---

## Quick Verification Checklist

```
[ ] Hardware specs understood (RAM, CPU, GPU, storage)
[ ] C:\repos directory exists and contains your cloned repos
[ ] pnpm workspaces installed (pnpm run build works)
[ ] Node.js CLI responds (node --version)
[ ] Docker running (docker ps returns a list)
[ ] Python/Whisper installed (whisper --version)
[ ] VS Code opens without errors
[ ] Git configured (git config --list)
[ ] SSH key generated and added to GitHub
[ ] Audio interface recognized in Windows Settings
```

---

## Troubleshooting

### PowerShell script won't run
```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

### "Access Denied" errors
- Run PowerShell **as Administrator**
- Right-click PowerShell icon > Run as administrator

### Docker won't start
- Ensure WSL2 backend is enabled in Docker Desktop settings
- Restart Docker Desktop
- Check: `wsl --list -v` (should show a distribution)

### pnpm install fails
```powershell
pnpm store prune  # Clean cache
pnpm install      # Try again
```

### Git clone fails
- Verify SSH key is added to GitHub
- Test: `ssh -T git@github.com`

### Whisper installation hangs
```powershell
pip install --upgrade pip
pip install openai-whisper
```

---

## What Gets Installed

| Tool | Purpose | Size | Time |
|------|---------|------|------|
| Git | Version control | 200MB | 2m |
| Node.js | JavaScript/TypeScript runtime | 200MB | 2m |
| pnpm | Fast package manager | 30MB | 1m |
| VS Code | Code editor | 500MB | 3m |
| Docker Desktop | Container orchestration | 1.5GB | 5m |
| Python 3.11 | Runtime for Whisper | 200MB | 2m |
| Whisper | Audio transcription | 500MB | 2m |
| Windows Terminal | Modern shell | 100MB | 1m |

**Total: ~3.5GB, ~20 minutes**

---

## Directory Structure After Setup

```
C:\
├── repos/                          # Your source code
│   ├── soundproof/                 # Gaming bot monorepo
│   ├── lkeff-listen/               # MCP-enabled bot
│   └── airhornbot/                 # Audio utility bot
├── projects/                       # Work files
│   ├── dev/                        # Development work
│   ├── audio/                      # Audio projects
│   └── temp/                       # Temporary files
├── Logs/                           # Setup + boot logs
├── Scripts/                        # PowerShell scripts
├── Backups/                        # Registry backups
└── docker/                         # Docker configs
    └── docker-compose-boot.yml    # (Optional) Service orchestration
```

---

## Environment Variables Set

After setup, these are available in any new PowerShell/CMD:

```
REPOS = C:\repos
PROJECTS = C:\projects
GITHUB_USERNAME = kthlke
WORKMODE = all|dev|audio|deployment
NODE_ENV = development
```

Access them:
```powershell
$env:REPOS
$env:PROJECTS
```

---

## Next Steps by Role

### Pure Developer
```powershell
cd $env:REPOS\soundproof
code .
pnpm run dev
```

### Audio Engineer
```powershell
# Record with Whisper
whisper recording.mp3 --model base --output_format vtt

# Or in Python script
import whisper
model = whisper.load_model("base")
result = model.transcribe("audio.mp3")
```

### DevOps / Orchestration
```powershell
# Use docker-compose-boot.yml
cd C:\docker
docker-compose -f docker-compose-boot.yml up -d

# Monitor services
docker ps
docker-compose logs -f soundproof
```

### All Three (Mobile Stack)
```powershell
# Dev + Audio transcription in background + Docker monitoring
# All running simultaneously on your laptop
```

---

## Support

- **Logs:** `C:\Logs\setup\setup-*.log`
- **Hardware:** `C:\Logs\hardware-inventory.txt`
- **Full guide:** `BOOT-OPTIMIZATION-GUIDE.md` (if using production mode)

---

**Setup Time: 25-35 minutes total**  
**Result: Full-stack development + audio + deployment ready** ⚓

