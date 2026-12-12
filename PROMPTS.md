# Prompt history

This project was built with Claude Code. Below are the prompts I gave it, in order and as typed, with a short note on what each one led to. Screenshots are described rather than included.

## Session 1: planning and building

**1.**

> I was applying for cloudflare and found the below
>
> We plan to fast track candidates who complete an assignment to build a type of AI-powered application on Cloudflare. An AI-powered application should include the following components:
> LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
> Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
> User input via chat or voice (recommend using Pages or Realtime)
> Memory or state
>
> Additional Documentation - https://developers.cloudflare.com/agents/
> https://agents.cloudflare.com/
>
> what is this?

Result: an explanation of the assignment and the Agents SDK.

**2.** _[Screenshot of the assignment field on the application form, including the note that prompt history must be submitted.]_

Result: what to submit and how to keep the prompt history.

**3.**

> can you suggest ideas let me choose from it, and I don't have prior experience in this I will be learning along the way as well

Result: four ideas. I chose the **interview-prep coach**. The project was then set up from Cloudflare's `agents-starter` and rewritten with Llama 3.3, coaching tools and SQLite memory.

**4.**

> can you attach the folder here

**5.**

> I have opened it in another window I need this chat to be moved there

Result: moving to a workspace for the project.

**6.**

> Your account uses a different login provider. Sign in with the method you used to create your account. - I couldn't create an account what might be the reason?

Result: help signing in to Cloudflare.

**7.** _[Screenshot of repeated `setProfile` errors in the chat.]_

> I see this erorr

Result: traced to duplicated tool arguments when Llama 3.3 streams, then fixed. A second bug, `"false"` sent as a string, was fixed too.

**8.**

> we can build a progress panel

Result: a live progress panel driven by agent state. Testing showed that score recording is not reliable.

**9.**

> not everyone should share the same chat, each visitor should get their own chat, can we start storing the chat info for each user

Result: one agent, and one database, per browser.

## Session 2: learning the code and fixing reminders

**10.**

> Learning: I can walk through server.ts and explain what each Durable Object, SQL and tool piece does.
>
> can you walkthrough

Result: a walkthrough of `server.ts`, which also turned up bugs in reminders.

**11.**

> fix these

Result: fixes for date-based reminders, cancelling, placeholder profile values and duplicate reminders.

**12.**

> convert the users' timezone to utc before sharing it

Result: the browser sends UTC time plus its offset, and reminder dates are stored in UTC.

## Session 1, continued

**13.**

> write prompts.md and also create a repo and push the changes to my github account

Result: this file, the README and the repository.

**14.**

> yes lets fix the score recording before the push

Result: grading became a separate step (`src/grade.ts`) whose result the code saves, tested against the real model.

**15.**

> https://github.com/jagajith23/cf_ai_interview_coach.git - repo created

**16.**

> It seems there were few code issues, I have fixed it now

Result: a duplicated line from an automated edit had broken the build, and I had fixed it. The startup progress sync lost in the same edit was restored, then everything was tested again and pushed.
