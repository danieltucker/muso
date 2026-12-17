import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { buildResolution, extractMentions, extractVariables, rollRandoms, substitute } from '../template';
import { loadRecents, timeAgo } from '../lib/recents';
import type { RecentPrompt } from '../lib/recents';
import type { DesignerChatApi } from '../lib/useDesignerChat';
import HighlightEditor from './HighlightEditor';
import ImagesPanel from './ImagesPanel';
import OutputPanel from './OutputPanel';
import PromptDesigner from './PromptDesigner';
import VariablesSection, { TYPE_LABELS } from './VariablesSection';
import type { GenParams, Notify, SavedPrompt, SourceImage, Variables } from '../types';

interface Props {
  template: string;
  onTemplateChange: (template: string) => void;
  variables: Variables;
  onVariablesChange: (variables: Variables) => void;
  images: SourceImage[];
  onImagesChange: (images: SourceImage[]) => void;
  missingVars: string[];
  lastRandom: Record<string, string>;
  assistantModel?: string;
  notify: Notify;
  onGenerate: () => void;
  /** whether the stage has an image to hide */
  hasCurrent: boolean;
  /** add the stage's current image to the reference images */
  onUseCurrentAsReference: () => void;
  /** ask the app to run the Clear flow (in-app confirm dialog lives there) */
  onClearRequest: () => void;
  generating: boolean;
  canGenerate: boolean;
  /** generate new images privately (owner-only in the gallery) */
  genPrivate: boolean;
  onToggleGenPrivate: () => void;
  /** bumped by the app after each generation so the recent list refreshes */
  recentTick: number;
  params: GenParams;
  onParamsChange: (params: GenParams) => void;
  imageModel?: string;
  /** the shared design-assistant conversation (same one the floating window shows) */
  designer: DesignerChatApi;
}

export default function PromptPanel({
  template,
  onTemplateChange,
  variables,
  onVariablesChange,
  images,
  onImagesChange,
  missingVars,
  lastRandom,
  assistantModel,
  notify,
  onGenerate,
  hasCurrent,
  onUseCurrentAsReference,
  onClearRequest,
  generating,
  canGenerate,
  genPrivate,
  onToggleGenPrivate,
  recentTick,
  params,
  onParamsChange,
  imageModel,
  designer,
}: Props) {
  const [prompts, setPrompts] = useState<SavedPrompt[]>([]);
  const [saveName, setSaveName] = useState('');
  const [recents, setRecents] = useState<RecentPrompt[]>([]);
  const [varAddSignal, setVarAddSignal] = useState(0);
  // The design assistant docks right under the editor. Collapsing keeps it
  // mounted, so the conversation survives.
  const [assistantOpen, setAssistantOpen] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .listPrompts()
      .then(({ prompts }) => setPrompts(prompts))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setRecents(loadRecents());
  }, [recentTick]);

  const varNames = extractVariables(template);
  const mentionNames = extractMentions(template);
  const varNameSet = useMemo(() => new Set(variables.map((v) => v.name)), [variables]);
  const imgTokenSet = useMemo(() => new Set(images.map((i) => i.token)), [images]);

  const suggestions = useMemo(
    () => [
      ...variables.map((v) => ({ name: v.name, kind: 'var' as const, hint: TYPE_LABELS[v.type] })),
      ...images.map((i) => ({ name: i.token, kind: 'image' as const, hint: i.name })),
    ],
    [variables, images]
  );

  const unknownNames = varNames.filter((name) => !varNameSet.has(name) && !imgTokenSet.has(name));
  const unknownMentions = mentionNames.filter((name) => !imgTokenSet.has(name));

  const outputDirty = Boolean(
    params &&
      (params.aspectRatio !== 'auto' ||
        params.resolution !== 'auto' ||
        params.quality !== 'auto' ||
        String(params.seed ?? '').trim() !== '')
  );

  // Non-default output params shown as little tags under the editor.
  const paramTags: { key: string; label: string; reset: () => void }[] = [];
  if (params) {
    if (params.aspectRatio !== 'auto') {
      paramTags.push({
        key: 'aspectRatio',
        label: params.aspectRatio,
        reset: () => onParamsChange({ ...params, aspectRatio: 'auto' }),
      });
    }
    if (params.resolution !== 'auto') {
      paramTags.push({
        key: 'resolution',
        label: params.resolution,
        reset: () => onParamsChange({ ...params, resolution: 'auto' }),
      });
    }
    if (params.quality !== 'auto') {
      paramTags.push({
        key: 'quality',
        label: params.quality,
        reset: () => onParamsChange({ ...params, quality: 'auto' }),
      });
    }
    if (String(params.seed ?? '').trim() !== '') {
      paramTags.push({
        key: 'seed',
        label: `seed ${params.seed}`,
        reset: () => onParamsChange({ ...params, seed: '' }),
      });
    }
  }

  // Stable previews: re-roll randoms only when a random variable's options/range change.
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
      await api.savePrompt({
        name: saveName.trim() || 'Untitled prompt',
        template,
        variables: variables.map((v) => ({ ...v })),
      });
      setSaveName('');
      notify('Prompt saved to your library');
      await refreshPrompts();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }

  function loadPrompt(p: SavedPrompt) {
    onTemplateChange(p.template);
    if (p.variables?.length) {
      const merged = new Map(variables.map((v) => [v.name, v]));
      for (const snap of p.variables) merged.set(snap.name, { ...snap });
      onVariablesChange([...merged.values()]);
      notify(`Loaded “${p.name}” with its variable values`);
    } else {
      notify(`Loaded “${p.name}”`);
    }
  }

  async function overwritePrompt(p: SavedPrompt) {
    try {
      await api.updatePrompt(p.id, { template, variables: variables.map((v) => ({ ...v })) });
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
    <div ref={rootRef}>
      <section className="panel-section composer">
        <HighlightEditor
          value={template}
          onChange={onTemplateChange}
          placeholder={'Describe the image you want…'}
          varNames={varNameSet}
          imgNames={imgTokenSet}
          suggestions={suggestions}
          params={params ? { aspectRatio: params.aspectRatio, resolution: params.resolution, quality: params.quality } : undefined}
          onNewVariable={() => setVarAddSignal((n) => n + 1)}
          onSetParam={(key, value) => onParamsChange({ ...params, [key]: value })}
        />

        {paramTags.length > 0 && (
          <div className="param-tags">
            {paramTags.map((tag) => (
              <span className="param-tag" key={tag.key} title="Click ✕ to reset, or fine-tune in Output settings below">
                {tag.label}
                <button
                  type="button"
                  onClick={tag.reset}
                  title={`Reset ${tag.key}`}
                  aria-label={`Reset ${tag.key}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}

        <p className="hint">
          Type <b>/</b> for commands · <b>{'{{'}</b> variables · <b>@</b> images
        </p>

        {missingVars.length > 0 && (
          <p className="note warn">
            {missingVars.join(', ')} {missingVars.length === 1 ? 'needs' : 'need'} a value — set
            {missingVars.length === 1 ? ' it' : ' them'} in Variables below.
          </p>
        )}
        {unknownNames.length > 0 && (
          <p className="note warn">
            No variable or image named {unknownNames.map((n) => `“${n}”`).join(', ')} — add
            {unknownNames.length === 1 ? ' it' : ' them'} in Variables, or upload the image.
          </p>
        )}
        {unknownMentions.length > 0 && (
          <p className="note warn">
            No uploaded image named {unknownMentions.map((n) => `@${n}`).join(', ')} — upload it in Reference images
            below, or remove the mention.
          </p>
        )}

        {/* The filled-in prompt is only worth showing when variables actually
            resolve to something — otherwise it duplicates the editor text. */}
        {template.trim() && resolvedPreview !== template && (
          <>
            <p className="hint" style={{ margin: '10px 0 0' }}>
              Filled-in preview — variables resolved:
            </p>
            <pre className="resolved">{resolvedPreview}</pre>
          </>
        )}
      </section>

      {/* The design assistant docks right under the editor: write → think
          together → refine, one panel. Collapsing keeps the chat mounted. */}
      <section className={`assistant ${assistantOpen ? '' : 'assistant-min'}`}>
        <button
          type="button"
          className="assistant-head"
          onClick={() => setAssistantOpen((o) => !o)}
          aria-expanded={assistantOpen}
          title={assistantOpen ? 'Collapse the design assistant' : 'Open the design assistant'}
        >
          <span className="assistant-title">✦ Design assistant</span>
          {!assistantOpen && <span className="assistant-sub">improve · vary · rewrite</span>}
          <span className="assistant-chevron" aria-hidden="true">
            {assistantOpen ? '▾' : '▸'}
          </span>
        </button>
        <div className="assistant-body">
          <PromptDesigner chat={designer} images={images} />
        </div>
      </section>

      <ImagesPanel
        images={images}
        onImagesChange={onImagesChange}
        notify={notify}
        onUseCurrent={hasCurrent ? onUseCurrentAsReference : undefined}
      />

      <VariablesSection
        variables={variables}
        onChange={onVariablesChange}
        template={template}
        onTemplateChange={onTemplateChange}
        missing={missingVars}
        lastRandom={lastRandom}
        notify={notify}
        addSignal={varAddSignal}
      />

      <details className="panel-section">
        <summary className="panel-title panel-summary">
          Output settings{outputDirty ? ' · customized' : ''}
        </summary>
        <OutputPanel
          params={params}
          onParamsChange={onParamsChange}
          imageModel={imageModel}
          assistantModel={assistantModel}
        />
      </details>

      <details className="panel-section">
        <summary className="panel-title panel-summary">Recent prompts ({recents.length})</summary>
        {recents.length === 0 && (
          <p className="note">Prompts you generate are kept here on this device for quick reuse.</p>
        )}
        {recents.map((r, i) => (
          <button className="recent-item" key={`${r.at}-${i}`} onClick={() => onTemplateChange(r.template)} title="Load into the editor">
            <span className="recent-template">{r.template.replace(/\s+/g, ' ').slice(0, 90)}</span>
            <span className="recent-time">{timeAgo(r.at)}</span>
          </button>
        ))}
      </details>

      <details className="panel-section">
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
              <div className="prompt-item-preview">
                {p.template.replace(/\s+/g, ' ').slice(0, 80)}
                {p.variables?.length ? ` · ${p.variables.length} vars` : ''}
              </div>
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

      {/* The action bar sticks to the bottom of the panel (and of the phone
          screen, above the nav): Generate is always one tap away, wherever
          the scroll is. */}
      <div className="side-foot">
        <button
          type="button"
          className="btn btn-small btn-ghost foot-clear"
          disabled={!template.trim() && !hasCurrent}
          title="Clear the editor, hide the current image and reset the designer chat (the image stays in your library)"
          aria-label="Clear the workspace"
          onClick={onClearRequest}
        >
          ✕
        </button>
        <button
          type="button"
          className={`btn btn-small gen-private ${genPrivate ? 'active' : ''}`}
          onClick={onToggleGenPrivate}
          aria-pressed={genPrivate}
          title={
            genPrivate
              ? 'Private is ON — new images only show to you in the library (direct links and admins still reach them). Click for public.'
              : 'Click to generate privately — new images only show to you in the library (direct links and admins still reach them).'
          }
        >
          {genPrivate ? '🔒' : '🌐'}
        </button>
        <button className="btn btn-primary generate-btn" onClick={onGenerate} disabled={generating || !canGenerate}>
          {generating ? 'Generating…' : '⚡ Generate'}
        </button>
      </div>
    </div>
  );
}
