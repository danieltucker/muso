# Musō 夢想 — image studio

A clean, local image-generation studio powered by **OpenRouter** — one API key for
everything. Image generation defaults to **Nano Banana 3**
(`google/gemini-nano-banana-3`) and any other OpenRouter image model works too.
Built to be used on your desktop **and your phone** from the same Wi-Fi network.

## Features

- **One provider, configured in `.env`** — set `IMAGE_MODEL` and `ASSISTANT_MODEL`
  and the whole app follows. Browse image models at
  [openrouter.ai/models?output_modalities=image](https://openrouter.ai/models?output_modalities=image).
- **Prompt Studio — composer and designer as one workspace** — the ✦ Design
  assistant docks directly under the prompt editor: refine, expand or vary
  your prompt and apply suggestions with one tap (**⚡ Generate**, **Replace**
  or **Append** — the editor's prompt is always the assistant's context, so
  “make it more Ansel Adams” just works). Every message carries your current
  prompt automatically. Attach images (✚ from your device, ▣ from your
  reference images, drag & drop or paste) and ask for a prompt based on what
  they show; ✦ Improve and ✦ Variations (three labeled takes) sit right under
  the conversation. **Generate lives in a sticky action bar** — always one tap
  away, on desktop and above the phone nav. Away from the prompt tab, the ✦
  button (bottom right) opens the **same conversation** as a floating window
  with its extras (New chat, History) behind a ⋯ menu — minimize it and the
  chat waits for you. Suggestions land as short paragraphs
  (subject/scene, lighting/mood, composition/style); replies render as
  formatted text (bold, lists, code). Conversations are **saved per account**
  — the History panel searches titles and messages, previews each one and
  reopens any of them (text is kept; attachments are not).
- **Typed variables with autocomplete** — type `{{` in the editor to insert
  variables (text, dropdowns, multi-selects, random picks, numbers, or built-ins
  like today's date), and `@` for uploaded images. A suggestion search helps
  you get started. Your working prompt is kept in localStorage — refreshing
  never loses it — and recently generated prompts are one tap away.
- **The `/` menu** — type `/` for the command menu: variables, image mentions
  and output params, plus curated fragments grouped by **Style, Time of day,
  Camera and Mood** (golden hour, 85mm portrait, film noir, whimsical…).
  Picking one drops the phrase in at the caret; typing after the `/` filters
  the list.
- **Reference images in prompts** — every uploaded image gets a mention token
  derived from its filename (`NDS-412.jpg` → `@NDS-412`), shown in cyan and
  distinct from yellow `{{variables}}`. Type `@` in the editor for autocomplete.
  Write things like “take the face from @NDS-412 and …” — at generation time the
  prompt gets a reference-image manifest so the model knows which file you mean.
  (Legacy `{{token}}` image references still resolve.)
- **Source images** — add up to 14 reference images (click or drag & drop)
  right in the prompt tab; large phone photos are downscaled automatically.
  Reference images are **stored on the server**, so their `{{tokens}}` keep
  working across refreshes and restarts — old prompts that mention an image
  still find it. Uploads are restricted to PNG/JPEG/WebP rasters with sane
  pixel dimensions (bomb guard) and the 14-image cap is enforced server-side.
  The image on the stage can be re-used as a reference with one
  click (**Use current image**, in this section). Removing a reference from the prompt only **hides** it: the file
  stays on the server, attributed to the IP that uploaded it, and the Admin
  panel can restore it or delete it permanently.
- **Prompts with variables** — write a template once; missing values are flagged
  (gently, in amber) before you spend credits. Saved prompts carry their own
  variable snapshot, so loading a prompt restores the values it was saved with.
- **Prompt library** — save, load, update and delete prompt templates; stored
  locally as JSON.
- **Output parameters** — aspect ratio, resolution (up to 8K), quality and seed.
  Only non-default values are sent, so any model tolerates them. Settings persist.
  Both models (image + designer) are configured in `.env` and shown here.
- **Images library** — every generation lands in the Images tab: a searchable
  library with a sidebar of **categories and tags**, plus **device buttons**
  (📱 phone / 🖥 wide / 💻 narrow — the aspect-ratio families each kind of
  screen uses; narrow also covers wide frames), tag-style **resolution**
  chips, aspect-ratio and format filters. Any non-portrait image carries a
  **📱 mobile variant** button: the image and its prompt go back to the model
  as references and a portrait 9:16 (2K) version is generated and linked back
  to the original — a better take, not a crop — so phone-shaped companions
  show up in the 📱 filter; once one exists the button opens it instead. The
  lightbox scrolls as one flow with a prominent ✕ (images keep their true
  aspect), and owners (or admins) get a Delete button in it. Phone-shaped
  cards wear a 📱 Mobile badge top-right, next to the resolution badge
  (all derived from the real image files), and a ★ Saved filter. Facet counts
  narrow as you filter. New generations are **auto-tagged**
  by the assistant model (it looks at the image): tags, a one-sentence
  description and a category from the approved list.
  Older images can be backfilled with “✦ Tag older images”, and anything the
  model judges to be adult content gets an **NSFW flag**. When the model
  files something wrong, **admins can correct it**: open the image and use
  “✎ Edit tags & category”.
- **Private generations** — flip the 🌐 Public / 🔒 toggle next to Generate to
  keep a new image out of the shared gallery: private images show **only to
  you** there (with a 🔒 badge), while anyone holding a direct link
  (`…#images?img=<id>`) can still open it and admins can still see it in the
  panel. Owners and admins can flip the switch from the lightbox too, mobile
  variants inherit their source's privacy, and the choice is remembered on
  your device. Clicking the Musō mark at the top left always brings you back
  here.
- **Sorting, views & analytics** — sort by newest, oldest, most downloaded, top
  rated, most viewed or most opened; switch between a small grid, a large grid
  and a details column with per-image stats. Views, downloads and opens are
  tracked automatically, and 👍/👎 buttons rate images (stored as a numeric
  rating behind the scenes). Sort and view preferences persist.
- **Shareable views** — the URL carries where you are: `#images?cat=Nature&tag=…&sort=…&view=…&img=<id>`
  holds the tab, filters, sort, view mode and the open image. Refreshing,
  pressing back, or sending someone the link reproduces exactly what you were
  seeing (a link to an image opens it directly, even from a later page).
- **Fast at scale, crisp at size** — the library loads 100 images at a time
  with a “Load older” button instead of fetching everything, and previews come
  from a three-tier ladder of on-demand JPEGs served from `/api/thumb/…`
  (generated once, cached forever): a **160px blur-up** that paints instantly
  behind each tile, a **512px** preview for the small grid and details list,
  and a **1280px** preview for the large grid so big tiles stay sharp on
  retina. Each tile cross-fades from the blur to its preview as it loads.
  Full-size original bytes are only ever pulled for the lightbox, the stage
  view, downloads and the zoom viewer — clicking an image always shows the
  full-resolution original (with its blur loading in behind it, and no layout
  jump while it downloads). The library keeps the newest 200 generations by
  default; raise `MUSO_HISTORY_LIMIT` to keep more.
- **User accounts** — sign in with username + password, optionally with TOTP
  two-factor authentication (enrol from the account panel). **Browsing the
  image library is public** — even signed-out visitors can view, search and
  download — while generating, rating, saving and everything else account-
  scoped requires signing in. Each account owns its prompts, variables,
  output settings and reference images; the **image library is shared**: every
  signed-in user sees, rates and saves everyone's generations (only the owner
  or an admin can delete or re-tag them). Every photo carries the uploading
  user (and IP) for attribution. On a fresh
  instance the **first account created becomes the admin owner** and takes over
  any data already present; admins can create users and reset passwords from
  the Admin panel. `OPEN_SIGNUP=false` turns off self sign-up.
- **Admin panel** — visible only to signed-in **admin accounts**, split into
  tabs: an **Overview** with stat cards, 14-day activity graphs (generations,
  daily actives) and per-user spend; **Users** (create accounts, reset
  passwords, ban/unban, and expand any user to see their generated images,
  reference uploads and IP addresses); **References** (screen, re-screen,
  restore, delete — click any thumbnail to zoom); **Categories**; and
  **Keys**. Every uploaded reference image is screened for NSFW content on
  upload; flagged uploads raise an alert.
- **Per-lane model config in the admin panel** — **Admin → Keys** configures
  the two provider lanes independently, each with its own **endpoint URL, API
  key and model**: the **image lane** (generations, mobile variants — needs
  an OpenRouter-Image-API endpoint) and the **chat lane** (prompt designer,
  tagging, screening — any OpenAI-compatible endpoint, so OpenRouter *or*
  Ollama / LM Studio on your own machine). A **Test** button probes the
  endpoint for free, lists its models (the Model field autocompletes from
  them) and checks the key itself — on OpenRouter and compatible endpoints
  an expired or invalid key is called out right in the panel. Every blank
  field falls back to `.env` (`OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL`,
  `IMAGE_MODEL`, `ASSISTANT_MODEL`) then built-in defaults. The `.env` key
  belongs to an *endpoint*: it keeps working when the panel points a lane at
  that same URL, but never rides along to a genuinely different one (a local
  server, another gateway) — those lanes don't need a key. Keys are
  write-only through the API — the panel only ever shows a masked tail
  (`••••ab12`) — and live in the data directory, never in the image or repo.
- **Findable wallpapers (SEO)** — every public, non-NSFW image gets a
  server-rendered page at `/wallpaper/<id>` with a descriptive title, meta
  description, Open Graph/Twitter cards and structured data, so search
  engines can index the library itself (the app shell is a SPA). `robots.txt`
  and `sitemap.xml` (including image entries) are served, the home page gets
  absolute canonical/OG tags, and gallery images carry real alt text. The
  lightbox has a **⧉ Wallpaper page** button for a shareable link. Private
  and flagged images stay out of the sitemap and are marked `noindex`.
- **Phone-friendly** — responsive layout with bottom navigation, installable as a
  PWA (Add to Home Screen). On phones the image stage, the composer and the
  docked design assistant scroll together as one flow, the **⚡ Generate** bar
  floats above the nav, and the assistant's suggestion buttons start the
  generation right away.

## Requirements

- Node.js 20+ (built and tested on Node 24)
- An OpenRouter API key — https://openrouter.ai/keys

## Setup

```bash
cd ~/dev/muso
cp .env.example .env
# edit .env: paste OPENROUTER_API_KEY (or skip it and set keys in Admin → Keys
# after your first sign-in), pick your IMAGE_MODEL / ASSISTANT_MODEL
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

## Self-hosting with Docker (Dockhand / any Compose host)

The repo ships a multi-stage `Dockerfile` and `docker-compose.yml`, so any
Compose-based host — including [Dockhand](https://dockhand.pro/)'s Git-integrated
stacks — can build and run it.

**Quickstart (any Docker host):**

```bash
git clone https://github.com/danieltucker/muso.git
cd muso
echo "OPENROUTER_API_KEY=sk-or-…" > .env   # compose reads this for substitution
docker compose up -d --build
```

Or in **Dockhand**: create a stack from the Git repo `danieltucker/muso`, and set
`OPENROUTER_API_KEY` (plus optionally `IMAGE_MODEL`, `ASSISTANT_MODEL`,
`ADMIN_KEY`) in the stack's environment. Dockhand builds the image from the
`Dockerfile` and runs the compose stack.

**Environment variables**

| Variable              | Required | Default                          | Purpose                          |
| --------------------- | -------- | -------------------------------- | -------------------------------- |
| `OPENROUTER_API_KEY`  | no*      | —                                | Fallback key; *required unless set in Admin → Keys |
| `IMAGE_MODEL`         | no       | `google/gemini-nano-banana-3`    | Image generation model           |
| `ASSISTANT_MODEL`     | no       | `anthropic/claude-sonnet-4.5`    | Prompt designer model            |
| `ADMIN_KEY`           | no       | —                                | Admin API access without a login |
| `OPENROUTER_BASE_URL` | no       | `https://openrouter.ai/api/v1`   | OpenRouter endpoint              |
| `PUBLIC_URL`          | no       | unset (derived from request)     | Public address for SEO URLs      |
| `MUSO_HISTORY_LIMIT`  | no       | `200`                            | How many generations to keep     |
| `OPEN_SIGNUP`         | no       | `true`                           | `false` disables self sign-up    |
| `TRUST_PROXY`         | no       | unset                            | `1`/`true` behind a reverse proxy |
| `COOKIE_SECURE`       | no       | `false`                          | `Secure` flag on session cookies (HTTPS only) |
| `PORT`                | no       | `5180`                           | Listen port inside the container |

**Storage** — everything persistent lives in `/app/server/data` (generated
images, reference images, prompt library, variables, settings, history, and
`keys.json` holding admin-set API keys). The compose file mounts it as the
`muso-data` volume; back that volume up to keep your library — and treat it as
secret material, since it contains the keys. The image itself is stateless.

**Updating** — push changes to GitHub and let Dockhand pull/rebuild (its Git
integration), or run `docker compose up -d --build` on the host.

**Security note** — with accounts in place a sign-in gate protects the app,
but until the first account exists the instance runs **open** (anyone who can
reach the port can generate images and browse). Create the owner account early,
keep it on your LAN/VPN (e.g. Tailscale), bind to `127.0.0.1` behind an
authenticated reverse proxy, or use a host-level firewall. `ADMIN_KEY` only
gates admin API access, not the main app.

## Prompt variables

Write a template like:

```
A product photo of {{product}} on a marble counter in {{season}},
soft morning light, brand colors: {{brand_colors}}
```

Variables are typed and configured in the Variables panel (use the suggestion
search or click **+ Add variable**):

| Type     | Behavior                                                                  |
| -------- | ------------------------------------------------------------------------- |
| Text     | A free-text value you set.                                                 |
| Dropdown | Pick one of your options (e.g. season → summer / spring / fall / winter).   |
| Multi    | Pick any number of options — they join into the prompt.                    |
| Random   | One option is chosen at random on **every generation** (e.g. weather).      |
| Number   | A numeric value, optionally randomized within a min–max range.              |
| Built-in | Computed automatically: today's date, time of day, or the current season.   |

Variables appear highlighted (yellow) inside the prompt editor; missing values
are flagged before you generate; random variables show their last-used value.
Renaming a variable updates every `{{placeholder}}` in your prompt automatically.

### Image mentions

Uploaded reference images get a mention token derived from their filename
(`NDS-412.jpg` → `@NDS-412`), highlighted in cyan and offered in the `@`
autocomplete. Variables stay `{{…}}` in yellow — the two never collide:

```
Take the face from @NDS-412 and put it on a dog wearing {{outfit}}
```

At generation time each mention becomes “reference image N”, and a manifest
listing the uploaded files is prepended so the model can map numbers to images.

### Per-prompt variables

Saving a prompt snapshots your current variable values with it. Loading a saved
prompt restores those values (merging by name), so one template can serve
multiple clients or styles.

## Where things are stored

| Data                | Location                     |
| ------------------- | ---------------------------- |
| Generated images    | `server/data/generated/`     |
| Reference images    | `server/data/references/`    |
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
        ├── App.tsx              # layout, tabs, generation + auto-tagging flow
        ├── components/          # PromptPanel (+ PromptDesigner chat,
        │                        # VariablesSection, ImagesPanel),
        │                        # OutputPanel, ImagesLibrary, Stage
        └── lib/                 # image handling, localStorage recents, formatting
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
