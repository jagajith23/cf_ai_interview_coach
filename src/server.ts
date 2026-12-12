import { createWorkersAI } from "workers-ai-provider";
import { callable, routeAgentRequest, type Schedule } from "agents";
import { getSchedulePrompt, scheduleSchema } from "agents/schedule";
import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
  convertToModelMessages,
  pruneMessages,
  simulateStreamingMiddleware,
  stepCountIs,
  streamText,
  tool,
  wrapLanguageModel
} from "ai";
import { z } from "zod";
import { gradeAnswer } from "./grade";
import { isWeak, type Progress } from "./progress";

export class ChatAgent extends AIChatAgent<Env, Progress> {
  // Synced to every connected browser whenever setState() is called.
  initialState: Progress = { topics: [] };
  maxPersistedMessages = 100;
  chatRecovery = true;
  // Wait for MCP connections to be re-established after hibernation before
  // processing a message, so MCP tools aren't intermittently missing.
  waitForMcpConnections = true;

  onStart() {
    // STATE: each agent instance has its own private SQLite database.
    this.sql`CREATE TABLE IF NOT EXISTS profile (
      key TEXT PRIMARY KEY, value TEXT NOT NULL)`;
    this.sql`CREATE TABLE IF NOT EXISTS topic_stats (
      topic TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL,
      correct INTEGER NOT NULL,
      last_seen INTEGER NOT NULL)`;
    // Which messages were already scored, so a retry can't count twice.
    this.sql`CREATE TABLE IF NOT EXISTS graded (message_id TEXT PRIMARY KEY)`;
    this.syncProgress();

    // Configure OAuth popup behavior for MCP servers that require authentication
    this.mcp.configureOAuthCallback({
      customHandler: (result) => {
        if (result.authSuccess) {
          return new Response("<script>window.close();</script>", {
            headers: { "content-type": "text/html" },
            status: 200
          });
        }
        return new Response(
          `Authentication Failed: ${result.authError || "Unknown error"}`,
          { headers: { "content-type": "text/plain" }, status: 400 }
        );
      }
    });
  }

  @callable()
  async addServer(name: string, url: string) {
    return await this.addMcpServer(name, url);
  }

  @callable()
  async removeServer(serverId: string) {
    await this.removeMcpServer(serverId);
  }

  async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const mcpTools = this.mcp.getAITools();
    const workersai = createWorkersAI({ binding: this.env.AI });
    // STEP 1: score the user's latest message, if it answered a question.
    const gradeNote = await this.gradeLatestAnswer(workersai);

    // STEP 2: reply. MEMORY: read what we know about this user from the agent's own SQLite DB
    // and put it in the system prompt, so the model "remembers" across sessions.
    const memory = this.describeMemory();

    const result = streamText({
      // Llama 3.3's *streaming* tool calls come back with duplicated argument
      // text (invalid JSON) through workers-ai-provider 3.x. This middleware
      // makes a normal non-streaming call and replays the result as a stream.
      model: wrapLanguageModel({
        model: workersai("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
          sessionAffinity: this.sessionAffinity
        }),
        middleware: simulateStreamingMiddleware()
      }),
      system: `You are an interview-prep coach. You run mock interviews, one question at a time.

How to coach:
- If you don't know the user's target role and level yet, ask, then call setProfile.
- Ask ONE question at a time. Wait for the answer. Then give short, honest feedback (what was good, what was missing, a better answer sketch).
- Answers are scored and saved automatically. You never need to record them.
- Prefer topics listed as weak in the memory below, but mix in new ones.
- When the user wants a reminder to practice, use scheduleTask.
- Never mention tools or function names to the user.
- Keep replies concise.

What you remember about this user (from past sessions):
${memory}
${gradeNote}

${getSchedulePrompt({ date: new Date() })}`,
      // Prune old tool calls and reasoning to save tokens on long conversations
      messages: pruneMessages({
        messages: await convertToModelMessages(this.messages),
        toolCalls: "before-last-2-messages",
        reasoning: "before-last-message"
      }),
      tools: {
        // MCP tools from connected servers
        ...mcpTools,

        // Server-side tool: saves who the user is. Writes to the agent's SQLite DB.
        setProfile: tool({
          description:
            "Save the user's target role and experience level. Only call this after the user has stated BOTH; never guess. If one is missing, ask for it.",
          inputSchema: z.object({
            role: z.string().describe("Target role, e.g. 'backend engineer'"),
            level: z.string().describe("e.g. 'junior', 'mid', 'senior'")
          }),
          execute: async ({ role, level }) => {
            // The model may fill in a placeholder instead of asking. Don't save it.
            const placeholder =
              /unknown|unspecified|not (stated|provided)|n\/a/i;
            const saved: { role?: string; level?: string } = {};
            const missing: string[] = [];
            for (const [key, value] of [
              ["role", role],
              ["level", level]
            ] as const) {
              if (!value.trim() || placeholder.test(value)) {
                missing.push(key);
                continue;
              }
              this
                .sql`INSERT INTO profile (key, value) VALUES (${key}, ${value})
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
              saved[key] = value;
            }
            this.syncProgress();
            return missing.length > 0
              ? {
                  saved,
                  next: `Ask the user for their ${missing.join(" and ")}.`
                }
              : { saved };
          }
        }),

        getProgress: tool({
          description: "Get the user's profile and per-topic accuracy so far.",
          inputSchema: z.object({}),
          execute: async () => this.describeMemory()
        }),

        // Client-side tool: no execute function — the browser handles it
        getUserTimezone: tool({
          description:
            "Get the current time in UTC, plus the user's timezone and UTC offset, from their browser. Use this before scheduling anything at a clock time.",
          inputSchema: z.object({})
        }),

        scheduleTask: tool({
          description:
            "Schedule a task to be executed at a later time. Use this when the user asks to be reminded or wants something done later. For a clock time, call getUserTimezone first. Write a date as the user's local time followed by their utcOffset, e.g. 2027-01-05T09:00:00+05:30. Cron expressions run in UTC, so convert them from local time. Tell the user times in their local time.",
          inputSchema: scheduleSchema,
          execute: async ({ when, description }) => {
            if (when.type === "no-schedule") {
              return "Not a valid schedule input";
            }
            // Without an offset the Worker would read the time as UTC.
            if (
              when.type === "scheduled" &&
              !/(Z|[+-]\d{2}:?\d{2})$/i.test(when.date)
            ) {
              return "The date needs a UTC offset. Call getUserTimezone, then try again.";
            }
            // schedule() reads a string as a cron expression, so a one-off
            // date has to be passed as a Date.
            const input =
              when.type === "scheduled"
                ? new Date(when.date)
                : when.type === "delayed"
                  ? when.delayInSeconds
                  : when.type === "cron"
                    ? when.cron
                    : null;
            if (!input) return "Invalid schedule type";
            if (input instanceof Date && Number.isNaN(input.getTime())) {
              return "Invalid date. Use ISO 8601 format.";
            }
            try {
              // No `idempotent` option: it matches on the description alone, so
              // it would drop a second reminder with the same text. Cron
              // schedules are still deduplicated by default.
              await this.schedule(input, "executeTask", description);
              const at = input instanceof Date ? input.toISOString() : input;
              return `Task scheduled: "${description}" (${when.type}: ${at})`;
            } catch (error) {
              return `Error scheduling task: ${error}`;
            }
          }
        }),

        getScheduledTasks: tool({
          description: "List all tasks that have been scheduled",
          inputSchema: z.object({}),
          execute: async () => {
            const tasks = this.getSchedules();
            return tasks.length > 0 ? tasks : "No scheduled tasks found.";
          }
        }),

        cancelScheduledTask: tool({
          description: "Cancel a scheduled task by its ID",
          inputSchema: z.object({
            taskId: z.string().describe("The ID of the task to cancel")
          }),
          execute: async ({ taskId }) => {
            try {
              const cancelled = await this.cancelSchedule(taskId);
              return cancelled
                ? `Task ${taskId} cancelled.`
                : `No task found with ID ${taskId}.`;
            } catch (error) {
              return `Error cancelling task: ${error}`;
            }
          }
        })
      },
      stopWhen: stepCountIs(5),
      abortSignal: options?.abortSignal
    });

    return result.toUIMessageStreamResponse({
      // The browser only shows "An error occurred"; keep the real cause in the terminal.
      onError: (error) => {
        console.error("Chat error:", error);
        return "An error occurred.";
      }
    });
  }

  /**
   * If the newest message answers the coach's question, score and save it.
   * Returns a line for the system prompt so feedback matches the score.
   */
  async gradeLatestAnswer(
    workersai: ReturnType<typeof createWorkersAI>
  ): Promise<string> {
    const [previous, latest] = this.messages.slice(-2);
    // Tool continuations end with an assistant message: nothing new to score.
    if (previous?.role !== "assistant" || latest?.role !== "user") return "";
    const textOf = (m: typeof latest) =>
      m.parts
        .map((p) => (p.type === "text" ? p.text : ""))
        .join(" ")
        .trim();
    const question = textOf(previous);
    const reply = textOf(latest);
    if (!question || !reply) return "";
    const seen = this.sql`SELECT 1 FROM graded WHERE message_id = ${latest.id}`;
    if (seen.length > 0) return "";

    try {
      const grade = await gradeAnswer(
        workersai("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
        question,
        reply,
        this.readProgress().topics.map((t) => t.topic)
      );
      const topic = grade.topic.trim().toLowerCase();
      if (!grade.isAnswer || !topic) return "";
      const correct = grade.correct ? 1 : 0;
      this.sql`INSERT INTO graded (message_id) VALUES (${latest.id})`;
      this.sql`INSERT INTO topic_stats (topic, attempts, correct, last_seen)
        VALUES (${topic}, 1, ${correct}, ${Date.now()})
        ON CONFLICT(topic) DO UPDATE SET
          attempts = attempts + 1,
          correct = correct + ${correct},
          last_seen = ${Date.now()}`;
      this.syncProgress();
      return `\nThe user's latest message was scored as ${
        grade.correct ? "correct" : "not correct"
      } (topic: ${topic}). Make your feedback consistent with that.`;
    } catch (error) {
      // A failed score must not break the chat.
      console.error("Grading failed:", error);
      return "";
    }
  }

  /** Read the profile and topic stats from the DB, weakest topics first. */
  readProgress(): Progress {
    const profile = this.sql<{ key: "role" | "level"; value: string }>`
      SELECT key, value FROM profile`;
    const topics = this.sql<{
      topic: string;
      attempts: number;
      correct: number;
    }>`SELECT topic, attempts, correct FROM topic_stats
       ORDER BY (1.0 * correct / attempts) ASC, attempts DESC LIMIT 15`;
    return {
      ...Object.fromEntries(profile.map((p) => [p.key, p.value])),
      topics
    };
  }

  /** The DB is the source of truth; state is the copy the UI watches. */
  syncProgress() {
    this.setState(this.readProgress());
  }

  /** Turn the DB contents into plain text the model can read. */
  describeMemory(): string {
    const { role, level, topics } = this.readProgress();
    if (!role && !level && topics.length === 0) {
      return "Nothing yet: this is a new user.";
    }
    const who = [role && `role: ${role}`, level && `level: ${level}`]
      .filter(Boolean)
      .join(", ");
    const stats = topics
      .map(
        (t) =>
          `- ${t.topic}: ${t.correct}/${t.attempts} correct${
            isWeak(t) ? " (WEAK)" : ""
          }`
      )
      .join("\n");
    return `${who || "profile unknown"}\n${stats}`;
  }

  async executeTask(description: string, _task: Schedule<string>) {
    // Do the actual work here (send email, call API, etc.)
    console.log(`Executing scheduled task: ${description}`);

    // Notify connected clients via a broadcast event.
    // We use broadcast() instead of saveMessages() to avoid injecting
    // into chat history — that would cause the AI to see the notification
    // as new context and potentially loop.
    this.broadcast(
      JSON.stringify({
        type: "scheduled-task",
        description,
        timestamp: new Date().toISOString()
      })
    );
  }
}

export default {
  async fetch(request: Request, env: Env) {
    return (
      (await routeAgentRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  }
} satisfies ExportedHandler<Env>;
