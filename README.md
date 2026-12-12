# Interview Coach

A chat-based interview-prep coach built on Cloudflare. It asks practice questions one at a time, gives feedback, remembers which topics you are weak on, and can remind you to practise.

## Assignment components

| Requirement             | Implementation                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| LLM                     | Llama 3.3 70B on Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`)                                                     |
| Workflow / coordination | A `ChatAgent` Durable Object (Agents SDK) that runs a two-step turn (grade, then reply), calls tools and schedules reminders |
| User input              | React chat UI connected to the agent over a WebSocket, served by the same Worker                                             |
| Memory / state          | Per-visitor SQLite database, with agent state synced live to the browser                                                     |

## Run it locally

You need Node.js 22 or later and a free Cloudflare account.

```bash
npm install
npx wrangler login   # required: Workers AI runs remotely, even in development
npm run dev
```

Open http://localhost:5173.

## Try it

1. "I'm a junior preparing for a backend engineer interview."
2. "Quiz me on SQL." Then answer the question.
3. Watch the **Your progress** panel update.
4. "What are my weak topics so far?"
5. "Remind me in 2 minutes to practise." Keep the tab open to see the notification.
6. Press **Clear**. The chat is erased, but your progress remains.

## How it works

```
browser ── WebSocket ──> Worker ──> ChatAgent (one per browser)
                                      ├─ SQLite: messages, profile, topic_stats, reminders
                                      ├─ synced state ──> progress panel
                                      └─ Llama 3.3 on Workers AI, with tools
```

- **One agent per visitor.** The browser stores a random ID and uses it as the agent name, so each browser gets its own Durable Object and database.
- **Memory in the prompt.** Before each reply, the agent reads the profile and topic scores from SQLite and adds them to the system prompt.
- **Database first.** SQLite is the source of truth. `setState` sends a copy to the UI after each change.
- **Two steps per turn.** First, a separate model call returns structured data: was this an answer, on what topic, and was it right? The code saves that result. Then the chat model writes the reply, and is told the score so its feedback matches.
- **Tools.** `setProfile`, `getProgress`, `getUserTimezone` (runs in the browser), `scheduleTask`, `getScheduledTasks`, `cancelScheduledTask`.

| File                                        | Contents                                               |
| ------------------------------------------- | ------------------------------------------------------ |
| `src/server.ts`                             | Agent, tools, memory and reminders                     |
| `src/grade.ts`                              | The grading step                                       |
| `src/app.tsx`                               | Chat UI                                                |
| `src/progress-panel.tsx`, `src/progress.ts` | Progress panel and the types it shares with the server |
| `wrangler.jsonc`                            | Workers AI and Durable Object bindings                 |

## Problems solved along the way

- **Broken tool arguments.** With streaming, Llama 3.3 tool arguments arrived duplicated through `workers-ai-provider` 3.x, so every call failed. The model is now called without streaming and the result is replayed as a stream. The trade-off is that replies appear all at once.
- **Unreliable score recording.** At first the chat model decided when to save a score, and it sometimes skipped it or recorded an answer that was never given. Grading is now its own step, and the code always saves the result.
- **Time zones.** One-off reminders must include a UTC offset and are converted to UTC before they are stored.

## Known limitations

- **Grading is a model judgement.** Llama can still misjudge an answer or label similar questions with different topics.
- **Free tier.** Workers AI allows 10,000 neurons a day on the free plan. Each message uses at least two model calls, and requests fail once the allowance is used up.
- **No login.** Identity is per browser. Clearing site data or switching devices starts fresh.
- **Reminders** show only in an open tab. There is no email or push notification.
- **Recurring reminders** run on UTC.
- **Starter features.** The MCP server menu and image upload come from the starter template. Llama 3.3 does not read images.

## Credits

Built from Cloudflare's [agents-starter](https://github.com/cloudflare/agents-starter) (MIT, see `LICENSE`) with AI assistance from Claude Code. The prompts are in [PROMPTS.md](PROMPTS.md).
