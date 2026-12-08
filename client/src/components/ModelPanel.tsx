import type { GenParams, ImageModel } from '../types';

interface Props {
  models: ImageModel[];
  params: GenParams;
  onParamsChange: (params: GenParams) => void;
}

const BASE_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const NEW_RATIOS = ['1:4', '4:1', '1:8', '8:1'];
const THINKING_LEVELS = [
  { value: '', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export default function ModelPanel({ models, params, onParamsChange }: Props) {
  const model = models.find((m) => m.id === params.model);
  const sizes = model?.sizes?.length ? model.sizes : ['1K', '2K', '4K'];
  const ratios = model?.newRatios ? [...BASE_RATIOS, ...NEW_RATIOS] : BASE_RATIOS;

  function update(patch: Partial<GenParams>) {
    onParamsChange({ ...params, ...patch });
  }

  function selectModel(id: string) {
    const next: GenParams = { ...params, model: id };
    const target = models.find((m) => m.id === id);
    if (target) {
      if (!target.newRatios && NEW_RATIOS.includes(next.aspectRatio)) next.aspectRatio = '1:1';
      if (target.sizes.length && !target.sizes.includes(next.imageSize)) {
        next.imageSize = target.sizes.includes('2K') ? '2K' : target.sizes[0];
      }
      if (!target.transparency) next.background = 'auto';
      if (!target.thinking) next.thinkingLevel = '';
      if (!target.grounding) next.grounding = false;
    }
    onParamsChange(next);
  }

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Model</h3>
        <div className="field">
          <select value={params.model} onChange={(e) => selectModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.badge ? ` · ${m.badge}` : ''}
              </option>
            ))}
          </select>
        </div>
        {model && <p className="note">{model.description}</p>}
      </section>

      <section className="panel-section">
        <h3 className="panel-title">Output</h3>
        <div className="grid-2">
          <div className="field">
            <span className="field-label">Aspect ratio</span>
            <select value={params.aspectRatio} onChange={(e) => update({ aspectRatio: e.target.value })}>
              {ratios.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Resolution</span>
            <select value={params.imageSize} onChange={(e) => update({ imageSize: e.target.value })}>
              {sizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Format</span>
            <select value={params.mimeType} onChange={(e) => update({ mimeType: e.target.value })}>
              <option value="image/png">PNG</option>
              <option value="image/jpeg">JPEG</option>
            </select>
          </div>
          {model?.transparency ? (
            <div className="field">
              <span className="field-label">Background</span>
              <select value={params.background} onChange={(e) => update({ background: e.target.value })}>
                <option value="auto">Auto</option>
                <option value="transparent">Transparent (PNG)</option>
                <option value="opaque">Opaque</option>
              </select>
            </div>
          ) : (
            <div className="field">
              <span className="field-label">Background</span>
              <select value="auto" disabled>
                <option value="auto">Auto</option>
              </select>
              <span className="note" style={{ marginTop: 2 }}>
                Transparency is a Nano Banana 3 feature
              </span>
            </div>
          )}
        </div>
      </section>

      <section className="panel-section">
        <h3 className="panel-title">Advanced</h3>
        {model?.thinking && (
          <div className="field">
            <span className="field-label">Thinking level</span>
            <select value={params.thinkingLevel} onChange={(e) => update({ thinkingLevel: e.target.value })}>
              {THINKING_LEVELS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <span className="note">Reasoning before generation — slower, but better for complex instructions.</span>
          </div>
        )}
        {model?.grounding && (
          <label className="check">
            <input
              type="checkbox"
              checked={params.grounding}
              onChange={(e) => update({ grounding: e.target.checked })}
            />
            Google Search grounding
          </label>
        )}
        <p className="note">
          Settings persist automatically and are reused for your next generation.
        </p>
      </section>
    </div>
  );
}
