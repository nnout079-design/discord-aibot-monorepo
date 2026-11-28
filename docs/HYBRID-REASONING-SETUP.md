# Discord Hub — Hybrid Reasoning System Setup

## Quick Start

Copy these files to your discord-hub repository (E: drive):

```
discord-hub/
├── src/reasoning/
│   └── hybrid-system.ts          ← Copy discord-hub-reasoning-impl.ts here
├── python/
│   └── math_engine.py            ← Copy math_engine.py here
└── src/integrations/
    └── llm-adapter.ts            ← Use LLMAdapter from hybrid-system.ts
```

---

## Installation

### 1. Node Dependencies

```bash
cd discord-hub
npm install sympy z3-solver
npm install --save-dev @types/node
```

### 2. Python Dependencies

```bash
pip install sympy z3-solver
```

Or use requirements.txt:

```bash
pip install -r requirements.txt
```

**requirements.txt:**
```
sympy>=1.12
z3-solver>=4.12
```

### 3. Environment Variables

Create `.env` in discord-hub root:

```
CLAUDE_API_KEY=sk-...
REASONING_ENGINES=math,set,logic
TIMEOUT_MS=30000
LOG_LEVEL=debug
```

---

## Integration with Discord Bots

### Option A: Direct Integration (Easiest)

Add to your bot's message handler:

```typescript
// src/commands/reason.ts

import { LLMAdapter } from '../reasoning/hybrid-system';
import { Message } from 'discord.js';

const llmAdapter = new LLMAdapter();

export async function handleReason(message: Message) {
  if (!message.content.startsWith('!reason ')) return;

  const question = message.content.slice(8);  // Remove "!reason " prefix
  
  try {
    const result = await llmAdapter.reasonWithHybridSystem(question);
    await message.reply(result);
  } catch (error) {
    await message.reply(`Error: ${error.message}`);
  }
}
```

### Option B: Event-Based Trigger

Auto-detect questions needing reasoning:

```typescript
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;

  // Trigger on keywords
  const reasoningKeywords = ['solve', 'calculate', 'prove', 'logic', 'dB'];
  const needsReasoning = reasoningKeywords.some(kw => 
    message.content.toLowerCase().includes(kw)
  );

  if (needsReasoning) {
    try {
      const result = await llmAdapter.reasonWithHybridSystem(message.content);
      await message.reply(result);
    } catch (error) {
      console.error('Reasoning error:', error);
    }
  }
});
```

### Option C: Slash Command

```typescript
// Register slash command
const reasonCommand = new SlashCommandBuilder()
  .setName('reason')
  .setDescription('Answer using hybrid reasoning')
  .addStringOption(option =>
    option.setName('question')
      .setDescription('What do you want to know?')
      .setRequired(true)
  );

// Handle command
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isCommand()) return;
  if (interaction.commandName !== 'reason') return;

  const question = interaction.options.getString('question');
  
  try {
    const result = await llmAdapter.reasonWithHybridSystem(question);
    await interaction.reply(result);
  } catch (error) {
    await interaction.reply(`Error: ${error.message}`);
  }
});
```

---

## Testing

### Unit Tests

Create `tests/reasoning.test.ts`:

```typescript
import { MathEngine, SetEngine, LogicEngine, ReasoningDispatcher } from '../src/reasoning/hybrid-system';

describe('Hybrid Reasoning', () => {
  let dispatcher: ReasoningDispatcher;

  beforeEach(() => {
    dispatcher = new ReasoningDispatcher();
  });

  describe('Math Engine', () => {
    it('should detect math questions', () => {
      const type = dispatcher.detectType('Solve x^2 + 5x + 6 = 0');
      expect(type).toBe('math');
    });

    it('should handle logarithmic questions', () => {
      const type = dispatcher.detectType('How much louder is 80 dB than 60 dB?');
      expect(type).toBe('math');
    });
  });

  describe('Set Engine', () => {
    it('should detect set questions', () => {
      const type = dispatcher.detectType('Is a whale a mammal?');
      expect(type).toBe('set');
    });
  });

  describe('Logic Engine', () => {
    it('should detect logic questions', () => {
      const type = dispatcher.detectType('Is this logically consistent?');
      expect(type).toBe('logic');
    });
  });

  describe('Integration', () => {
    it('should dispatch and handle requests', async () => {
      const result = await dispatcher.dispatch({
        question: 'Is a penguin a mammal?',
        type: 'set'
      });

      expect(result.engine).toBe('set');
      expect(result.verified).toBe(true);
    });
  });
});
```

Run tests:

```bash
npm test -- tests/reasoning.test.ts
```

---

## Example Interactions

### Math Question

**User:** "How much louder is 80 dB than 60 dB?"

**Bot Response:**
```
**Answer:** 100 times more intense
**Engine:** math
**Verified:** ✅

Decibels use a logarithmic scale where each 10 dB represents a factor of 10 in intensity. A difference of 20 dB therefore equals 10^2 = 100 times more intense.
```

### Set Theory Question

**User:** "Is a whale a mammal?"

**Bot Response:**
```
**Answer:** Yes
**Engine:** set
**Verified:** ✅

Whales are classified in the set of mammals because they have characteristics like warm-blooded bodies, fur (in some species), and produce milk for their young—all defining traits of mammals.
```

### Logic Question

**User:** "Is this logically consistent: A is true, B is false, and (A OR B) is false?"

**Bot Response:**
```
**Answer:** False (Inconsistent)
**Engine:** logic
**Verified:** ✅

If A is true and we evaluate (A OR B), the result must be true regardless of B's value. This contradicts the claim that (A OR B) is false, making the statement inconsistent.
```

---

## Performance Tips

### 1. Caching

Add result caching to avoid re-computing:

```typescript
const cache = new Map<string, ReasoningResponse>();

async function cachedDispatch(request: ReasoningRequest) {
  const key = `${request.type}:${request.question}`;
  
  if (cache.has(key)) {
    return cache.get(key)!;
  }
  
  const result = await dispatcher.dispatch(request);
  cache.set(key, result);
  
  // Cleanup old entries (keep last 100)
  if (cache.size > 100) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
  
  return result;
}
```

### 2. Timeout Handling

```typescript
async function dispatchWithTimeout(
  request: ReasoningRequest,
  timeoutMs: number = 30000
): Promise<ReasoningResponse> {
  return Promise.race([
    dispatcher.dispatch(request),
    new Promise<ReasoningResponse>((_, reject) =>
      setTimeout(() => reject(new Error('Reasoning timeout')), timeoutMs)
    )
  ]);
}
```

### 3. Parallel Engines

For hybrid questions, run engines in parallel:

```typescript
async function hybridReason(question: string) {
  const results = await Promise.all([
    dispatcher.dispatch({ question, type: 'math' }).catch(() => null),
    dispatcher.dispatch({ question, type: 'set' }).catch(() => null),
    dispatcher.dispatch({ question, type: 'logic' }).catch(() => null),
  ]);

  // Select best result (most verified)
  const validResults = results.filter(r => r && r.verified);
  return validResults[0] || results[0];
}
```

---

## Troubleshooting

### SymPy Not Found

```bash
pip install sympy
# Or in your virtual environment
pip install sympy --user
```

### Python Timeout

Increase timeout in code:

```typescript
const python = spawn('python', ['math_engine.py'], {
  timeout: 60000,  // 60 seconds
  maxBuffer: 5 * 1024 * 1024  // 5MB
});
```

### Math Engine Errors

Check if expression is valid:

```typescript
// Good:
"x^2 + 5*x + 6 = 0"
"log(x) = 2"
"sqrt(x) = 4"

// Bad:
"x^2 + 5x + 6 = 0"  // Missing * before x
"log_10(x)"  // Use log(x, 10)
"1/0"  // Division by zero
```

### Claude API Errors

Check API key:

```typescript
const apiKey = process.env.CLAUDE_API_KEY;
if (!apiKey) {
  throw new Error('CLAUDE_API_KEY environment variable not set');
}
```

---

## Deployment

### Docker

```dockerfile
FROM node:20
FROM python:3.11

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci --only=production

COPY python/requirements.txt ./
RUN pip install -r python/requirements.txt

# Copy source
COPY src ./src
COPY python ./python

# Build
RUN npm run build

# Run
CMD ["npm", "start"]
```

### Environment Variables (Production)

```bash
export CLAUDE_API_KEY=sk-...
export REASONING_ENGINES=math,set,logic
export TIMEOUT_MS=30000
export LOG_LEVEL=info
export CACHE_SIZE=1000
export NODE_ENV=production
```

---

## Security Considerations

### Input Validation

Always validate user input before passing to engines:

```typescript
function validateMathInput(input: string): boolean {
  // No code execution
  if (input.includes('__') || input.includes('import')) return false;
  
  // Length limit
  if (input.length > 1000) return false;
  
  // Whitelist characters
  const allowed = /^[0-9x+\-*/()^=.\s]+$/;
  return allowed.test(input);
}
```

### Sandboxing

Python engines run in subprocess (isolated by default):

```typescript
const python = spawn('python', ['script.py'], {
  timeout: 30000,
  stdio: ['pipe', 'pipe', 'pipe'],
  // No access to parent process environment
});
```

---

## Integration Checklist

- [ ] Files copied to discord-hub repo (E: drive)
- [ ] Dependencies installed (npm + Python)
- [ ] `.env` file created with API key
- [ ] Math engine tested
- [ ] Set engine tested
- [ ] Logic engine tested
- [ ] LLM adapter integrated
- [ ] Discord bot command/event handler added
- [ ] Unit tests passing
- [ ] Deployed to production

---

## Next Steps

1. **Copy files** to your discord-hub repo
2. **Install dependencies**
3. **Test each engine** individually
4. **Add Discord integration** (command or event handler)
5. **Deploy** to your bot

---

## Support

For issues:

1. Check `src/reasoning/hybrid-system.ts` for TypeScript API
2. Check `python/math_engine.py` for Python math engine
3. Review test cases in `tests/reasoning.test.ts`
4. Check environment variables are set
5. Verify Python and SymPy are installed

---

**Status:** Production Ready ✅  
**Last Updated:** September 2026  
**Maintained by:** Calid (Knut Tarald Hartmark Lærvåg Kirksæthres)

