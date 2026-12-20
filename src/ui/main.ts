import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  ComposerInitialData,
  PostVisibility,
  PublicAppState,
  PublishedPost,
} from '../shared/types.js';

const app = new App({ name: 'LinkedIn Publisher', version: '1.0.0' }, {});

type AttachmentMode = 'none' | 'image' | 'article';

let currentState: PublicAppState | null = null;
let currentDraftId: string | undefined;
let attachmentMode: AttachmentMode = 'none';
let imageBase64: string | undefined;
let imageMimeType: string | undefined;
let imageFileName: string | undefined;
let canOpenLinks = false;
let canSendMessage = false;

// DOM references
const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const connectionPill = $('connection-pill');
const libraryCount = $('library-count');
const banner = $('banner');

const commentaryInput = $<HTMLTextAreaElement>('commentary-input');
const visibilitySelect = $<HTMLSelectElement>('visibility-select');
const disableReshareInput = $<HTMLInputElement>('disable-reshare');
const charCounter = $('char-counter');

const attachImageBox = $('attach-image-box');
const attachArticleBox = $('attach-article-box');
const imageFileInput = $<HTMLInputElement>('image-file-input');
const imageFileNameEl = $('image-file-name');
const clearImageBtn = $<HTMLButtonElement>('clear-image-btn');
const imageAltInput = $<HTMLInputElement>('image-alt-input');

const articleUrlInput = $<HTMLInputElement>('article-url-input');
const articleTitleInput = $<HTMLInputElement>('article-title-input');
const articleDescInput = $<HTMLInputElement>('article-desc-input');

const saveDraftBtn = $<HTMLButtonElement>('save-draft-btn');
const newPostBtn = $<HTMLButtonElement>('new-post-btn');
const askAiBtn = $<HTMLButtonElement>('ask-ai-btn');
const publishBtn = $<HTMLButtonElement>('publish-btn');

const editorAvatar = $('editor-avatar');
const editorAuthorName = $('editor-author-name');
const previewAvatar = $('preview-avatar');
const previewAuthorName = $('preview-author-name');
const previewVisibility = $('preview-visibility');
const previewBody = $('preview-body');
const previewImageWrap = $('preview-image-wrap');
const previewImage = $<HTMLImageElement>('preview-image');
const previewArticleWrap = $('preview-article-wrap');
const previewArticleTitle = $('preview-article-title');
const previewArticleDesc = $('preview-article-desc');
const previewArticleUrl = $('preview-article-url');
const previewReshareAction = $('preview-reshare-action');

const draftsList = $('drafts-list');
const historyList = $('history-list');
const draftsCountLabel = $('drafts-count-label');
const historyCountLabel = $('history-count-label');

const settingsProfileCard = $('settings-profile-card');
const disconnectBtn = $<HTMLButtonElement>('disconnect-btn');
const tokenInput = $<HTMLInputElement>('token-input');
const urnInput = $<HTMLInputElement>('urn-input');
const apiVersionInput = $<HTMLInputElement>('api-version-input');
const saveTokenBtn = $<HTMLButtonElement>('save-token-btn');
const redirectUriCode = $('redirect-uri-code');
const clientIdInput = $<HTMLInputElement>('client-id-input');
const clientSecretInput = $<HTMLInputElement>('client-secret-input');
const startOAuthBtn = $<HTMLButtonElement>('start-oauth-btn');
const refreshStatusBtn = $<HTMLButtonElement>('refresh-status-btn');

function initials(name?: string): string {
  if (!name) return 'LI';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'LI';
}

function renderAvatar(el: HTMLElement, name?: string, picture?: string): void {
  el.innerHTML = '';
  if (picture) {
    const img = document.createElement('img');
    img.src = picture;
    img.alt = name || 'Profile';
    img.onerror = () => {
      el.textContent = initials(name);
    };
    el.appendChild(img);
  } else {
    el.textContent = initials(name);
  }
}

function showBanner(
  kind: 'info' | 'success' | 'error',
  text: string,
  action?: { label: string; onClick: () => void },
): void {
  banner.className = `banner ${kind}`;
  banner.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = text;
  banner.appendChild(span);

  const actions = document.createElement('div');
  actions.className = 'banner-actions';
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = action.label;
    btn.onclick = action.onClick;
    actions.appendChild(btn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-ghost btn-sm';
  close.textContent = 'Dismiss';
  close.onclick = () => banner.classList.add('hidden');
  actions.appendChild(close);
  banner.appendChild(actions);
}

function switchTab(tabName: 'compose' | 'library' | 'settings'): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLElement>('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tabName}`);
  });
}

function setAttachmentMode(mode: AttachmentMode): void {
  attachmentMode = mode;
  document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.attach === mode);
  });
  attachImageBox.classList.toggle('hidden', mode !== 'image');
  attachArticleBox.classList.toggle('hidden', mode !== 'article');
  updatePreview();
}

function updatePreview(): void {
  const text = commentaryInput.value;
  const len = text.length;
  charCounter.textContent = `${len.toLocaleString()} / 3,000`;
  charCounter.className =
    len > 2900 ? 'char-counter danger' : len > 2500 ? 'char-counter warn' : 'char-counter';

  if (text.trim()) {
    previewBody.textContent = text;
    previewBody.classList.remove('empty');
  } else {
    previewBody.textContent = 'Your LinkedIn post preview will appear here as you type...';
    previewBody.classList.add('empty');
  }

  previewVisibility.textContent =
    visibilitySelect.value === 'CONNECTIONS' ? 'Connections only' : 'Anyone';
  previewReshareAction.style.opacity = disableReshareInput.checked ? '0.35' : '1';

  if (attachmentMode === 'image' && imageBase64) {
    previewImage.src = imageBase64;
    previewImageWrap.classList.remove('hidden');
  } else {
    previewImageWrap.classList.add('hidden');
  }

  const artUrl = articleUrlInput.value.trim();
  if (attachmentMode === 'article' && artUrl) {
    previewArticleTitle.textContent = articleTitleInput.value.trim() || artUrl;
    previewArticleDesc.textContent = articleDescInput.value.trim();
    previewArticleDesc.classList.toggle('hidden', !articleDescInput.value.trim());
    previewArticleUrl.textContent = artUrl;
    previewArticleWrap.classList.remove('hidden');
  } else {
    previewArticleWrap.classList.add('hidden');
  }

  publishBtn.disabled = len === 0 || len > 3000;
}

function openExternal(url: string): void {
  if (canOpenLinks) {
    void app.openLink({ url });
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function renderState(state: PublicAppState): void {
  currentState = state;

  // Connection pill & author displays
  if (state.connected) {
    const name = state.profile?.name || 'Connected';
    connectionPill.textContent = `Connected · ${name}`;
    connectionPill.className = 'status-pill connected';
    editorAuthorName.textContent = name;
    previewAuthorName.textContent = name;
    renderAvatar(editorAvatar, name, state.profile?.picture);
    renderAvatar(previewAvatar, name, state.profile?.picture);
  } else {
    connectionPill.textContent = 'Not connected';
    connectionPill.className = 'status-pill disconnected';
    editorAuthorName.textContent = 'Not connected (open Settings)';
    previewAuthorName.textContent = 'Your LinkedIn Profile';
    renderAvatar(editorAvatar);
    renderAvatar(previewAvatar);
  }

  libraryCount.textContent = String(state.drafts.length + state.history.length);
  draftsCountLabel.textContent = `${state.drafts.length} draft${state.drafts.length === 1 ? '' : 's'}`;
  historyCountLabel.textContent = `${state.history.length} post${state.history.length === 1 ? '' : 's'}`;

  // Settings panel
  disconnectBtn.classList.toggle('hidden', !state.connected || state.tokenSource === 'env');
  redirectUriCode.textContent = state.redirectUri;
  if (!apiVersionInput.value) apiVersionInput.value = state.apiVersion;
  if (state.clientId && !clientIdInput.value) clientIdInput.value = state.clientId;
  if (state.profile?.personUrn && !urnInput.value) urnInput.value = state.profile.personUrn;

  if (state.connected) {
    const lines = [
      `<strong>${escapeHtml(state.profile?.name || 'LinkedIn Member')}</strong>`,
      state.profile?.email ? `<div>${escapeHtml(state.profile.email)}</div>` : '',
      `<div class="muted-text">Person URN: <code>${escapeHtml(state.profile?.personUrn || 'Not resolved')}</code></div>`,
      `<div class="muted-text">Token (${state.tokenSource}): <code>${escapeHtml(state.maskedToken || '••••')}</code>${
        state.tokenExpiresAt ? ` · Expires ${new Date(state.tokenExpiresAt).toLocaleDateString()}` : ''
      }</div>`,
    ];
    settingsProfileCard.innerHTML = lines.filter(Boolean).join('');
  } else {
    settingsProfileCard.textContent =
      'Not connected. Paste a LinkedIn Access Token or sign in via OAuth 2.0 below.';
  }

  // Drafts list
  draftsList.innerHTML = '';
  if (state.drafts.length === 0) {
    draftsList.innerHTML = '<div class="muted-text">No saved drafts yet.</div>';
  } else {
    for (const draft of state.drafts) {
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `
        <div class="list-item-body">
          <div class="list-item-text">${escapeHtml(draft.commentary || '(Empty draft)')}</div>
          <div class="list-item-meta">${draft.visibility} · Updated ${new Date(draft.updatedAt).toLocaleString()}</div>
        </div>
      `;
      const actions = document.createElement('div');
      actions.className = 'list-item-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn btn-secondary btn-sm';
      loadBtn.textContent = 'Edit';
      loadBtn.onclick = () => {
        currentDraftId = draft.id;
        commentaryInput.value = draft.commentary;
        visibilitySelect.value = draft.visibility;
        disableReshareInput.checked = draft.disableReshare;
        if (draft.articleUrl) {
          articleUrlInput.value = draft.articleUrl;
          articleTitleInput.value = draft.articleTitle || '';
          articleDescInput.value = draft.articleDescription || '';
          setAttachmentMode('article');
        } else {
          setAttachmentMode('none');
        }
        updatePreview();
        switchTab('compose');
        showBanner('info', `Loaded draft (${draft.id}).`);
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-ghost btn-sm';
      delBtn.textContent = 'Delete';
      delBtn.onclick = async () => {
        const res = await app.callServerTool({
          name: 'app_delete_draft',
          arguments: { id: draft.id },
        });
        const sc = res.structuredContent as { state?: PublicAppState } | undefined;
        if (sc?.state) renderState(sc.state);
      };

      actions.append(loadBtn, delBtn);
      item.appendChild(actions);
      draftsList.appendChild(item);
    }
  }

  // History list
  historyList.innerHTML = '';
  if (state.history.length === 0) {
    historyList.innerHTML = '<div class="muted-text">No posts published yet.</div>';
  } else {
    for (const post of state.history) {
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `
        <div class="list-item-body">
          <div class="list-item-text">${escapeHtml(post.commentary)}</div>
          <div class="list-item-meta">${post.visibility}${post.hasImage ? ' · Image' : ''}${
        post.articleUrl ? ' · Link' : ''
      } · ${new Date(post.publishedAt).toLocaleString()}</div>
        </div>
      `;
      const actions = document.createElement('div');
      actions.className = 'list-item-actions';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-secondary btn-sm';
      openBtn.textContent = 'View on LinkedIn';
      openBtn.onclick = () => openExternal(post.postUrl);

      actions.appendChild(openBtn);
      item.appendChild(actions);
      historyList.appendChild(item);
    }
  }

  updatePreview();
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function applyInitialData(data: ComposerInitialData): void {
  if (data.state) {
    renderState(data.state);
  }
  if (data.prefill) {
    currentDraftId = data.prefill.draftId;
    if (data.prefill.commentary !== undefined) {
      commentaryInput.value = data.prefill.commentary;
    }
    if (data.prefill.visibility) {
      visibilitySelect.value = data.prefill.visibility;
    }
    if (data.prefill.disableReshare !== undefined) {
      disableReshareInput.checked = data.prefill.disableReshare;
    }
    if (data.prefill.articleUrl) {
      articleUrlInput.value = data.prefill.articleUrl;
      articleTitleInput.value = data.prefill.articleTitle || '';
      articleDescInput.value = data.prefill.articleDescription || '';
      setAttachmentMode('article');
    }
    updatePreview();
  }
  if (data.error) {
    showBanner('error', data.error);
  } else if (data.mode === 'published' && data.justPublished) {
    const post = data.justPublished;
    showBanner('success', `Published to LinkedIn! (${post.postUrn})`, {
      label: 'Open on LinkedIn',
      onClick: () => openExternal(post.postUrl),
    });
  }
}

// --- Event Listeners ---

document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab as 'compose' | 'library' | 'settings';
    switchTab(tab);
  });
});

document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setAttachmentMode(btn.dataset.attach as AttachmentMode);
  });
});

commentaryInput.addEventListener('input', updatePreview);
visibilitySelect.addEventListener('change', updatePreview);
disableReshareInput.addEventListener('change', updatePreview);
articleUrlInput.addEventListener('input', updatePreview);
articleTitleInput.addEventListener('input', updatePreview);
articleDescInput.addEventListener('input', updatePreview);

imageFileInput.addEventListener('change', () => {
  const file = imageFileInput.files?.[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    showBanner('error', 'Image must be 8 MB or smaller.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    imageBase64 = typeof reader.result === 'string' ? reader.result : undefined;
    imageMimeType = file.type || 'image/png';
    imageFileName = file.name;
    imageFileNameEl.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
    clearImageBtn.classList.remove('hidden');
    updatePreview();
  };
  reader.readAsDataURL(file);
});

clearImageBtn.addEventListener('click', () => {
  imageBase64 = undefined;
  imageMimeType = undefined;
  imageFileName = undefined;
  imageFileInput.value = '';
  imageFileNameEl.textContent = 'PNG, JPG, GIF, or WebP (max 8 MB)';
  clearImageBtn.classList.add('hidden');
  updatePreview();
});

newPostBtn.addEventListener('click', () => {
  currentDraftId = undefined;
  commentaryInput.value = '';
  visibilitySelect.value = 'PUBLIC';
  disableReshareInput.checked = false;
  articleUrlInput.value = '';
  articleTitleInput.value = '';
  articleDescInput.value = '';
  imageBase64 = undefined;
  imageMimeType = undefined;
  imageFileName = undefined;
  imageFileInput.value = '';
  imageFileNameEl.textContent = 'PNG, JPG, GIF, or WebP (max 8 MB)';
  clearImageBtn.classList.add('hidden');
  setAttachmentMode('none');
  updatePreview();
});

saveDraftBtn.addEventListener('click', async () => {
  saveDraftBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_save_draft',
      arguments: {
        id: currentDraftId,
        commentary: commentaryInput.value,
        visibility: visibilitySelect.value as PostVisibility,
        disableReshare: disableReshareInput.checked,
        articleUrl: attachmentMode === 'article' ? articleUrlInput.value.trim() : undefined,
        articleTitle: attachmentMode === 'article' ? articleTitleInput.value.trim() : undefined,
        articleDescription: attachmentMode === 'article' ? articleDescInput.value.trim() : undefined,
      },
    });
    const sc = res.structuredContent as { draft?: { id: string }; state?: PublicAppState } | undefined;
    if (sc?.draft) currentDraftId = sc.draft.id;
    if (sc?.state) renderState(sc.state);
    showBanner('success', 'Draft saved.');
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Failed to save draft.');
  } finally {
    saveDraftBtn.disabled = false;
  }
});

askAiBtn.addEventListener('click', async () => {
  if (!canSendMessage) return;
  const draft = commentaryInput.value.trim();
  const prompt = draft
    ? `Please polish and tighten this LinkedIn post for clarity and engagement, then update the LinkedIn Post Composer with the improved version:\n\n${draft}`
    : 'Help me draft an engaging LinkedIn post and open it in the LinkedIn Post Composer.';
  await app.sendMessage({
    role: 'user',
    content: [{ type: 'text', text: prompt }],
  });
});

publishBtn.addEventListener('click', async () => {
  if (!currentState?.connected) {
    switchTab('settings');
    showBanner('info', 'Connect your LinkedIn account first before publishing.');
    return;
  }

  publishBtn.disabled = true;
  const originalLabel = publishBtn.textContent;
  publishBtn.textContent = 'Publishing...';

  try {
    const res = await app.callServerTool({
      name: 'app_publish_post',
      arguments: {
        commentary: commentaryInput.value,
        visibility: visibilitySelect.value as PostVisibility,
        disableReshare: disableReshareInput.checked,
        articleUrl: attachmentMode === 'article' ? articleUrlInput.value.trim() || undefined : undefined,
        articleTitle:
          attachmentMode === 'article' ? articleTitleInput.value.trim() || undefined : undefined,
        articleDescription:
          attachmentMode === 'article' ? articleDescInput.value.trim() || undefined : undefined,
        imageBase64: attachmentMode === 'image' ? imageBase64 : undefined,
        imageMimeType: attachmentMode === 'image' ? imageMimeType : undefined,
        imageAltText: attachmentMode === 'image' ? imageAltInput.value.trim() || undefined : undefined,
        draftId: currentDraftId,
      },
    });

    const sc = res.structuredContent as
      | { published?: PublishedPost; error?: string; state?: PublicAppState }
      | undefined;

    if (sc?.state) renderState(sc.state);

    if (res.isError || sc?.error) {
      showBanner('error', sc?.error || 'Failed to publish post to LinkedIn.');
    } else if (sc?.published) {
      const post = sc.published;
      currentDraftId = undefined;
      commentaryInput.value = '';
      imageBase64 = undefined;
      imageMimeType = undefined;
      imageFileName = undefined;
      clearImageBtn.classList.add('hidden');
      setAttachmentMode('none');
      updatePreview();
      showBanner('success', `Published to LinkedIn! (${post.postUrn})`, {
        label: 'View on LinkedIn',
        onClick: () => openExternal(post.postUrl),
      });
    }
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Unexpected error while publishing.');
  } finally {
    publishBtn.textContent = originalLabel;
    updatePreview();
  }
});

saveTokenBtn.addEventListener('click', async () => {
  saveTokenBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_save_credentials',
      arguments: {
        accessToken: tokenInput.value.trim() || undefined,
        manualPersonUrn: urnInput.value.trim() || undefined,
        apiVersion: apiVersionInput.value.trim() || undefined,
      },
    });
    const sc = res.structuredContent as { state?: PublicAppState; warning?: string } | undefined;
    if (sc?.state) renderState(sc.state);
    tokenInput.value = '';
    if (sc?.warning) {
      showBanner('info', sc.warning);
    } else {
      showBanner('success', 'LinkedIn credentials verified and saved!');
    }
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Failed to save credentials.');
  } finally {
    saveTokenBtn.disabled = false;
  }
});

startOAuthBtn.addEventListener('click', async () => {
  const clientId = clientIdInput.value.trim();
  const clientSecret = clientSecretInput.value.trim();
  if (!clientId) {
    showBanner('error', 'Enter your LinkedIn Client ID first.');
    return;
  }
  startOAuthBtn.disabled = true;
  try {
    const res = await app.callServerTool({
      name: 'app_start_oauth',
      arguments: {
        clientId,
        clientSecret: clientSecret || undefined,
      },
    });
    const sc = res.structuredContent as
      | { authUrl?: string; redirectUri?: string; state?: PublicAppState }
      | undefined;
    if (sc?.state) renderState(sc.state);
    if (res.isError || !sc?.authUrl) {
      showBanner('error', 'Could not start OAuth flow. Make sure Client Secret is provided.');
      return;
    }
    openExternal(sc.authUrl);
    showBanner(
      'info',
      `Opened LinkedIn sign-in in your browser. After approving, click "Refresh Status".`,
      {
        label: 'Refresh Status',
        onClick: () => void refreshState(),
      },
    );
  } catch (err) {
    showBanner('error', err instanceof Error ? err.message : 'Failed to start OAuth.');
  } finally {
    startOAuthBtn.disabled = false;
  }
});

refreshStatusBtn.addEventListener('click', () => void refreshState());

disconnectBtn.addEventListener('click', async () => {
  const res = await app.callServerTool({ name: 'app_disconnect', arguments: {} });
  const sc = res.structuredContent as { state?: PublicAppState } | undefined;
  if (sc?.state) renderState(sc.state);
  showBanner('info', 'Disconnected LinkedIn account.');
});

async function refreshState(): Promise<void> {
  const res = await app.callServerTool({ name: 'app_get_state', arguments: {} });
  const sc = res.structuredContent as PublicAppState | undefined;
  if (sc) {
    renderState(sc);
    if (sc.connected) {
      showBanner('success', `Connected as ${sc.profile?.name || 'LinkedIn Member'}.`);
    }
  }
}

// --- MCP App Lifecycle (register handlers BEFORE connect) ---

app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args === 'object') {
    const a = args as Record<string, unknown>;
    if (typeof a.commentary === 'string') {
      commentaryInput.value = a.commentary;
      updatePreview();
    }
  }
};

app.ontoolresult = (result) => {
  const sc = result.structuredContent as ComposerInitialData | undefined;
  if (sc && sc.state) {
    applyInitialData(sc);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init(): Promise<void> {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    const caps = app.getHostCapabilities();
    canOpenLinks = Boolean(caps?.openLinks);
    canSendMessage = Boolean(caps?.message);
    askAiBtn.classList.toggle('hidden', !canSendMessage);

    // Fetch initial state if no tool result has arrived yet (e.g. direct entrypoint open)
    if (!currentState) {
      await refreshState();
    }
  } catch (err) {
    showBanner(
      'error',
      `Failed to connect to MCP host: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

void init();
