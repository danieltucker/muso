import { useState } from 'react';
import type { Notify, VariableDef, VariableType, Variables } from '../types';

interface Props {
  variables: Variables;
  onChange: (variables: Variables) => void;
  template: string;
  onTemplateChange: (template: string) => void;
  missing: string[];
  lastRandom: Record<string, string>;
  notify: Notify;
}

const TYPE_LABELS: Record<VariableType, string> = {
  text: 'Text',
  select: 'Dropdown',
  random: 'Random',
  number: 'Number',
};

const TYPE_HINTS: Record<VariableType, string> = {
  text: 'A free-text value you type.',
  select: 'Pick one of your options from a dropdown.',
  random: 'One option is chosen at random on every generation.',
  number: 'A numeric value — optionally randomized within a range.',
};

function emptyDraft(name: string): VariableDef {
  return { name, type: 'text', options: [''], value: '', min: null, max: null, randomizeNumber: false, description: '' };
}

function suggestName(variables: Variables): string {
  let i = 1;
  let name = `var${i}`;
  while (variables.some((v) => v.name === name)) name = `var${++i}`;
  return name;
}

function valuePreview(def: VariableDef): string {
  switch (def.type) {
    case 'text':
      return def.value || '—';
    case 'select':
      if (def.value) return def.value;
      return def.options.length ? `${def.options.length} options — none picked` : 'no options yet';
    case 'random':
      return `🎲 ${def.options.length} option${def.options.length === 1 ? '' : 's'}`;
    case 'number':
      if (def.randomizeNumber && def.min !== null && def.max !== null) return `🎲 ${def.min}–${def.max}`;
      return def.value || '—';
  }
}

export default function VariablesSection({
  variables,
  onChange,
  template,
  onTemplateChange,
  missing,
  lastRandom,
  notify,
}: Props) {
  const [draft, setDraft] = useState<VariableDef | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<string | null>(null);

  function openAdd() {
    setDraft(emptyDraft(suggestName(variables)));
    setIsNew(true);
    setEditingOriginal(null);
  }

  function openEdit(def: VariableDef) {
    setDraft({ ...def, options: def.options.length ? [...def.options] : [''] });
    setIsNew(false);
    setEditingOriginal(def.name);
  }

  function closePanel() {
    setDraft(null);
    setIsNew(false);
    setEditingOriginal(null);
  }

  function setOption(i: number, value: string) {
    if (!draft) return;
    const options = [...draft.options];
    options[i] = value;
    setDraft({ ...draft, options });
  }

  function removeOption(i: number) {
    if (!draft) return;
    const options = draft.options.filter((_, j) => j !== i);
    setDraft({
      ...draft,
      options: options.length ? options : [''],
      value: draft.options[i] === draft.value ? '' : draft.value,
    });
  }

  function setNumberField(field: 'min' | 'max', raw: string) {
    if (!draft) return;
    const trimmed = raw.trim();
    if (trimmed === '') {
      setDraft({ ...draft, [field]: null });
      return;
    }
    const num = Number(trimmed);
    if (Number.isFinite(num)) setDraft({ ...draft, [field]: num });
  }

  function save() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      notify('Variable names may only contain letters, numbers, "-" and "_"', 'error');
      return;
    }
    if (variables.some((v) => v.name === name && v.name !== editingOriginal)) {
      notify(`A variable named “${name}” already exists`, 'error');
      return;
    }

    const clean: VariableDef = {
      ...draft,
      name,
      options: draft.options.map((o) => o.trim()).filter(Boolean),
      value: draft.value.trim(),
      description: draft.description.trim(),
    };

    if ((clean.type === 'select' || clean.type === 'random') && clean.options.length === 0) {
      notify(`Add at least one option for a ${TYPE_LABELS[clean.type].toLowerCase()} variable`, 'error');
      return;
    }
    if (clean.type === 'number') {
      if (clean.randomizeNumber && (clean.min === null || clean.max === null)) {
        notify('Random numbers need both a min and a max', 'error');
        return;
      }
      if (!clean.randomizeNumber && clean.value !== '' && !/^-?\d+(\.\d+)?$/.test(clean.value)) {
        notify('The number value must be numeric', 'error');
        return;
      }
    }

    // Keep {{placeholders}} in the template in sync when renaming.
    if (!isNew && editingOriginal && editingOriginal !== name) {
      onTemplateChange(template.replaceAll(`{{${editingOriginal}}}`, `{{${name}}}`));
    }

    const others = variables.filter((v) => v.name !== editingOriginal);
    onChange([...others, clean]);
    notify(isNew ? `Variable “${name}” added` : `Variable “${name}” updated`);
    closePanel();
  }

  function remove(def: VariableDef) {
    if (!window.confirm(`Delete variable “${def.name}”? Placeholders in your prompts will stay as-is.`)) return;
    onChange(variables.filter((v) => v.name !== def.name));
  }

  return (
    <section className="panel-section">
      <h3 className="panel-title">Variables</h3>

      {variables.length === 0 && !draft && (
        <p className="note">
          Variables are reusable values substituted into any <code>{'{{variable}}'}</code> in your prompts — like a
          season dropdown or a randomly chosen weather condition.
        </p>
      )}

      {variables.map((def) => (
        <div className="var-item" key={def.name}>
          <div className="var-item-main">
            <div className="row" style={{ gap: 6 }}>
              <span className={`chip ${missing.includes(def.name) ? 'danger' : 'accent'}`}>
                {'{{'}
                {def.name}
                {'}}'}
              </span>
              <span className="var-type">{TYPE_LABELS[def.type]}</span>
              <span className="var-value">{valuePreview(def)}</span>
            </div>
            {def.type === 'random' && lastRandom[def.name] && (
              <span className="var-used">last used: {lastRandom[def.name]}</span>
            )}
            {def.description && <span className="var-desc">{def.description}</span>}
          </div>
          <button className="btn btn-small btn-ghost" title="Edit variable" onClick={() => openEdit(def)}>
            ✎
          </button>
          <button className="btn btn-small btn-ghost btn-danger" title="Delete variable" onClick={() => remove(def)}>
            ✕
          </button>
        </div>
      ))}

      {draft ? (
        <div className="var-card">
          <div className="field">
            <span className="field-label">Name</span>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="season"
              spellCheck={false}
              autoFocus
            />
          </div>

          <div className="field">
            <span className="field-label">Type</span>
            <div className="seg">
              {(Object.keys(TYPE_LABELS) as VariableType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`seg-btn ${draft.type === t ? 'active' : ''}`}
                  onClick={() => setDraft({ ...draft, type: t })}
                >
                  {TYPE_LABELS[t]}
                </button>
              ))}
            </div>
            <span className="note">{TYPE_HINTS[draft.type]}</span>
          </div>

          {draft.type === 'text' && (
            <div className="field">
              <span className="field-label">Value</span>
              <input
                type="text"
                value={draft.value}
                onChange={(e) => setDraft({ ...draft, value: e.target.value })}
                placeholder="summer"
              />
            </div>
          )}

          {(draft.type === 'select' || draft.type === 'random') && (
            <div className="field">
              <span className="field-label">
                Options{draft.type === 'select' ? ' — click one to make it the current value' : ''}
              </span>
              {draft.options.map((opt, i) => (
                <div className="opt-row" key={i}>
                  {draft.type === 'select' && (
                    <button
                      type="button"
                      className={`opt-pick ${opt !== '' && opt === draft.value ? 'active' : ''}`}
                      title="Use as current value"
                      onClick={() => setDraft({ ...draft, value: opt })}
                    >
                      {opt !== '' && opt === draft.value ? '◉' : '○'}
                    </button>
                  )}
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => setOption(i, e.target.value)}
                    placeholder={draft.type === 'random' ? 'sunny, rainy, foggy…' : 'option'}
                  />
                  <button type="button" className="var-remove" title="Remove option" onClick={() => removeOption(i)}>
                    ✕
                  </button>
                </div>
              ))}
              <button type="button" className="btn btn-small" onClick={() => setDraft({ ...draft, options: [...draft.options, ''] })}>
                + Add option
              </button>
            </div>
          )}

          {draft.type === 'number' && (
            <>
              <div className="grid-2">
                <div className="field">
                  <span className="field-label">Min</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.min ?? ''}
                    onChange={(e) => setNumberField('min', e.target.value)}
                    placeholder="1"
                  />
                </div>
                <div className="field">
                  <span className="field-label">Max</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.max ?? ''}
                    onChange={(e) => setNumberField('max', e.target.value)}
                    placeholder="5"
                  />
                </div>
              </div>
              {!draft.randomizeNumber && (
                <div className="field">
                  <span className="field-label">Value</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.value}
                    onChange={(e) => setDraft({ ...draft, value: e.target.value })}
                    placeholder="3"
                  />
                </div>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.randomizeNumber}
                  onChange={(e) => setDraft({ ...draft, randomizeNumber: e.target.checked })}
                />
                Pick a random number in the range on every generation
              </label>
            </>
          )}

          <div className="field">
            <span className="field-label">Note (optional)</span>
            <input
              type="text"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              placeholder="Shown under the variable in the list"
            />
          </div>

          <div className="row">
            <button type="button" className="btn btn-primary" onClick={save}>
              {isNew ? 'Add variable' : 'Save changes'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={closePanel}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className="btn btn-small" onClick={openAdd} style={{ marginTop: variables.length ? 4 : 8 }}>
          + Add variable
        </button>
      )}
    </section>
  );
}
