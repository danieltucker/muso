import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { buildResolution, extractVariables, rollRandoms, substitute } from '../template';
import HighlightEditor from './HighlightEditor';
import PromptDesigner from './PromptDesigner';
import VariablesSection from './VariablesSection';
import type { Notify, SavedPrompt, Variables } from '../types';

interface Props {
  template: string;
  onTemplateChange: (template: string) => void;
  variables: Variables;
  onVariablesChange: (variables: Variables) => void;
  missingVars: string[];
  lastRandom: Record<string, string>;
  assistantModel?: string;
  notify: Notify;
}

export default function PromptPanel({
  template,
  onTemplateChange,
  variables,
  onVariablesChange,
  missingVars,
  lastRandom,
  assistantModel,
  notify,
}: Props) {
  const [prompts, setPrompts] = useState<SavedPrompt[]>([]);
  const [saveName, setSaveName] = useState('');
  const [showResolved, setShowResolved] = useState(false);

  useEffect(() => {
    api
      .listPrompts()
      .then(({ prompts }) => setPrompts(prompts))
      .catch(() => {});
  }, []);

  const varNames = extractVariables(template);

  // Stable random previews: re-roll only when a random variable's options/range actually change.
  const randomKey = useMemo(
    () =>
      variables
        .filter((v) => v.type === 'random' || (v.type === 'number' && v.randomizeNumber))
        .map((v) => `${v.name}:${v.type}:${v.options.join(',')}:${v.min}:${v.max}`)
        .join(';'),
    [variables]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const previewPicks = useMemo(() => rollRandoms(variables), [randomKey]);
  const resolvedPreview = useMemo(
    () => substitute(template, buildResolution(variables, previewPicks).map),
    [template, variables, previewPicks]
  );

  const refreshPrompts = () =>
    api
      .listPrompts()
      .then(({ prompts }) => setPrompts(prompts))
      .catch((e) => notify((e as Error).message, 'error'));

  async function savePrompt() {
    if (!template.trim()) return;
    try {
      await api.savePrompt({ name: saveName.trim() || 'Untitled prompt', template });
      setSaveName('');
      notify('Prompt saved to your library');
      await refreshPrompts();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  function loadPrompt(p: SavedPrompt) {
    onTemplateChange(p.template);
    notify(`Loaded “${p.name}”`);
  }

  async function overwritePrompt(p: SavedPrompt) {
    try {
      await api.updatePrompt(p.id, { template });
      notify(`Updated “${p.name}” with the current prompt`);
      await refreshPrompts();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  async function removePrompt(p: SavedPrompt) {
    if (!window.confirm(`Delete “${p.name}” from your library?`)) return;
    try {
      await api.deletePrompt(p.id);
      await refreshPrompts();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Prompt</h3>
        <HighlightEditor
          value={template}
          onChange={onTemplateChange}
          placeholder={'Describe the image you want…\n\nUse {{variables}} for parts you reuse — a brand name, a style, a recurring subject.'}
        />
        {varNames.length > 0 && (
          <div className="row" style={{ marginTop: 8 }}>
            {varNames.map((name) => (
              <span key={name} className={`chip ${missingVars.includes(name) ? 'danger' : 'accent'}`}>
                {'{{'}
                {name}
                {'}}'}
              </span>
            ))}
          </div>
        )}
        {missingVars.length > 0 && (
          <p className="note warn">Missing values for: {missingVars.join(', ')} — set them in Variables below.</p>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <label className="check">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
            Show resolved prompt
          </label>
        </div>
        {showResolved && template.trim() && <pre className="resolved">{resolvedPreview}</pre>}
      </section>

      <PromptDesigner template={template} onUsePrompt={onTemplateChange} assistantModel={assistantModel} notify={notify} />

      <VariablesSection
        variables={variables}
        onChange={onVariablesChange}
        template={template}
        onTemplateChange={onTemplateChange}
        missing={missingVars}
        lastRandom={lastRandom}
        notify={notify}
      />

      <details className="panel-section" open>
        <summary className="panel-title panel-summary">Prompt library ({prompts.length})</summary>
        <div className="row" style={{ marginBottom: 10 }}>
          <input
            type="text"
            placeholder="Name this prompt…"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && savePrompt()}
          />
          <button className="btn" onClick={savePrompt} disabled={!template.trim()}>
            Save
          </button>
        </div>
        {prompts.length === 0 && <p className="note">No saved prompts yet. Write a prompt above and save it.</p>}
        {prompts.map((p) => (
          <div className="prompt-item" key={p.id}>
            <div className="prompt-item-main" onClick={() => loadPrompt(p)} title="Load into the editor">
              <div className="prompt-item-name">{p.name}</div>
              <div className="prompt-item-preview">{p.template.replace(/\s+/g, ' ').slice(0, 90)}</div>
            </div>
            <button
              className="btn btn-small btn-ghost"
              title="Overwrite the saved template with the current editor text"
              onClick={() => overwritePrompt(p)}
            >
              Update
            </button>
            <button className="btn btn-small btn-ghost btn-danger" title="Delete" onClick={() => removePrompt(p)}>
              ✕
            </button>
          </div>
        ))}
      </details>
    </div>
  );
}
