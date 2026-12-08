/**
 * Predefined prompt fragments offered by the editor's `/` menu.
 * `insert` is the phrase dropped into the prompt when the item is picked —
 * kept as standalone phrases so they read naturally mid-prompt.
 */
export interface Trait {
  label: string;
  insert: string;
}

export const TRAIT_GROUPS: { title: string; traits: Trait[] }[] = [
  {
    title: 'Style',
    traits: [
      { label: 'Studio Ghibli', insert: 'in the style of Studio Ghibli animation' },
      { label: 'Watercolor', insert: 'soft watercolor painting with paper texture' },
      { label: 'Oil painting', insert: 'rich oil painting with visible brushwork' },
      { label: 'Photorealistic', insert: 'photorealistic, ultra-detailed' },
      { label: 'Anime', insert: 'anime illustration style' },
      { label: 'Cyberpunk', insert: 'neon-lit cyberpunk aesthetic' },
      { label: 'Film noir', insert: 'high-contrast black-and-white film noir' },
      { label: 'Impressionist', insert: 'impressionist painting with loose strokes' },
      { label: 'Minimalist flat', insert: 'minimalist flat design, clean shapes' },
      { label: 'Pixel art', insert: 'retro pixel art' },
    ],
  },
  {
    title: 'Time of day',
    traits: [
      { label: 'Golden hour', insert: 'golden hour light' },
      { label: 'Sunset', insert: 'warm sunset glow' },
      { label: 'Blue hour', insert: 'blue hour twilight' },
      { label: 'Twilight', insert: 'soft twilight' },
      { label: 'Dawn', insert: 'first-light dawn' },
      { label: 'High noon', insert: 'harsh high-noon sun' },
      { label: 'Overcast', insert: 'soft overcast light' },
      { label: 'Night', insert: 'nighttime under a starry sky' },
    ],
  },
  {
    title: 'Camera',
    traits: [
      { label: 'Wide-angle', insert: 'wide-angle lens, expansive framing' },
      { label: 'Macro close-up', insert: 'macro close-up' },
      { label: '85mm portrait', insert: '85mm portrait lens, shallow depth of field' },
      { label: 'Low angle', insert: 'dramatic low-angle shot' },
      { label: "Bird's-eye", insert: "bird's-eye aerial view" },
      { label: 'Long exposure', insert: 'long exposure with motion trails' },
      { label: 'Bokeh', insert: 'creamy bokeh background' },
      { label: '35mm film', insert: 'shot on 35mm film, visible grain' },
      { label: 'Tilt-shift', insert: 'tilt-shift miniature effect' },
    ],
  },
  {
    title: 'Mood',
    traits: [
      { label: 'Serene', insert: 'serene and calm' },
      { label: 'Cozy', insert: 'cozy, warm interior feel' },
      { label: 'Melancholic', insert: 'melancholic, quiet longing' },
      { label: 'Whimsical', insert: 'whimsical and playful' },
      { label: 'Ominous', insert: 'ominous, foreboding atmosphere' },
      { label: 'Mysterious', insert: 'mysterious, fog-wrapped' },
      { label: 'Nostalgic', insert: 'nostalgic, faded-memory feel' },
      { label: 'Euphoric', insert: 'bright, euphoric energy' },
    ],
  },
];
