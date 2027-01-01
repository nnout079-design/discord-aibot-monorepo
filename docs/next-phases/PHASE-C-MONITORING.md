# Phase C: Monitoring & Analytics
**Time: 2-3 hours | Difficulty: Medium | Payoff: High (visibility into production)**

After Phase B is complete, add Prometheus & Grafana monitoring.

## Quick Start

```powershell
cd F:\discord-aibot-monorepo

# 1. Install Prometheus client
npm install prom-client

# 2. Create metrics file
# Copy metrics code to src/metrics/prometheus.ts

# 3. Expose /metrics endpoint
# Update index.ts to expose Express server with /metrics

# 4. Configure Prometheus scraping
# Add bot URLs to prometheus.yml

# 5. Deploy
git add .
git commit -m "feat: add Prometheus metrics and monitoring"
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    flyctl deploy -a "$bot-bot"
}

# 6. Access Grafana at http://localhost:3000
# Create dashboards from Prometheus data
```

**Full detailed guide in NEXT-STEPS-ROADMAP.md**

