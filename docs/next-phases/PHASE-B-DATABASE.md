# Phase B: Database & Data Persistence
**Time: 2-3 hours | Difficulty: Medium | Payoff: Critical (enables all features)**

After Phase A is complete, add PostgreSQL for persistent data storage.

## Quick Start

```powershell
cd F:\discord-aibot-monorepo

# 1. Install PostgreSQL client
npm install pg
npm install --save-dev @types/pg

# 2. Create database schema file
# See full guide in outputs for detailed setup

# 3. Update each bot to use database
# Copy database connection code to src/database/connection.ts

# 4. Add environment variables
flyctl secrets set DATABASE_URL="postgres://user:pass@host/db" -a soundproof-bot

# 5. Deploy
git add .
git commit -m "feat: add PostgreSQL database persistence"
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    flyctl deploy -a "$bot-bot"
}
```

**Full detailed guide in NEXT-STEPS-ROADMAP.md**

