# Phase D: Advanced Reasoning Engines
**Time: 4-6 hours | Difficulty: High | Payoff: Highest (intelligent AI)**

After Phase C is complete, expand reasoning capabilities.

## Quick Start

```powershell
cd E:\discord-aibot-monorepo

# 1. Create new engines
mkdir src\reasoning\engines
# Add: probability.ts, statistics.ts, nlp.ts, graph.ts

# 2. Update ReasoningResult interface
# Add new engine types to reasoning.ts

# 3. Update detection logic
# Expand isMathQuery, isSetQuery, isLogicQuery in handler.ts

# 4. Test with new queries
# Try probability questions: "What's P(A|B) if..."
# Try statistics: "Calculate mean of [1,2,3,4,5]"

# 5. Deploy
git add .
git commit -m "feat: add probability, statistics, NLP, and graph reasoning engines"
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "E:\discord-aibot-monorepo\$bot"
    npm run build
    docker build -t "discord-bot-$bot:latest" .
    flyctl deploy -a "$bot-bot"
}
```

**Full detailed guide in NEXT-STEPS-ROADMAP.md**

