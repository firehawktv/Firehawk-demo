// Stored colors from before the rebrand (form/model defaults) mean "not customised"
const LEGACY_DEFAULTS = ['#6a94c7', '#ef4444'];

// Render a presentation (videos already populated) with its layout template.
// Shared by the public /hello route and the admin preview.
function renderPresentation(res, presentation) {
  const template = presentation.layout === 'reel'
    ? 'presentation/reel'
    : 'presentation/grid';

  const custom = presentation.primaryColor;
  const accent = custom && !LEGACY_DEFAULTS.includes(custom.toLowerCase()) ? custom : '#c8932a';

  res.render(template, {
    accent,
    title: `${presentation.client} - Video Presentation`,
    presentation,
    videos: presentation.videos
  });
}

module.exports = { renderPresentation };
