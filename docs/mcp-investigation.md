# MCP server for Firehawk presentations — investigation

_Built: see [mcp.md](mcp.md). Thumbnails were dropped: tags and categories are reliable enough._

**Question:** Can an agent (Claude) build a `/hello/<slug>` presentation page by picking
sample videos itself, or by offering a shortlist for you to choose from?

**Answer:** Yes. The data model already has what an agent needs (tags, category, agency,
client, title, description, duration, `showOnSite`), and creating a presentation is a
single document write. The work is a thin MCP layer plus fixing auth.

## Recommended shape

Mount a **remote MCP endpoint inside the existing Express app** (`POST /mcp`, Streamable
HTTP transport, official `@modelcontextprotocol/sdk`), behind a bearer token.

Why this over the alternatives:

| Option | Verdict |
|---|---|
| Remote MCP in Express (`/mcp`) | **Pick this.** Reuses Mongoose models, no extra process, works from Claude.ai (custom connector), Claude Desktop and Claude Code. |
| Local stdio MCP talking to Mongo | Needs a DB tunnel from your laptop; only works where you run it. |
| Agent calls the existing `/api/*` REST routes | Works today, but those routes have **no auth** (see below) and aren't shaped for an agent. |

## Tools

The agent does the choosing — no server-side AI/recommender needed. The server just
exposes good search + write tools.

| Tool | Purpose |
|---|---|
| `list_facets` | Distinct tags, categories, agencies, clients — so the agent knows the vocabulary. |
| `search_videos` | Filter by tag/category/agency/client/text, `showOnSite`, active only. Returns id, title, project, client, tags, duration, thumbnail URL. |
| `get_video` | Full detail for one video (optionally the thumbnail as an image so the agent can look at it). |
| `create_presentation` | Client, message, video ids (ordered), layout, theme, colors, expiry. Creates as **draft**. |
| `update_presentation` | Reorder/swap videos, edit message, change layout. |
| `publish_presentation` | Flip to active, return the live `/hello/<slug>` URL. |

Plus one MCP **prompt**, `build_presentation(client, brief, mode)`, where `mode` is
`auto` (agent picks 3–6 and drafts) or `shortlist` (agent proposes ~10 with one-line
reasons, waits for your picks, then drafts). The "I choose" flow is just the agent
asking you in chat — that works in every client. MCP elicitation could render a
picker UI, but client support is uneven; not worth it for v1.

## Things that must change first

_Status: done. `/api` auth via session or `API_TOKEN`, admin preview route, unused `password` field removed. Slug guessability left as is._

1. **`/api/videos` and `/api/presentations` are unauthenticated.** Anyone who finds the
   URL can create, edit or delete everything. Fix this regardless of MCP (session auth
   or the same bearer token). The DEPLOYMENT.md note about `/admin` being open is also
   stale — `/admin` now has login.
2. **No draft preview.** `findBySlugWithVideos` filters `isActive: true`, so an inactive
   draft can't be viewed. Add an admin-only preview route (e.g. `/admin/presentations/:id/preview`)
   so you can check the agent's page before it goes live.
3. **Previews count as views.** Opening `/hello/<slug>` calls `recordView()` and sends the
   ntfy push. Agent/admin previews should use the preview route so you don't get false
   "client viewed it" notifications.
4. **Slug is guessable** (client name, lowercased). Fine today, but worth knowing once
   an agent creates pages quickly. Separately, the `password` field is stored but never
   checked by the public route.

## Rough size

- MCP endpoint + 6 tools + prompt: ~250 lines, one new dependency (`@modelcontextprotocol/sdk`, official, v1.32.x).
- API auth fix + draft preview route: ~60 lines.
- Config: `MCP_TOKEN` in `.env`; nginx already proxies the app, so `/mcp` needs no extra setup
  beyond making sure streaming responses aren't buffered (`proxy_buffering off` for that location).

## Open question

Does the agent need to *see* the videos (thumbnails) to choose well, or are your
tags/categories reliable enough? If tagging is sparse, returning thumbnails as images
helps a lot; if it's good, text metadata is cheaper and faster.
