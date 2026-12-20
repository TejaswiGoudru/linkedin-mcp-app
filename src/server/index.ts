import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { StateStore, DEFAULT_API_VERSION } from './storage.js';
import {
  fetchUserProfile,
  publishPostToLinkedIn,
  startLinkedInOAuth,
  closeActiveOAuthServer,
} from './linkedin.js';
import type { ComposerInitialData, PostVisibility } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://linkedin/composer.html';

function parseCliArgs(argv: string[]): { dataDir?: string; htmlPath?: string } {
  let dataDir: string | undefined;
  let htmlPath: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data_dir=')) {
      dataDir = arg.slice('--data_dir='.length);
    } else if (arg === '--data_dir' && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith('--html=')) {
      htmlPath = arg.slice('--html='.length);
    } else if (arg === '--html' && argv[i + 1]) {
      htmlPath = argv[++i];
    }
  }
  return { dataDir, htmlPath };
}

const cli = parseCliArgs(process.argv.slice(2));
const store = new StateStore(cli.dataDir);

function loadUiHtml(): string {
  const candidates = [
    cli.htmlPath,
    process.env.LINKEDIN_APP_HTML,
    path.resolve(__dirname, 'ui/index.html'),
    path.resolve(__dirname, '../dist/ui/index.html'),
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  throw new Error(
    `LinkedIn MCP App UI bundle not found. Checked: ${candidates.join(', ')}. Run "npm run build" first.`,
  );
}

async function resolveProfileIfConnected(): Promise<void> {
  const { token } = store.getActiveAccessToken();
  if (!token) return;
  if (store.getProfile()) return;
  try {
    const profile = await fetchUserProfile(token);
    store.setProfile(profile);
  } catch {
    // Best-effort; user can still set a manual Person URN in Settings.
  }
}

async function executePublish(input: {
  commentary: string;
  visibility?: PostVisibility;
  disableReshare?: boolean;
  articleUrl?: string;
  articleTitle?: string;
  articleDescription?: string;
  imageBase64?: string;
  imageMimeType?: string;
  imageAltText?: string;
  draftId?: string;
}) {
  const { token } = store.getActiveAccessToken();
  if (!token) {
    throw new Error(
      'LinkedIn is not connected yet. Open the LinkedIn Publisher app Settings tab to paste a LinkedIn Access Token or sign in via OAuth 2.0.',
    );
  }

  let profile = store.getProfile();
  if (!profile) {
    profile = await fetchUserProfile(token);
    store.setProfile(profile);
  }

  const creds = store.getCredentials();
  const visibility: PostVisibility = input.visibility || 'PUBLIC';

  const result = await publishPostToLinkedIn({
    accessToken: token,
    authorUrn: profile.personUrn,
    commentary: input.commentary,
    visibility,
    disableReshare: input.disableReshare,
    articleUrl: input.articleUrl,
    articleTitle: input.articleTitle,
    articleDescription: input.articleDescription,
    imageBase64: input.imageBase64,
    imageMimeType: input.imageMimeType,
    imageAltText: input.imageAltText,
    apiVersion: creds.apiVersion || DEFAULT_API_VERSION,
  });

  const record = store.addPublishedPost({
    postUrn: result.postUrn,
    postUrl: result.postUrl,
    commentary: input.commentary.trim(),
    visibility,
    hasImage: result.hasImage,
    articleUrl: input.articleUrl?.trim() || undefined,
    publishedAt: new Date().toISOString(),
  });

  if (input.draftId) {
    store.deleteDraft(input.draftId);
  }

  return record;
}

const server = new McpServer({
  name: 'linkedin-publisher',
  version: '1.0.0',
});

// Register the self-contained MCP App HTML resource
registerAppResource(
  server,
  'LinkedIn Post Composer',
  APP_URI,
  {
    description: 'Interactive LinkedIn Post Composer, Live Preview, Drafts, and Settings UI',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
        csp: {
          resourceDomains: ['https://media.licdn.com'],
        },
      },
    },
  },
  async (uri) => {
    const html = loadUiHtml();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
              csp: {
                resourceDomains: ['https://media.licdn.com'],
              },
            },
          },
        },
      ],
    };
  },
);

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'LinkedIn Publisher', hideFloatingComposer: true },
      { type: 'global', title: 'LinkedIn Publisher' },
    ],
  },
};

const INLINE_META = {
  ui: { resourceUri: APP_URI },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] as ('model' | 'app')[] },
};

// 1. Interactive composer tool (also exposed as aux_pane & global entrypoints; all args optional!)
registerAppTool(
  server,
  'compose_linkedin_post',
  {
    title: 'LinkedIn Post Composer',
    description:
      'Opens the interactive LinkedIn Post Composer UI with a live feed preview, optional image/article attachment, drafts, and one-click publishing. Call this when the user wants to draft, preview, refine, or publish a LinkedIn post.',
    inputSchema: {
      commentary: z
        .string()
        .max(3000)
        .optional()
        .describe('Initial post text / commentary (up to 3,000 characters).'),
      visibility: z
        .enum(['PUBLIC', 'CONNECTIONS'])
        .optional()
        .describe('Post audience visibility: PUBLIC (anyone) or CONNECTIONS.'),
      disableReshare: z
        .boolean()
        .optional()
        .describe('If true, disables resharing by other members.'),
      articleUrl: z
        .string()
        .url()
        .optional()
        .describe('Optional article/link URL to attach to the post.'),
      articleTitle: z.string().optional().describe('Optional title for the attached link.'),
      articleDescription: z
        .string()
        .optional()
        .describe('Optional description for the attached link.'),
      draftId: z.string().optional().describe('Optional existing draft ID to load.'),
    },
    _meta: PANE_META,
  },
  async (args) => {
    await resolveProfileIfConnected();
    const state = store.getPublicState();

    let prefill = {
      draftId: args.draftId,
      commentary: args.commentary,
      visibility: args.visibility,
      disableReshare: args.disableReshare,
      articleUrl: args.articleUrl,
      articleTitle: args.articleTitle,
      articleDescription: args.articleDescription,
    };

    if (args.draftId) {
      const found = state.drafts.find((d) => d.id === args.draftId);
      if (found) {
        prefill = {
          draftId: found.id,
          commentary: args.commentary ?? found.commentary,
          visibility: args.visibility ?? found.visibility,
          disableReshare: args.disableReshare ?? found.disableReshare,
          articleUrl: args.articleUrl ?? found.articleUrl,
          articleTitle: args.articleTitle ?? found.articleTitle,
          articleDescription: args.articleDescription ?? found.articleDescription,
        };
      }
    }

    const structured: ComposerInitialData = {
      mode: 'compose',
      state,
      prefill,
    };

    const statusLine = state.connected
      ? `Connected as ${state.profile?.name || 'LinkedIn Member'} (${state.profile?.personUrn || 'URN pending'}).`
      : 'Not connected to LinkedIn yet — open the Settings tab in the composer UI to connect.';

    return {
      content: [
        {
          type: 'text',
          text: `Opened LinkedIn Post Composer. ${statusLine}${
            prefill.commentary
              ? ` Pre-filled ${prefill.commentary.length} characters ready for review and publishing.`
              : ''
          }`,
        },
      ],
      structuredContent: structured as unknown as Record<string, unknown>,
    };
  },
);

// 2. Direct publish tool (callable by model after user confirms, renders confirmation in UI)
registerAppTool(
  server,
  'publish_linkedin_post',
  {
    title: 'Publish LinkedIn Post',
    description:
      'Directly publishes a post to LinkedIn using the authenticated account and displays the published confirmation card. Only call this when the user explicitly asks to publish now.',
    inputSchema: {
      commentary: z
        .string()
        .min(1)
        .max(3000)
        .describe('The text content of the LinkedIn post (1 to 3,000 characters).'),
      visibility: z
        .enum(['PUBLIC', 'CONNECTIONS'])
        .optional()
        .describe('Audience visibility (default: PUBLIC).'),
      disableReshare: z
        .boolean()
        .optional()
        .describe('Whether to disable resharing (default: false).'),
      articleUrl: z.string().url().optional().describe('Optional URL to attach as an article card.'),
      articleTitle: z.string().optional().describe('Optional title for the attached article.'),
      articleDescription: z
        .string()
        .optional()
        .describe('Optional description for the attached article.'),
    },
    _meta: INLINE_META,
  },
  async (args) => {
    try {
      const record = await executePublish({
        commentary: args.commentary,
        visibility: args.visibility,
        disableReshare: args.disableReshare,
        articleUrl: args.articleUrl,
        articleTitle: args.articleTitle,
        articleDescription: args.articleDescription,
      });

      const structured: ComposerInitialData = {
        mode: 'published',
        state: store.getPublicState(),
        justPublished: record,
      };

      return {
        content: [
          {
            type: 'text',
            text: `Published post to LinkedIn!\nURN: ${record.postUrn}\nURL: ${record.postUrl}`,
          },
        ],
        structuredContent: structured as unknown as Record<string, unknown>,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const structured: ComposerInitialData = {
        mode: 'compose',
        state: store.getPublicState(),
        prefill: {
          commentary: args.commentary,
          visibility: args.visibility,
          disableReshare: args.disableReshare,
          articleUrl: args.articleUrl,
          articleTitle: args.articleTitle,
          articleDescription: args.articleDescription,
        },
        error: message,
      };
      return {
        isError: true,
        content: [{ type: 'text', text: `Failed to publish LinkedIn post: ${message}` }],
        structuredContent: structured as unknown as Record<string, unknown>,
      };
    }
  },
);

// 3. Status check tool (model-visible, never exposes tokens)
server.registerTool(
  'linkedin_status',
  {
    title: 'LinkedIn Connection Status',
    description:
      'Checks whether LinkedIn credentials are configured, returns the connected profile name/URN, and lists draft and published post counts.',
  },
  async () => {
    await resolveProfileIfConnected();
    const state = store.getPublicState();
    const summary = state.connected
      ? `LinkedIn connected (${state.tokenSource} token).\nProfile: ${state.profile?.name || 'Unknown'} (${state.profile?.personUrn || 'URN not resolved'})\nDrafts: ${state.drafts.length}\nPublished posts: ${state.history.length}`
      : `LinkedIn is not connected.\nDrafts: ${state.drafts.length}\nPublished posts: ${state.history.length}\nUse compose_linkedin_post to open the Settings tab and connect your account.`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        connected: state.connected,
        tokenSource: state.tokenSource,
        profile: state.profile,
        draftCount: state.drafts.length,
        publishedCount: state.history.length,
      },
    };
  },
);

// --- App-Only Tools (hidden from model, called directly by the MCP App UI) ---

server.registerTool(
  'app_get_state',
  {
    title: 'Get LinkedIn App State',
    description: 'Returns the current connection status, profile, drafts, and publish history.',
    _meta: APP_ONLY_META,
  },
  async () => {
    await resolveProfileIfConnected();
    const state = store.getPublicState();
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: state as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  'app_save_credentials',
  {
    title: 'Save LinkedIn Credentials',
    description: 'Saves LinkedIn access token, OAuth app settings, or manual Person URN.',
    inputSchema: {
      accessToken: z.string().optional(),
      clientId: z.string().optional(),
      clientSecret: z.string().optional(),
      apiVersion: z.string().optional(),
      manualPersonUrn: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const patch: Record<string, unknown> = {};
    if (args.accessToken !== undefined && args.accessToken.trim()) {
      patch.accessToken = args.accessToken.trim();
    }
    if (args.clientId !== undefined) {
      patch.clientId = args.clientId.trim() || undefined;
    }
    if (args.clientSecret !== undefined && args.clientSecret.trim()) {
      patch.clientSecret = args.clientSecret.trim();
    }
    if (args.apiVersion !== undefined && args.apiVersion.trim()) {
      patch.apiVersion = args.apiVersion.trim();
    }
    if (args.manualPersonUrn !== undefined) {
      patch.manualPersonUrn = args.manualPersonUrn.trim() || undefined;
    }

    store.updateCredentials(patch);

    let warning: string | undefined;
    const { token } = store.getActiveAccessToken();
    if (token) {
      try {
        const profile = await fetchUserProfile(token);
        store.setProfile(profile);
      } catch (err) {
        warning =
          err instanceof Error
            ? err.message
            : 'Token saved, but /v2/userinfo failed. Provide a manual Person URN if needed.';
      }
    }

    return {
      content: [{ type: 'text', text: warning ? `Saved with warning: ${warning}` : 'Credentials saved.' }],
      structuredContent: {
        state: store.getPublicState(),
        warning,
      },
    };
  },
);

server.registerTool(
  'app_start_oauth',
  {
    title: 'Start LinkedIn OAuth Flow',
    description: 'Starts a local OAuth callback listener and returns the LinkedIn authorization URL.',
    inputSchema: {
      clientId: z.string().min(1),
      clientSecret: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const existing = store.getCredentials();
    const clientId = args.clientId.trim();
    const clientSecret = args.clientSecret?.trim() || existing.clientSecret;
    if (!clientSecret) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Client Secret is required to start OAuth.' }],
      };
    }

    store.updateCredentials({ clientId, clientSecret });

    const { authUrl, redirectUri } = await startLinkedInOAuth({
      clientId,
      clientSecret,
      redirectPort: existing.redirectPort,
      onSuccess: ({ accessToken, expiresIn, profile }) => {
        const tokenExpiresAt = expiresIn
          ? new Date(Date.now() + expiresIn * 1000).toISOString()
          : undefined;
        store.updateCredentials({ accessToken, tokenExpiresAt });
        if (profile) {
          store.setProfile(profile);
        }
      },
    });

    return {
      content: [{ type: 'text', text: `OAuth ready on ${redirectUri}` }],
      structuredContent: {
        authUrl,
        redirectUri,
        state: store.getPublicState(),
      },
    };
  },
);

server.registerTool(
  'app_disconnect',
  {
    title: 'Disconnect LinkedIn Account',
    description: 'Clears the stored LinkedIn access token and cached profile.',
    _meta: APP_ONLY_META,
  },
  async () => {
    closeActiveOAuthServer();
    store.clearAccessToken();
    return {
      content: [{ type: 'text', text: 'Disconnected.' }],
      structuredContent: {
        state: store.getPublicState(),
      },
    };
  },
);

server.registerTool(
  'app_save_draft',
  {
    title: 'Save Post Draft',
    description: 'Creates or updates a LinkedIn post draft.',
    inputSchema: {
      id: z.string().optional(),
      commentary: z.string(),
      visibility: z.enum(['PUBLIC', 'CONNECTIONS']).default('PUBLIC'),
      disableReshare: z.boolean().optional(),
      articleUrl: z.string().optional(),
      articleTitle: z.string().optional(),
      articleDescription: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const draft = store.saveDraft(args);
    return {
      content: [{ type: 'text', text: `Saved draft ${draft.id}` }],
      structuredContent: {
        draft,
        state: store.getPublicState(),
      },
    };
  },
);

server.registerTool(
  'app_delete_draft',
  {
    title: 'Delete Post Draft',
    description: 'Deletes a saved LinkedIn post draft.',
    inputSchema: {
      id: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    store.deleteDraft(args.id);
    return {
      content: [{ type: 'text', text: 'Deleted draft.' }],
      structuredContent: {
        state: store.getPublicState(),
      },
    };
  },
);

server.registerTool(
  'app_publish_post',
  {
    title: 'Publish Post from Composer UI',
    description: 'Publishes a LinkedIn post (with optional image or article link) directly from the UI.',
    inputSchema: {
      commentary: z.string().min(1).max(3000),
      visibility: z.enum(['PUBLIC', 'CONNECTIONS']).default('PUBLIC'),
      disableReshare: z.boolean().optional(),
      articleUrl: z.string().optional(),
      articleTitle: z.string().optional(),
      articleDescription: z.string().optional(),
      imageBase64: z.string().optional(),
      imageMimeType: z.string().optional(),
      imageAltText: z.string().optional(),
      draftId: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const published = await executePublish(args);
      return {
        content: [{ type: 'text', text: `Published ${published.postUrn}` }],
        structuredContent: {
          published,
          state: store.getPublicState(),
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [{ type: 'text', text: message }],
        structuredContent: {
          error: message,
          state: store.getPublicState(),
        },
      };
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('LinkedIn MCP server fatal error:', err);
  process.exit(1);
});
