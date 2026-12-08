# Musō 夢想 — image studio

A clean, local image-generation studio powered by **OpenRouter** — one API key for
everything. Image generation defaults to **Nano Banana 3**
(`google/gemini-nano-banana-3`) and any other OpenRouter image model works too.
Built to be used on your desktop **and your phone** from the same Wi-Fi network.

## Features

- **One provider, configured in `.env`** — set `IMAGE_MODEL` and `ASSISTANT_MODEL`
  and the whole app follows. Browse image models at
  [openrouter.ai/models?output_modalities=image](https://openrouter.ai/models?output_modalities=image).
- **Prompt designer** — an AI collaborates with you right in the prompt tab:
  refine, expand or vary your prompt, and apply suggestions with one tap.
- **Source images** — add up to 14 reference images (click or drag & drop); large
  phone photos are downscaled automatically. Used for edits, style and subject
  reference. Any generated image can be re-used as a reference with one click.
- **Prompts with variables** — write a template once, define `{{variables}}`
  (brand name, style, recurring subject…), substituted at generation time.
  Missing values are flagged before you spend credits.
- **Prompt library** — save, load, update and delete prompt templates; stored
  locally as JSON.
- **Output parameters** — aspect ratio, resolution (up to 8K), quality, format,
  background (incl. transparent), images-per-generation and seed. Only non-default
  values are sent, so any model tolerates them. Settings persist.
- **Preview & history** — full-size preview, lightbox, downloads with per-image
  cost, and a gallery of the last 200 generations.
- **Phone-friendly** — responsive layout with bottom navigation, installable as a
  PWA (Add to Home Screen).

## Requirements

- Node.js 20+ (built and tested on Node 24)
- An OpenRouter API key — https://openrouter.ai/keys

## Setup

```bash
cd ~/dev/muso
cp .env.example .env
# edit .env: paste OPENROUTER_API_KEY, pick your IMAGE_MODEL / ASSISTANT_MODEL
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
`http://<your-mac's-LAN-ip>:5180` — the startup log prints the URLs. In your
phone browser use **Add to Home Screen** to install it like an app.

> Musō has no authentication and is meant for your local network only. Don't
> expose port 5180 to the internet.

## Prompt variables

Write a template like:

```
A product photo of {{product}} on a marble counter in {{season}},
soft morning light, brand colors: {{brand_colors}}
```

Variables are typed and configured in the Variables panel (click **+ Add variable**):

| Type     | Behavior                                                                  |
| -------- | ------------------------------------------------------------------------- |
| Text     | A free-text value you set.                                                 |
| Dropdown | Pick one of your options (e.g. season → summer / spring / fall / winter).   |
| Random   | One option is chosen at random on **every generation** (e.g. weather).      |
| Number   | A numeric value, optionally randomized within a min–max range.              |

Variables appear highlighted inside the prompt editor, missing values are flagged
before you generate, and random variables show their last-used value. Renaming a
variable updates every `{{placeholder}}` in your prompt automatically. Variables
are saved on the server and reused across all your prompts.

## Where things are stored

| Data                | Location                     |
| ------------------- | ---------------------------- |
| Generated images    | `server/data/generated/`     |
| Prompt library      | `server/data/prompts.json`   |
| Variables           | `server/data/variables.json` |
| Output settings     | `server/data/settings.json`  |
| Generation history  | `server/data/history.json`   |

All of it is gitignored — back it up by copying the `server/data` folder.

## Project structure

```
muso/
├── server/           # Express API (ESM, plain JS)
│   ├── index.js      # routes + static serving
│   └── lib/
│       ├── openrouter.js  # Image API + chat completions (single provider)
│       └── store.js       # JSON-file persistence
└── client/           # Vite + React + TypeScript SPA
    └── src/
        ├── App.tsx              # layout, tabs, generation flow
        ├── components/          # PromptPanel (+ PromptDesigner chat),
        │                        # ImagesPanel, OutputPanel, Stage
        └── lib/image.ts         # upload handling + client-side downscaling
```

## API notes

- Image generation uses OpenRouter's Image API
  (`POST {base}/images` with `input_references`, `aspect_ratio`, `resolution`,
  `quality`, `output_format`, `background`, `n`, `seed`) — see
  https://openrouter.ai/docs/features/image-generation
- The prompt designer uses standard chat completions
  (`POST {base}/chat/completions`) with the model from `ASSISTANT_MODEL`.
- Models and key live only in `.env`; nothing sensitive is stored by the app or
  sent to the browser.
