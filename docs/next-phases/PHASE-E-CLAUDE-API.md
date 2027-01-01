# Phase E: Claude API Integration
**Time: 2-3 hours | Difficulty: Medium | Payoff: Transformative (LLM reasoning)**

After Phase D is complete, integrate Claude for advanced reasoning.

## Quick Start

```powershell
cd F:\discord-aibot-monorepo

# 1. Install Anthropic SDK
npm install @anthropic-ai/sdk

# 2. Create Claude adapter
# Copy claude-adapter.ts code to src/reasoning/claude-adapter.ts

# 3. Update router logic
# Route complex queries to Claude in handler.ts

# 4. Set API key on Fly.io
flyctl secrets set CLAUDE_API_KEY="sk-..." -a soundproof-bot
flyctl secrets set CLAUDE_API_KEY="sk-..." -a lkeff-listen-bot
# Repeat for all 5 bots

# 5. Test with complex queries
# "Explain quantum entanglement"
# "Summarize the plot of Hamlet"
# "What's the best programming language?"

# 6. Deploy
git add .
git commit -m "feat: integrate Claude API for advanced LLM reasoning"
foreach ($bot in @("soundproof", "lkeff-listen", "airhornbot", "discord-aibot", "lastfm-client")) {
    cd "F:\discord-aibot-monorepo\$bot"
    flyctl deploy -a "$bot-bot"
}
```

**Full detailed guide in NEXT-STEPS-ROADMAP.md**

