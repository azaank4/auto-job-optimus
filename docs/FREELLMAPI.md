# Using FreeLLMAPI as the LLM

auto-job-optimus needs an LLM for two things only: writing short answers to open questions about your own work (from your resume
facts, then checked by code) and, optionally, suggesting follow-up questions (`autoapply followups --llm`). Everything else (the
question matcher, caps, browser flows) runs without a model.

[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) is an open-source router that puts the free tiers of many LLM providers
behind one OpenAI-compatible `/v1` endpoint, with failover when one provider is rate-limited. This project does not include or copy any
of its code: install it from its own repository.

## Install and run it

Follow the upstream instructions (they change; the README there is the reference):

- Docker one-liner or Docker Compose: see "Quick start" in the upstream README and `docs/en/install/01-install.md` there.
- Desktop apps (Windows, macOS) are linked from the upstream README.

Then open its dashboard (by default `http://localhost:3001`), add the free provider keys you want on the **Keys** page, and copy your
**unified API key** from the header of that page.

## Add more keys for more free usage

Each provider's free tier has its own daily or per-minute limit. The router pools them: the more providers (and keys) you add, the
more answers you get per day and the fewer slow answers or timeouts when one provider is busy. To add one:

1. Create a free account with the provider and make an API key on its key page (examples below; the pages can move, so check the
   provider's docs if a link is out of date).
2. In the FreeLLMAPI dashboard, open **Keys**, choose the provider, paste the key and save. You can add several keys for one provider.
3. The dashboard checks the key. A key it marks unhealthy (expired, wrong, or out of quota) is skipped until it passes again.
4. Run `autoapply doctor` to check that answers still come back.

Providers with free tiers (examples):

| Provider | Where to make a key |
|---|---|
| Groq | https://console.groq.com/keys |
| OpenRouter (models ending in `:free`) | https://openrouter.ai/settings/keys |
| Google AI Studio (Gemini) | https://aistudio.google.com/apikey |
| Mistral | https://console.mistral.ai/api-keys |
| Cerebras | https://cloud.cerebras.ai |
| Cloudflare Workers AI | https://dash.cloudflare.com/profile/api-tokens (template "Workers AI"; also needs your Account ID) |

The upstream README lists every provider it supports. Keep your keys in the FreeLLMAPI dashboard only: never put them in this
project's files, in a chat, or in a commit.

## Point auto-job-optimus at it

In `~/.auto-job-optimus/.env`:

```
LLM_BASE_URL=http://localhost:3001/v1
LLM_API_KEY=<your unified key>
LLM_MODEL=auto
```

`auto` lets the router pick a model; you can also give one of its routing profiles or a model id. Check it with `autoapply doctor`
("LLM: ... answered in N ms").

## Other endpoints

Any OpenAI-compatible chat endpoint works the same way: a local llama.cpp server, Ollama (`http://localhost:11434/v1`), LM Studio, vLLM,
or a hosted provider. Only `POST /chat/completions` is used.

## What is sent to the model

- The resume **facts** (your resume with your name, contact details, employers, clients and schools removed when
  `privacy.hide_employer_names` is on) and the **form question**, marked as data.
- Nothing else: not your questionnaire values, not your email, not your browser data.

Every answer the model writes is checked in code before use: every number must appear in the facts, no name the facts do not have, no
denied name, no link/email/phone, 2-5 sentences within the field's length. A failed check means the question comes to you instead.
