import { useEffect, useState } from 'react';
import type { Notify, VariableDef, VariableType, Variables } from '../types';

interface Props {
  variables: Variables;
  onChange: (variables: Variables) => void;
  template: string;
  onTemplateChange: (template: string) => void;
  missing: string[];
  lastRandom: Record<string, string>;
  notify: Notify;
  /** bump to open the add-variable panel (used by the / command menu) */
  addSignal?: number;
}

export const TYPE_LABELS: Record<VariableType, string> = {
  text: 'Text',
  select: 'Dropdown',
  multi: 'Multi',
  random: 'Random',
  number: 'Number',
  builtin: 'Built-in',
};

/** Types offered in the editor's segmented control (built-ins come from suggestions). */
const SEG_TYPES: VariableType[] = ['text', 'select', 'multi', 'random', 'number'];

const TYPE_HINTS: Record<VariableType, string> = {
  text: 'A free-text value you type.',
  select: 'Pick one of your options from a dropdown.',
  multi: 'Pick any number of options — they join into the prompt.',
  random: 'One option is chosen at random on every generation.',
  number: 'A numeric value — optionally randomized within a range.',
  builtin: 'Computed automatically at generation time.',
};

interface Suggestion {
  name: string;
  type: VariableType;
  builtin?: VariableDef['builtin'];
  description: string;
}

const SUGGESTIONS: Suggestion[] = [
  { name: 'today', type: 'builtin', builtin: 'today', description: "Today's date — filled in automatically" },
  { name: 'time', type: 'builtin', builtin: 'time', description: 'Current time of day' },
  { name: 'season', type: 'builtin', builtin: 'season', description: 'Season from the calendar date (northern hemisphere)' },
  { name: 'subject', type: 'text', description: 'The main thing in the image' },
  { name: 'style', type: 'text', description: 'Art style or medium' },
  { name: 'color-palette', type: 'text', description: 'Brand or mood colors' },
  { name: 'location', type: 'text', description: 'Where the scene takes place' },
  { name: 'mood', type: 'text', description: 'Emotional tone' },
  { name: 'lighting', type: 'text', description: 'e.g. golden hour, neon, overcast' },
  { name: 'camera', type: 'text', description: 'e.g. 85mm portrait, wide angle, drone shot' },
];

function emptyDraft(name: string): VariableDef {
  return {
    name,
    type: 'text',
    options: [''],
    value: '',
    selected: [],
    min: null,
    max: null,
    randomizeNumber: false,
    builtin: '',
    description: '',
  };
}

function suggestName(variables: Variables, base = 'var'): string {
  if (base === 'var') {
    let i = 1;
    let name = `var${i}`;
    while (variables.some((v) => v.name === name)) name = `var${++i}`;
    return name;
  }
  if (!variables.some((v) => v.name === base)) return base;
  let i = 2;
  while (variables.some((v) => v.name === `${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}

function valuePreview(def: VariableDef): string {
  switch (def.type) {
    case 'text':
      return def.value || '—';
    case 'select':
      if (def.value) return def.value;
      return def.options.length ? `${def.options.length} options — none picked` : 'no options yet';
    case 'multi':
      if (def.selected.length) return def.selected.join(', ');
      return def.options.length ? `${def.options.length} options — none picked` : 'no options yet';
    case 'builtin':
      return 'auto';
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
  addSignal,
}: Props) {
  const [draft, setDraft] = useState<VariableDef | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);

  // Search covers existing variables first, then starter suggestions.
  // A leading / or @ is ignored so "/sty" works like the editor's command menu.
  const normalizedQuery = query.replace(/^[/@\s]+/, '').trim().toLowerCase();
  const existingMatches = normalizedQuery
    ? variables.filter((v) => v.name.toLowerCase().includes(normalizedQuery))
    : [];
  const presetMatches = SUGGESTIONS.filter((s) => {
    if (variables.some((v) => v.name === s.name)) return false; // already exists — shown under "Your variables"
    if (!normalizedQuery) return true;
    return s.name.toLowerCase().includes(normalizedQuery) || s.description.toLowerCase().includes(normalizedQuery);
  });

  function openAdd(prefill?: Partial<VariableDef>) {
    const base = emptyDraft(prefill?.name ? suggestName(variables, prefill.name) : suggestName(variables));
    setDraft({ ...base, ...prefill, name: base.name });
    setIsNew(true);
    setEditingOriginal(null);
    setQuery('');
    setShowSuggestions(false);
  }

  // Open the add panel when triggered from elsewhere (the / command menu).
  useEffect(() => {
    if (addSignal && addSignal > 0) openAdd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSignal]);

  function openEdit(def: VariableDef) {
    setDraft({ ...def, options: def.options.length ? [...def.options] : [''], selected: [...def.selected] });
    setIsNew(false);
    setEditingOriginal(def.name);
    setQuery('');
    setShowSuggestions(false);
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
    const removed = draft.options[i];
    const options = draft.options.filter((_, j) => j !== i);
    setDraft({
      ...draft,
      options: options.length ? options : [''],
      value: draft.type === 'select' && removed === draft.value ? '' : draft.value,
      selected: draft.selected.filter((s) => s !== removed),
    });
  }

  function toggleSelected(opt: string) {
    if (!draft || !opt) return;
    const selected = draft.selected.includes(opt)
      ? draft.selected.filter((s) => s !== opt)
      : [...draft.selected, opt];
    setDraft({ ...draft, selected });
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
      selected: draft.selected.filter((s) => draft.options.map((o) => o.trim()).includes(s)),
      description: draft.description.trim(),
    };

    if (['select', 'multi', 'random'].includes(clean.type) && clean.options.length === 0) {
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
          Variables are reusable values for any <code>{'{{variable}}'}</code> in your prompts — like a season
          dropdown or a randomly chosen weather condition.
        </p>
      )}

      {variables.map((def) => {
        const isMissing = missing.includes(def.name);
        const metaText =
          def.type === 'builtin'
            ? 'Built-in'
            : isMissing
              ? def.type === 'select' || def.type === 'multi'
                ? `${TYPE_LABELS[def.type]} · ${def.options.length} options — pick one`
                : 'Not set'
              : `${TYPE_LABELS[def.type]} · ${valuePreview(def)}`;
        const subParts: string[] = [];
        if ((def.type === 'random' || (def.type === 'number' && def.randomizeNumber)) && lastRandom[def.name]) {
          subParts.push(`last: ${lastRandom[def.name]}`);
        }
        if (def.description) subParts.push(def.description);
        return (
          <div
            className="var-row-new"
            key={def.name}
            role="button"
            tabIndex={0}
            title="Click to edit"
            onClick={() => openEdit(def)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openEdit(def);
              }
            }}
          >
            <div className="var-row-main">
              <span className="var-name-line">
                <span className={`var-name ${isMissing ? 'warn' : ''}`}>{`{{${def.name}}}`}</span>
                <span className="var-meta">{metaText}</span>
              </span>
              {subParts.length > 0 && <span className="var-sub">{subParts.join(' · ')}</span>}
            </div>
            <button
              type="button"
              className="var-delete"
              title="Delete variable"
              onClick={(e) => {
                e.stopPropagation();
                remove(def);
              }}
            >
              ✕
            </button>
          </div>
        );
      })}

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
              {SEG_TYPES.map((t) => (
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

          {draft.type === 'builtin' && (
            <div className="field">
              <span className="field-label">Built-in value</span>
              <select
                value={draft.builtin}
                onChange={(e) => setDraft({ ...draft, builtin: e.target.value as VariableDef['builtin'] })}
              >
                <option value="today">Today’s date</option>
                <option value="time">Time of day</option>
                <option value="season">Season (from the calendar)</option>
              </select>
            </div>
          )}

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

          {(draft.type === 'select' || draft.type === 'multi' || draft.type === 'random') && (
            <div className="field">
              <span className="field-label">
                Options
                {draft.type === 'select' && ' — click one to make it the current value'}
                {draft.type === 'multi' && ' — click to toggle selections'}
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
                  {draft.type === 'multi' && (
                    <button
                      type="button"
                      className={`opt-pick ${opt !== '' && draft.selected.includes(opt) ? 'active' : ''}`}
                      title="Toggle selection"
                      onClick={() => toggleSelected(opt)}
                    >
                      {opt !== '' && draft.selected.includes(opt) ? '☑' : '☐'}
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
              <button
                type="button"
                className="btn btn-small"
                onClick={() => setDraft({ ...draft, options: [...draft.options, ''] })}
              >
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
        <>
          <div className="field" style={{ position: 'relative' }}>
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              placeholder="Find a variable — type a name ( / or @ optional)"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                if (existingMatches.length) {
                  openEdit(existingMatches[0]);
                } else if (presetMatches.length) {
                  const s = presetMatches[0];
                  openAdd({ name: s.name, type: s.type, builtin: s.builtin ?? '' });
                }
              }}
            />
            {showSuggestions && (existingMatches.length > 0 || presetMatches.length > 0) && (
              <div className="ac-list">
                {existingMatches.length > 0 && (
                  <div>
                    <div className="ac-group">Your variables</div>
                    {existingMatches.map((v) => (
                      <button
                        type="button"
                        key={`existing-${v.name}`}
                        className="ac-item"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          openEdit(v);
                        }}
                      >
                        <code>{`{{${v.name}}}`}</code>
                        <span className="ac-kind variable">{TYPE_LABELS[v.type]}</span>
                        <span className="ac-hint">{valuePreview(v)}</span>
                      </button>
                    ))}
                  </div>
                )}
                {presetMatches.length > 0 && (
                  <div>
                    <div className="ac-group">Suggestions</div>
                    {presetMatches.map((s) => (
                      <button
                        type="button"
                        key={`preset-${s.name}`}
                        className="ac-item"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          openAdd({ name: s.name, type: s.type, builtin: s.builtin ?? '' });
                        }}
                      >
                        <code>{`{{${s.name}}}`}</code>
                        <span className={`ac-kind ${s.type === 'builtin' ? 'builtin' : 'variable'}`}>
                          {s.type === 'builtin' ? 'built-in' : 'text'}
                        </span>
                        <span className="ac-hint">{s.description}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <button className="btn btn-small" onClick={() => openAdd()} style={{ marginTop: 4 }}>
            + Add variable
          </button>
        </>
      )}
    </section>
  );
}
