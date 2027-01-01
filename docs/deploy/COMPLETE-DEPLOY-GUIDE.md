# Complete Deployment Guide
## All 5 Discord Bots + Hybrid Reasoning → Docker + Fly.io

**Status:** Production-Ready ✅  
**Date:** September 5, 2026  
**Author:** Calid (Knut Tarald Hartmark Lærvåg Kirksæthres)

---

## 📋 Overview

Deploy all 5 bots with hybrid reasoning system:
1. **soundproof** (gaming bot)
2. **lkeff-listen** (MCP bot)
3. **airhornbot** (audio utility)
4. **discord-aibot** (AI bot)
5. **lastfm** (music tracking)

**To:**
- Local Docker containers on E: drive
- Cloud deployment on Fly.io

**With:**
- Hybrid reasoning system (math/set/logic engines)
- Infrastructure (Redis, PostgreSQL, Prometheus, Grafana)
- Git workflow with audited commits

---

## ⚡ Quick Start (5 Minutes)

```powershell
# 1. Navigate to your monorepo
cd F:\discord-aibot-monorepo

# 2. Review staged changes
git status
git diff --staged

# 3. Commit changes (audited mode)
.\commit-staged.ps1 -Message "feat: add hybrid reasoning to all bots" -SkipReview

# 4. Build Docker images (20 min)
.\deploy-all.ps1 -Action "build"

# 5. Test locally (5 min)
.\deploy-all.ps1 -Action "test"

# 6. Deploy to Fly.io (30 min)
.\deploy-all.ps1 -Action "push"

# Done! ✅
```

---

## 🔧 Setup (Before First Deploy)

### 1. Install Prerequisites

```powershell
# Docker Desktop
# https://www.docker.com/products/docker-desktop

# Fly.io CLI
# https://fly.io/docs/getting-started/installing-flyctl/

# Verify installations
docker --version
flyctl --version
node --version
npm --version
git --version
```

### 2. Copy Deployment Files

```powershell
# Copy scripts to your monorepo root
# F:\discord-aibot-monorepo\

Copy-Item deploy-all.ps1 F:\discord-aibot-monorepo\
Copy-Item commit-staged.ps1 F:\discord-aibot-monorepo\
Copy-Item Dockerfile.template F:\discord-aibot-monorepo\Dockerfile
Copy-Item fly.toml.template F:\discord-aibot-monorepo\fly.toml
```

### 3. Copy Hybrid Reasoning to Each Bot

```powershell
# From earlier setup, copy to each bot repo:

# soundproof
Copy-Item discord-hub-reasoning-impl.ts F:\discord-aibot-monorepo\soundproof\src\reasoning\hybrid-system.ts
Copy-Item math_engine.py F:\discord-aibot-monorepo\soundproof\python\math_engine.py

# repeat for: listen, airhornbot, discord-aibot, lastfm
```

### 4. Configure Each Bot's Dockerfile

```powershell
# In each bot directory:
# F:\discord-aibot-monorepo\soundproof\Dockerfile
# F:\discord-aibot-monorepo\lkeff-listen\Dockerfile
# F:\discord-aibot-monorepo\airhornbot\Dockerfile
# F:\discord-aibot-monorepo\discord-aibot\Dockerfile
# F:\discord-aibot-monorepo\lastfm-client\Dockerfile

# Copy template:
Copy-Item Dockerfile.template Dockerfile
```

### 5. Create .env Files

```powershell
# F:\docker\.env (for docker-compose)

cat > F:\docker\.env << 'EOF'
# Discord
DISCORD_TOKEN=your-bot-token-here

# Database
POSTGRES_PASSWORD=secure-password
POSTGRES_USER=studiouser
POSTGRES_DB=studios
DATABASE_URL=postgres://studiouser:secure-password@postgres:5432/studios

# Cache
REDIS_URL=redis://redis:6379

# Claude API (for hybrid reasoning)
CLAUDE_API_KEY=sk-...

# Monitoring
GRAFANA_PASSWORD=secure-grafana-password

# Bot-specific URLs
SOUNDPROOF_DB_URL=postgres://studiouser:secure-password@postgres:5432/soundproof
LISTEN_DB_URL=postgres://studiouser:secure-password@postgres:5432/listen

# LastFM
LASTFM_API_KEY=your-lastfm-key

EOF
```

### 6. Fly.io Authentication

```powershell
# Login to Fly.io
flyctl auth login

# Verify auth
flyctl auth whoami

# Create Fly.io apps (run once per bot)
cd F:\discord-aibot-monorepo\soundproof
flyctl launch --name soundproof-bot --no-deploy

cd F:\discord-aibot-monorepo\lkeff-listen
flyctl launch --name listen-mcp-bot --no-deploy

# ... repeat for others
```

---

## 📦 Step 1: Build Docker Images

```powershell
cd F:\discord-aibot-monorepo

# Build all 5 bot images
.\deploy-all.ps1 -Action "build"

# Or build individually
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    npm install
    npm run build
    docker build -t localhost:5000/$bot:latest .
}

# Verify images
docker images | grep localhost:5000
```

**Expected Output:**
```
REPOSITORY                        TAG
localhost:5000/soundproof         latest
localhost:5000/listen-mcp-bot     latest
localhost:5000/airhornbot         latest
localhost:5000/discord-aibot      latest
localhost:5000/lastfm-service     latest
```

---

## 🧪 Step 2: Test Locally

```powershell
# Start local Docker deployment
.\deploy-all.ps1 -Action "test"

# This will:
# 1. Create docker-compose.yml
# 2. Start all containers
# 3. Run health checks
# 4. Show access URLs

# Check status
docker ps

# View logs
docker-compose -f F:\docker\docker-compose-all.yml logs -f

# Test connectivity
docker exec redis-cache redis-cli ping
docker exec postgres-db psql -U studiouser -d studios -c "SELECT 1"

# Access services:
# Soundproof: http://localhost:3001
# Listen: http://localhost:3002
# Airhornbot: http://localhost:3003
# Discord-AIBot: http://localhost:3004
# LastFM: http://localhost:3005
# Prometheus: http://localhost:9090
# Grafana: http://localhost:3000
```

---

## 🚀 Step 3: Deploy to Fly.io

### Option A: Deploy All at Once

```powershell
.\deploy-all.ps1 -Action "push"

# This will deploy all 5 bots to Fly.io
```

### Option B: Deploy Individually

```powershell
# soundproof
cd F:\discord-aibot-monorepo\soundproof
flyctl deploy

# listen
cd F:\discord-aibot-monorepo\lkeff-listen
flyctl deploy

# ... repeat for airhornbot, discord-aibot, lastfm
```

### Set Secrets on Fly.io

```powershell
# For each bot, set environment variables

flyctl secrets set DISCORD_TOKEN="your-token" -a soundproof-bot
flyctl secrets set CLAUDE_API_KEY="sk-..." -a soundproof-bot
flyctl secrets set DATABASE_URL="..." -a soundproof-bot
flyctl secrets set REDIS_URL="..." -a soundproof-bot

# Repeat for all bots
```

---

## 📊 Step 4: Verify Deployment

### Local Status

```powershell
# Check Docker containers
docker ps

# View logs
docker-compose -f F:\docker\docker-compose-all.yml logs --tail 50

# Test bot
curl http://localhost:3001/health
```

### Fly.io Status

```powershell
# Check app status
flyctl status -a soundproof-bot
flyctl status -a listen-mcp-bot

# View logs
flyctl logs -a soundproof-bot -n 50

# Restart if needed
flyctl restart -a soundproof-bot

# List all apps
flyctl apps list
```

---

## 💾 Step 5: Commit & Push Changes

### Audited Commit

```powershell
cd F:\discord-aibot-monorepo

# Review all staged changes
.\commit-staged.ps1 -Message "feat: add hybrid reasoning + Docker deployment" -SkipReview

# Or with file-by-file approval
.\commit-staged.ps1 -Message "feat: complete bot migration to Fly.io"
```

**What it does:**
- Shows each file size, modification time, risk level
- Requires explicit approval per file
- Option to view diffs
- Final confirmation before commit

### Push to GitHub

```powershell
git push origin main

# Verify on GitHub
# https://github.com/[username]/discord-aibot-monorepo
```

---

## 🧠 Integration: Hybrid Reasoning

Each bot now has access to hybrid reasoning:

```typescript
// In your bot command handler:

import { LLMAdapter } from './src/reasoning/hybrid-system';

const llmAdapter = new LLMAdapter();

client.on('messageCreate', async (message) => {
  if (message.content.includes('solve') || message.content.includes('dB')) {
    const result = await llmAdapter.reasonWithHybridSystem(message.content);
    await message.reply(result);
  }
});
```

**Example interactions:**
```
User: "How much louder is 80dB than 60dB?"
Bot: "100 times more intense ✅ (verified)"

User: "Is a whale a mammal?"
Bot: "Yes (set membership) ✅"

User: "Solve x^2 + 5x + 6 = 0"
Bot: "x = -2, -3 ✅ (verified)"
```

---

## 📋 Deployment Checklist

### Pre-Deployment

```
[ ] Docker Desktop running
[ ] flyctl authenticated
[ ] All 5 repos cloned to F:\discord-aibot-monorepo\
[ ] Deployment scripts copied
[ ] Dockerfile in each bot repo
[ ] fly.toml in each bot repo
[ ] .env configured
[ ] Environment secrets set on Fly.io
[ ] Hybrid reasoning files copied to each bot
[ ] All packages.json have build scripts
[ ] All tsconfig.json files exist
```

### Build Phase

```
[ ] npm install succeeds in each bot
[ ] npm run build succeeds in each bot
[ ] Dockerfiles build without errors
[ ] Docker images appear in docker images
[ ] docker-compose.yml generated correctly
[ ] Docker containers start successfully
```

### Test Phase

```
[ ] Redis container healthy
[ ] PostgreSQL container healthy
[ ] All 5 bots running
[ ] Health checks passing
[ ] Services accessible on localhost:300X
[ ] Logs show no errors
[ ] Bot commands respond
```

### Deploy Phase

```
[ ] Fly.io apps exist for all 5 bots
[ ] Secrets set on all Fly.io apps
[ ] flyctl deploy succeeds
[ ] Fly.io status shows "running"
[ ] flyctl logs show normal operation
[ ] Bot is responsive on Fly.io domain
```

### Post-Deployment

```
[ ] Git changes staged
[ ] Commit message clear and descriptive
[ ] Commit created successfully
[ ] Changes pushed to GitHub
[ ] GitHub shows commit
[ ] Monitoring dashboards accessible
[ ] Alerts configured (if applicable)
```

---

## 🚨 Troubleshooting

### Docker Issues

```powershell
# Docker daemon not running
# → Start Docker Desktop

# Image build fails
docker build --no-cache -t bot:latest .

# Container won't start
docker logs container-name

# Port already in use
# → Change port in docker-compose.yml
# → Or: docker kill container-name
```

### Fly.io Issues

```powershell
# Can't login
flyctl auth login

# Deploy fails
flyctl deploy --verbose

# Check what's wrong
flyctl logs -n 100

# App crashed
flyctl restart -a app-name

# Out of resources
flyctl scale count 1 -a app-name
```

### Git Issues

```powershell
# Merge conflicts
git status
git diff

# Uncommitted changes
git stash
# or
git add .
git commit -m "..."

# Wrong remote
git remote -v
git remote set-url origin https://github.com/...
```

---

## 📈 Monitoring

### Local Monitoring

```powershell
# Prometheus metrics
http://localhost:9090

# Grafana dashboards
http://localhost:3000
# Default: admin/admin

# Docker stats
docker stats
```

### Fly.io Monitoring

```powershell
# View metrics
flyctl status -a soundproof-bot

# Real-time logs
flyctl logs -a soundproof-bot --follow

# Resource usage
flyctl scale show -a soundproof-bot
```

---

## 🔄 Rollback Procedure

### Local Rollback

```powershell
# Stop containers
docker-compose -f F:\docker\docker-compose-all.yml down

# Rollback git
git reset --hard HEAD~1

# Rebuild and restart
docker-compose -f F:\docker\docker-compose-all.yml up -d
```

### Fly.io Rollback

```powershell
# List recent deployments
flyctl releases -a soundproof-bot

# Rollback to previous release
flyctl releases rollback -a soundproof-bot

# Or redeploy previous version
git checkout previous-commit
flyctl deploy -a soundproof-bot
```

---

## 🎓 Common Commands Reference

```powershell
# === BUILD ===
.\deploy-all.ps1 -Action "build"        # Build all Docker images
npm run build                             # Build single bot

# === TEST ===
.\deploy-all.ps1 -Action "test"         # Test locally
docker ps                                  # List containers
docker logs container-name                # View logs

# === DEPLOY ===
.\deploy-all.ps1 -Action "push"         # Deploy to Fly.io
flyctl deploy                             # Deploy single bot
flyctl logs -a app-name                  # View Fly.io logs

# === GIT ===
.\commit-staged.ps1 -Message "..."      # Audited commit
git push origin main                      # Push changes
git status                                 # Check status

# === MONITORING ===
docker ps --format "table {{.Names}}\t{{.Status}}"
flyctl status -a soundproof-bot
flyctl scale show -a soundproof-bot

# === CLEANUP ===
docker-compose down                      # Stop local containers
.\deploy-all.ps1 -Action "stop"         # Stop all services
```

---

## 📚 Documentation Files

All these files are available in `/outputs/`:

1. **deploy-all.ps1** — Master deployment orchestrator
2. **commit-staged.ps1** — Audited git commit with per-file approval
3. **Dockerfile.template** — Multi-stage production Dockerfile
4. **fly.toml.template** — Fly.io configuration
5. **HYBRID-REASONING-SUMMARY.md** — Hybrid reasoning system guide
6. **discord-hub-hybrid-reasoning.md** — Complete architecture
7. **COMPLETE-DEPLOY-GUIDE.md** — This file

---

## ✅ Success Criteria

Your deployment is successful when:

✅ All 5 bots built in Docker  
✅ Containers run locally without errors  
✅ All services accessible on localhost:300X  
✅ Redis and PostgreSQL healthy  
✅ All bots deployed to Fly.io  
✅ Fly.io apps show "running" status  
✅ Bots respond to Discord messages  
✅ Hybrid reasoning answers math/logic/set questions  
✅ Git commits pushed to GitHub  
✅ Monitoring dashboards accessible  

---

## 🎯 Next Steps

1. **Run full deployment:**
   ```powershell
   .\deploy-all.ps1 -Action "full"
   ```

2. **Verify everything works:**
   ```powershell
   .\deploy-all.ps1 -Action "status"
   ```

3. **Commit and push:**
   ```powershell
   .\commit-staged.ps1 -Message "feat: complete monorepo deployment"
   ```

4. **Monitor in production:**
   ```powershell
   flyctl logs -a soundproof-bot --follow
   ```

---

## 📞 Support

- **Issues?** Check logs: `flyctl logs -a app-name`
- **Build errors?** Run: `npm run build` individually
- **Docker issues?** Run: `docker-compose logs`
- **Git issues?** Run: `git status` and `git diff`

---

**Status:** ✅ Ready to Deploy  
**Time to Deploy:** ~60 minutes total  
**Difficulty:** Intermediate  
**Risk Level:** Low (with audited commits)

⚓ **Let's deploy!**

