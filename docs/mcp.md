# Presentation MCP endpoint

`POST /mcp` lets Claude (or any MCP client) find sample videos and build `/hello/<slug>`
pages. Code: `routes/mcp.js` (transport) and `mcp/server.js` (tools).

## Server setup

In the server's `.env`:

```env
API_TOKEN=<64 hex chars: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
PUBLIC_BASE_URL=https://firehawk.tv
```

Restart the app (`pm2 restart firehawk`). The existing nginx `location /` already proxies
`/mcp`; responses are plain JSON, so no buffering changes are needed.

## Connect a client

**Claude Code**

```bash
claude mcp add --transport http firehawk https://firehawk.tv/mcp \
  --header "Authorization: Bearer <API_TOKEN>"
```

**Claude.ai / Claude Desktop** (custom connector; static headers are in beta)

Settings → Connectors → Add custom connector. URL `https://firehawk.tv/mcp`, sign-in
**None**, and under Request headers add `Authorization` = `Bearer <API_TOKEN>`.

## Using it

Run the `build_presentation` prompt (client, brief, mode), or just ask, e.g.:

- *"Make a page for Acme: automotive spots, cinematic. Pick them yourself."* (auto)
- *"Shortlist 10 sports pieces for Nike and let me choose."* (shortlist)

The agent creates a **draft** and returns a preview link (admin login needed). Nothing is
visible to the client until you tell it to publish.

## Tools

| Tool | Does |
|---|---|
| `list_facets` | Tags, categories, agencies, clients with counts |
| `search_videos` | Filter active videos by tags (any/all), category, agency, client, text, showOnSite |
| `get_video` | Full detail for one video |
| `list_presentations` / `get_presentation` | Existing pages, status, URLs |
| `create_presentation` | New page as a draft |
| `update_presentation` | Change videos/order, message, layout, theme, color, expiry |
| `publish_presentation` | Make live, or back to draft |

There is no delete tool on purpose: delete from the admin dashboard.

## Security

Anyone with `API_TOKEN` can read the video library and create or publish pages. Treat it
like the admin password, and rotate it (change `.env`, restart, update clients) if it leaks.
