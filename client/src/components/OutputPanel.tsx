import type { GenParams } from '../types';

interface Props {
  params: GenParams;
  onParamsChange: (params: GenParams) => void;
  imageModel?: string;
  assistantModel?: string;
}

const ASPECTS = ['auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'];
const RESOLUTIONS = ['auto', '1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K'];
const QUALITIES = ['auto', 'low', 'medium', 'high'];

function shortModel(model?: string): string {
  if (!model) return '…';
  return model.includes('/') ? model.split('/').slice(1).join('/') : model;
}

export default function OutputPanel({ params, onParamsChange, imageModel, assistantModel }: Props) {
  function update(patch: Partial<GenParams>) {
    onParamsChange({ ...params, ...patch });
  }

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Models</h3>
        <div className="model-row">
          <span className="model-row-label">Image</span>
          <code title={imageModel}>{shortModel(imageModel)}</code>
        </div>
        <div className="model-row">
          <span className="model-row-label">Designer</span>
          <code title={assistantModel}>{shortModel(assistantModel)}</code>
        </div>
        <p className="note">
          Both are set in <code>.env</code> (<code>IMAGE_MODEL</code> / <code>ASSISTANT_MODEL</code>). Browse image
          models at{' '}
          <a href="https://openrouter.ai/models?output_modalities=image" target="_blank" rel="noreferrer">
            openrouter.ai/models
          </a>
          .
        </p>
      </section>

      <section className="panel-section">
        <h3 className="panel-title">Output</h3>
        <div className="grid-2">
          <div className="field">
            <span className="field-label">Aspect ratio</span>
            <select value={params.aspectRatio} onChange={(e) => update({ aspectRatio: e.target.value })}>
              {ASPECTS.map((r) => (
                <option key={r} value={r}>
                  {r === 'auto' ? 'Auto' : r}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Resolution</span>
            <select value={params.resolution} onChange={(e) => update({ resolution: e.target.value })}>
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r}>
                  {r === 'auto' ? 'Auto' : r}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Quality</span>
            <select value={params.quality} onChange={(e) => update({ quality: e.target.value })}>
              {QUALITIES.map((q) => (
                <option key={q} value={q}>
                  {q === 'auto' ? 'Auto' : q}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Seed</span>
            <input
              type="text"
              inputMode="numeric"
              value={params.seed}
              onChange={(e) => update({ seed: e.target.value.replace(/[^0-9-]/g, '') })}
              placeholder="Random"
            />
          </div>
        </div>
        <p className="note">
          Options are only sent when set — models ignore the ones they don’t support. If a generation fails, set the
          offending option back to Auto. Settings persist automatically.
        </p>
      </section>
    </div>
  );
}
