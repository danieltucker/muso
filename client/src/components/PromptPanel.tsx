import { useEffect, useState } from 'react';
import { api } from '../api';
import { extractVariables, substitute } from '../template';
import PromptDesigner from './PromptDesigner';
import type { Notify, SavedPrompt, Variables } from '../types';

interface Props {
  template: string;
  onTemplateChange: (template: string) => void;
  variables: Variables;
  onVariablesChange: (variables: Variables) => void;
  missingVars: string[];
  assistantModel?: string;
  notify: Notify;
}

export default function PromptPanel({
  template,
  onTemplateChange,
  variables,
  onVariablesChange,
  missingVars,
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

  function setVariableValue(key: string, value: string) {
    onVariablesChange({ ...variables, [key]: value });
  }

  function renameVariable(oldKey: string, rawNewKey: string) {
    const newKey = rawNewKey.trim();
    if (!newKey || newKey === oldKey) return;
    if (!/^[A-Za-z0-9_-]+$/.test(newKey)) {
      notify('Variable names may only contain letters, numbers, "-" and "_"', 'error');
      return;
    }
    if (newKey in variables) {
      notify(`A variable named “${newKey}” already exists`, 'error');
      return;
    }
    const next: Variables = {};
    for (const [key, value] of Object.entries(variables)) {
      next[key === oldKey ? newKey : key] = value;
    }
    onVariablesChange(next);
    onTemplateChange(template.replaceAll(`{{${oldKey}}}`, `{{${newKey}}}`));
  }

  function removeVariable(key: string) {
    const next = { ...variables };
    delete next[key];
    onVariablesChange(next);
  }

  function addVariable() {
    let i = 1;
    let name = `var${i}`;
    while (name in variables) name = `var${++i}`;
    onVariablesChange({ ...variables, [name]: '' });
  }

  return (
    <div>
      <section className="panel-section">
        <h3 className="panel-title">Prompt</h3>
        <textarea
          value={template}
          onChange={(e) => onTemplateChange(e.target.value)}
          placeholder={'Describe the image you want…\n\nUse {{variables}} for parts you reuse — a brand name, a style, a recurring subject.'}
          spellCheck={false}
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
          <p className="note warn">Missing values for: {missingVars.join(', ')} — add them in Variables below.</p>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <label className="check">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
            Show resolved prompt
          </label>
        </div>
        {showResolved && template.trim() && <pre className="resolved">{substitute(template, variables)}</pre>}
      </section>

      <PromptDesigner template={template} onUsePrompt={onTemplateChange} assistantModel={assistantModel} notify={notify} />

      <section className="panel-section">
        <h3 className="panel-title">Variables</h3>
        {Object.keys(variables).length === 0 && (
          <p className="note">
            Variables are key/value pairs substituted into any <code>{'{{variable}}'}</code> in your prompts.
          </p>
        )}
        {Object.entries(variables).map(([key, value]) => (
          <div className="var-row" key={key}>
            <input
              type="text"
              defaultValue={key}
              onBlur={(e) => renameVariable(key, e.target.value)}
              title="Variable name (edit, then click outside to rename)"
              spellCheck={false}
            />
            <input
              type="text"
              value={value}
              onChange={(e) => setVariableValue(key, e.target.value)}
              placeholder={`Value for ${key}…`}
            />
            <button className="var-remove" title="Remove variable" onClick={() => removeVariable(key)}>
              ✕
            </button>
          </div>
        ))}
        <button className="btn btn-small" onClick={addVariable}>
          + Add variable
        </button>
      </section>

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
