# Musō 夢想 — image studio

A clean, local image-generation studio built around Google's **Nano Banana** models
(Nano Banana 3 first, with the whole family selectable), designed to work on your
desktop **and your phone** from the same Wi-Fi network.

## Features

- **Nano Banana 3 by default** — plus Nano Banana Pro, 2.1, 2, 2 Lite and the legacy
  model, selectable in the Model tab.
- **Source images** — add up to 14 reference images (click or drag & drop); large
  phone photos are downscaled automatically. Used for edits, style and subject
  reference.
- **Prompts with variables** — write a template once, define `{{variables}}`
  (brand name, style, recurring subject…), and they're substituted at generation
  time. Missing values are flagged before you spend credits.
- **Prompt library** — save, load, update and delete prompt templates; everything
  is stored locally as JSON.
- **Model parameters** — aspect ratio (incl. Nano Banana 3's 1:4/4:1/1:8/8:1),
  resolution (1K–8K), PNG/JPEG, transparent backgrounds (Nano Banana 3), thinking
  level, and Google Search grounding. Settings persist between sessions.
- **Preview & history** — full-size preview, lightbox, download, and a gallery of
  the last 200 generations. "Continue editing" chains generations through the
  Gemini interaction thread for multi-turn edits.
- **Prompt assistant** — chat with Gemini, OpenAI, Anthropic, or **OpenRouter**
  to refine your prompt. For OpenRouter you set the base URL, model and API key
  right in the app (the key is stored on this machine, or use `OPENROUTER_API_KEY`
  in `.env`); any OpenAI-compatible endpoint works. Suggested prompts come back
  in an apply-with-one-tap block.
- **Phone-friendly** — responsive layout with bottom navigation, installable as a
  PWA (Add to Home Screen).

## Requirements

- Node.js 20+ (built and tested on Node 24)
- A Google Gemini API key — https://aistudio.google.com/apikey
  (required for generation; also powers the Gemini assistant)
- Optionally: `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` for those assistants, or an
  OpenRouter key (paste it in the app's Assistant tab, or set `OPENROUTER_API_KEY`)

## Setup

```bash
cd ~/dev/muso
cp .env.example .env
# edit .env and paste your GEMINI_API_KEY
npm install
```

### Development

```bash
npm run dev
```

Runs the API server (port 5180) and the Vite dev server (port 5173) together.
Open http://localhost:5173.

### Production (also how you use it on your phone)

```bash
npm run build   # builds the client
npm start       # serves API + UI on port 5180
```

Open http://localhost:5180 on your computer, and on your phone (same Wi-Fi) open
`http://<your-mac's-LAN-ip>:5180` — the startup log prints the LAN URLs. In your
phone browser use **Add to Home Screen** to install it like an app.

> Musō has no authentication and is meant for your local network only. Don't
> expose port 5180 to the internet.

## Prompt variables

Write a template like:

```
A product photo of {{product}} on a marble counter, soft morning light,
shot on medium format, brand colors: {{brand_colors}}
```

Then define `product` and `brand_colors` in the Variables section of the Prompt
tab. Variables are saved on the server and reused across all your prompts.

## Where things are stored

| Data                | Location                      |
| ------------------- | ----------------------------- |
| Generated images    | `server/data/generated/`      |
| Prompt library      | `server/data/prompts.json`    |
| Variables           | `server/data/variables.json`  |
| Settings & defaults | `server/data/settings.json`   |
| Generation history  | `server/data/history.json`    |

All of it is gitignored — back it up by copying the `server/data` folder.

## Project structure

```
muso/
├── server/           # Express API (ESM, plain JS)
│   ├── index.js      # routes + static serving
│   └── lib/
│       ├── gemini.js     # Nano Banana via the Interactions API + model catalog
│       ├── assistants.js # Gemini / OpenAI / Anthropic chat completions
│       ├── store.js      # JSON-file persistence
│       └── template.js   # {{variable}} extraction & substitution
└── client/           # Vite + React + TypeScript SPA
    └── src/
        ├── App.tsx              # layout, tabs, generation flow
        ├── components/          # PromptPanel, ImagesPanel, ModelPanel,
        │                        # AssistantPanel, Stage (preview + gallery)
        └── lib/image.ts         # upload handling + client-side downscaling
```

## API notes

- Image generation uses Google's Interactions API
  (`POST https://generativelanguage.googleapis.com/v1beta/interactions`,
  `Api-Revision: 2026-05-20`) — see
  https://ai.google.dev/gemini-api/docs/image-generation
- All model IDs live in `server/lib/gemini.js`; assistant model IDs are editable
  in the Assistant tab.
