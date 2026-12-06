const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const mongoose = require('mongoose');
const Video = require('../models/Video');
const Presentation = require('../models/Presentation');

// Tools for an agent to find sample videos and build /hello/<slug> pages.
// The agent does the choosing; this server only searches and writes.
// Pages are created as drafts (isActive: false) and go live via publish_presentation.

const DESCRIPTION_LIMIT = 280;

function ok(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent: data
  };
}

function fail(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function videoSummary(v) {
  const description = v.description && v.description.length > DESCRIPTION_LIMIT
    ? `${v.description.slice(0, DESCRIPTION_LIMIT)}…`
    : v.description;
  return {
    id: String(v._id),
    title: v.title || v.project,
    project: v.project,
    client: v.client,
    agency: v.agency || null,
    category: v.category || null,
    tags: v.tags || [],
    durationSeconds: v.duration ?? null,
    year: v.date ? new Date(v.date).getFullYear() : null,
    showOnSite: Boolean(v.showOnSite),
    description: description || null
  };
}

function presentationSummary(p, baseUrl) {
  return {
    id: String(p._id),
    client: p.client,
    slug: p.slug,
    status: !p.isActive ? 'draft' : (p.isExpired() ? 'expired' : 'live'),
    layout: p.layout,
    theme: p.theme,
    primaryColor: p.primaryColor,
    message: p.message || null,
    expiresAt: p.expiresAt || null,
    viewCount: p.viewCount,
    videos: (p.videos || []).filter(Boolean).map(v =>
      (v && v._id ? { id: String(v._id), title: v.title || v.project, client: v.client } : { id: String(v) })),
    previewUrl: `${baseUrl}/admin/presentations/${p._id}/preview`,
    publicUrl: `${baseUrl}/hello/${p.slug}`
  };
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Exact, case-insensitive match (facet values come from list_facets)
function exactCI(value) {
  return new RegExp(`^${escapeRegex(value.trim())}$`, 'i');
}

// Every id must be a valid, active video; order is preserved
async function resolveVideoIds(ids) {
  const invalid = ids.filter(id => !mongoose.isValidObjectId(id));
  if (invalid.length) return { error: `Not valid video ids: ${invalid.join(', ')}` };
  const found = await Video.find({ _id: { $in: ids }, isActive: true }).select('_id');
  const foundSet = new Set(found.map(v => String(v._id)));
  const missing = ids.filter(id => !foundSet.has(id));
  if (missing.length) return { error: `No active video with id: ${missing.join(', ')}` };
  return { ids: [...new Set(ids)] };
}

async function loadPresentation(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return Presentation.findById(id).populate('videos', 'title project client');
}

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex color like #c8932a');

const presentationFields = {
  message: z.string().max(5000).optional()
    .describe('Note to the client shown above the videos. HTML allowed: p, br, strong, em, u, ol, ul, li, a. Plain text is fine too.'),
  layout: z.enum(['grid', 'reel']).optional()
    .describe('grid: 3–6 videos in a grid with lightbox. reel: one large player with thumbnails below; suits more videos.'),
  theme: z.enum(['dark', 'light']).optional(),
  primaryColor: hexColor.optional().describe('Accent color. Omit to use the Firehawk default.'),
  expiresAt: z.string().datetime({ offset: true }).optional()
    .describe('ISO 8601 date-time after which the page shows as expired.'),
  clientLogo: z.string().url().optional().describe('URL of the client logo image.')
};

function createMcpServer({ baseUrl }) {
  const server = new McpServer({ name: 'firehawk-presentations', version: '1.0.0' });

  server.registerTool('list_facets', {
    title: 'List video facets',
    description: 'Tags, categories, agencies and clients across active videos, with counts. Call this first to learn the vocabulary for search_videos.',
    annotations: { readOnlyHint: true }
  }, async () => {
    const active = { isActive: true };
    const count = (field, unwind) => Video.aggregate([
      { $match: active },
      ...(unwind ? [{ $unwind: `$${field}` }] : []),
      { $match: { [field]: { $nin: [null, ''] } } },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $project: { _id: 0, value: '$_id', count: 1 } }
    ]);
    const [tags, categories, agencies, clients, total] = await Promise.all([
      count('tags', true), count('category'), count('agency'), count('client'),
      Video.countDocuments(active)
    ]);
    return ok({ totalActiveVideos: total, tags, categories, agencies, clients });
  });

  server.registerTool('search_videos', {
    title: 'Search videos',
    description: 'Find active videos by tag, category, agency, client or free text. All filters combine with AND. Returns compact summaries; use get_video for full detail.',
    inputSchema: {
      tags: z.array(z.string()).optional().describe('Tag values from list_facets.'),
      tagMatch: z.enum(['any', 'all']).default('any').describe('Match videos with any of the tags, or all of them.'),
      category: z.string().optional(),
      agency: z.string().optional(),
      client: z.string().optional(),
      text: z.string().optional().describe('Free-text search over client, project, title and tags.'),
      showOnSiteOnly: z.boolean().default(false).describe('Only videos flagged to show on the public site (approved showcase pieces).'),
      excludeIds: z.array(z.string()).optional().describe('Video ids to leave out, e.g. ones already chosen.'),
      limit: z.number().int().min(1).max(100).default(30)
    },
    annotations: { readOnlyHint: true }
  }, async (args) => {
    const query = { isActive: true };
    if (args.tags?.length) {
      const tags = args.tags.map(t => t.trim().toLowerCase());
      query.tags = args.tagMatch === 'all' ? { $all: tags } : { $in: tags };
    }
    if (args.category) query.category = exactCI(args.category);
    if (args.agency) query.agency = exactCI(args.agency);
    if (args.client) query.client = exactCI(args.client);
    if (args.text) query.$text = { $search: args.text };
    if (args.showOnSiteOnly) query.showOnSite = true;
    if (args.excludeIds?.length) {
      query._id = { $nin: args.excludeIds.filter(id => mongoose.isValidObjectId(id)) };
    }

    const [videos, total] = await Promise.all([
      Video.find(query).sort({ showOnSite: -1, date: -1 }).limit(args.limit),
      Video.countDocuments(query)
    ]);
    return ok({ total, returned: videos.length, videos: videos.map(videoSummary) });
  });

  server.registerTool('get_video', {
    title: 'Get video',
    description: 'Full detail for one video, including its full description and thumbnail URL.',
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: true }
  }, async ({ id }) => {
    if (!mongoose.isValidObjectId(id)) return fail(`Not a valid video id: ${id}`);
    const v = await Video.findById(id);
    if (!v) return fail(`No video with id ${id}`);
    return ok({ ...videoSummary(v), description: v.description || null, isActive: v.isActive, thumbnailUrl: v.thumbnailUrl });
  });

  server.registerTool('list_presentations', {
    title: 'List presentations',
    description: 'Recent presentations, newest first. Useful to check what a client has already been sent.',
    inputSchema: {
      client: z.string().optional().describe('Filter by client name (partial, case-insensitive).'),
      limit: z.number().int().min(1).max(50).default(20)
    },
    annotations: { readOnlyHint: true }
  }, async ({ client, limit }) => {
    const query = client ? { client: new RegExp(escapeRegex(client), 'i') } : {};
    const list = await Presentation.find(query)
      .populate('videos', 'title project client')
      .sort({ createdAt: -1 })
      .limit(limit);
    return ok({ presentations: list.map(p => presentationSummary(p, baseUrl)) });
  });

  server.registerTool('get_presentation', {
    title: 'Get presentation',
    description: 'One presentation with its videos in order, status and URLs.',
    inputSchema: { id: z.string() },
    annotations: { readOnlyHint: true }
  }, async ({ id }) => {
    const p = await loadPresentation(id);
    if (!p) return fail(`No presentation with id ${id}`);
    return ok(presentationSummary(p, baseUrl));
  });

  server.registerTool('create_presentation', {
    title: 'Create presentation (draft)',
    description: 'Create a presentation page as a draft. It is not visible to the client until publish_presentation. Returns a previewUrl for the admin to check it.',
    inputSchema: {
      client: z.string().min(1).describe('Client name shown on the page; also sets the URL slug.'),
      videoIds: z.array(z.string()).min(1).max(20).describe('Video ids in display order.'),
      ...presentationFields
    }
  }, async (args) => {
    const resolved = await resolveVideoIds(args.videoIds);
    if (resolved.error) return fail(resolved.error);
    const p = await Presentation.create({
      client: args.client,
      videos: resolved.ids,
      message: args.message,
      layout: args.layout || 'grid',
      theme: args.theme || 'dark',
      primaryColor: args.primaryColor,
      clientLogo: args.clientLogo,
      expiresAt: args.expiresAt,
      isActive: false
    });
    await p.populate('videos', 'title project client');
    return ok(presentationSummary(p, baseUrl));
  });

  server.registerTool('update_presentation', {
    title: 'Update presentation',
    description: 'Change a presentation. Only the fields given are changed. videoIds replaces the whole list (use it to add, remove or reorder). Does not change draft/live status.',
    inputSchema: {
      id: z.string(),
      client: z.string().min(1).optional().describe('Display name. The URL slug does not change.'),
      videoIds: z.array(z.string()).min(1).max(20).optional(),
      ...presentationFields
    }
  }, async ({ id, videoIds, ...fields }) => {
    const p = await loadPresentation(id);
    if (!p) return fail(`No presentation with id ${id}`);
    if (videoIds) {
      const resolved = await resolveVideoIds(videoIds);
      if (resolved.error) return fail(resolved.error);
      p.videos = resolved.ids;
    }
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) p[key] = value;
    }
    await p.save();
    await p.populate('videos', 'title project client');
    return ok(presentationSummary(p, baseUrl));
  });

  server.registerTool('publish_presentation', {
    title: 'Publish or unpublish presentation',
    description: 'Make a presentation live at its publicUrl, or take it back to draft. Only publish when the user has said to.',
    inputSchema: {
      id: z.string(),
      live: z.boolean().default(true).describe('true to publish, false to take it down.')
    },
    annotations: { destructiveHint: false, idempotentHint: true }
  }, async ({ id, live }) => {
    const p = await loadPresentation(id);
    if (!p) return fail(`No presentation with id ${id}`);
    p.isActive = live;
    await p.save();
    return ok(presentationSummary(p, baseUrl));
  });

  server.registerPrompt('build_presentation', {
    title: 'Build a presentation',
    description: 'Pick sample videos for a client and draft their presentation page.',
    argsSchema: {
      client: z.string().describe('Who the page is for.'),
      brief: z.string().describe('What they want to see: the kind of work, industry, tone, anything to avoid.'),
      mode: z.enum(['auto', 'shortlist']).describe('auto: pick and draft straight away. shortlist: propose options and wait for my picks.')
    }
  }, ({ client, brief, mode }) => {
    const steps = mode === 'auto'
      ? `Pick the best 3–6 and create the draft straight away. Then tell me which videos you chose and why (one line each), and give me the preview link.`
      : `Give me a numbered shortlist of about 10, one line each on why it fits. Wait for me to pick before creating anything. Then create the draft with my picks, in the order I give, and give me the preview link.`;
    return {
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: [
            `Build a Firehawk presentation page for ${client}.`,
            `Brief: ${brief}`,
            '',
            'Use list_facets to learn the tags and categories, then search_videos to find candidates. Prefer showOnSite videos, recent work, and variety (avoid several pieces from one campaign). Check list_presentations for what this client has already been sent.',
            steps,
            'Write a short, warm message to the client (2–3 sentences). Keep the page a draft; only publish when I say so.'
          ].join('\n')
        }
      }]
    };
  });

  return server;
}

module.exports = { createMcpServer };
