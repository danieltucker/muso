import type { GenParams } from '../types';

interface Props {
  params: GenParams;
  onParamsChange: (params: GenParams) => void;
  imageModel?: string;
}

const ASPECTS = ['auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'];
const RESOLUTIONS = ['auto', '1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K'];
const QUALITIES = ['auto', 'low', 'medium', 'high'];
const FORMATS = ['auto', 'png', 'jpeg', 'webp'];
const BACKGROUNDS = ['auto', 'transparent', 'opaque'];
const COUNTS = [1, 2, 3, 4];

export default function OutputPanel({ params, onParamsChange, imageModel }: Props) {
  function update(patch: Partial<GenParams>) {
    onParamsChange({ ...params, ...patch });
  }

  const transparentWithJpeg = params.background === 'transparent' && params.outputFormat === 'jpeg';

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Model</h3>
        <p className="note" style={{ marginTop: 0 }}>
          <code>{imageModel || '…'}</code>
          <br />
          Configured via <code>IMAGE_MODEL</code> in .env — browse models at{' '}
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
            <span className="field-label">Format</span>
            <select value={params.outputFormat} onChange={(e) => update({ outputFormat: e.target.value })}>
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f === 'auto' ? 'Auto (model default)' : f.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Background</span>
            <select value={params.background} onChange={(e) => update({ background: e.target.value })}>
              {BACKGROUNDS.map((b) => (
                <option key={b} value={b}>
                  {b === 'auto' ? 'Auto' : b}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Images per generation</span>
            <select value={params.n} onChange={(e) => update({ n: Number(e.target.value) })}>
              {COUNTS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        {transparentWithJpeg && (
          <p className="note warn">Transparent backgrounds need PNG or WebP — JPEG has no alpha channel.</p>
        )}
      </section>

      <section className="panel-section">
        <h3 className="panel-title">Advanced</h3>
        <div className="field">
          <span className="field-label">Seed</span>
          <input
            type="text"
            inputMode="numeric"
            value={params.seed}
            onChange={(e) => update({ seed: e.target.value.replace(/[^0-9-]/g, '') })}
            placeholder="Random"
          />
          <span className="note">Fix the seed for more reproducible generations (where the model supports it).</span>
        </div>
        <p className="note">
          Options are only sent when set — models ignore the ones they don’t support. If a generation fails, set the
          offending option back to Auto. Settings persist automatically.
        </p>
      </section>
    </div>
  );
}
