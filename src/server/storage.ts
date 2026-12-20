import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type {
  LinkedInCredentials,
  LinkedInProfile,
  PostDraft,
  PostVisibility,
  PublicAppState,
  PublishedPost,
} from '../shared/types.js';

export const DEFAULT_API_VERSION = '202601';
export const DEFAULT_REDIRECT_PORT = 3847;

interface PersistedState {
  credentials: LinkedInCredentials;
  profile?: LinkedInProfile;
  drafts: PostDraft[];
  history: PublishedPost[];
}

function defaultState(): PersistedState {
  return {
    credentials: {
      apiVersion: DEFAULT_API_VERSION,
      redirectPort: DEFAULT_REDIRECT_PORT,
    },
    drafts: [],
    history: [],
  };
}

export function maskToken(token?: string): string | undefined {
  if (!token) return undefined;
  if (token.length <= 10) return '••••••';
  return `${token.slice(0, 6)}••••${token.slice(-4)}`;
}

export class StateStore {
  private readonly filePath: string;
  private state: PersistedState;

  constructor(dataDir?: string) {
    const baseDir =
      dataDir ||
      process.env.LINKEDIN_MCP_DATA_DIR ||
      path.join(os.homedir(), '.gemini', 'data', 'linkedin-publisher');
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    this.filePath = path.join(baseDir, 'state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return defaultState();
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        credentials: {
          apiVersion: DEFAULT_API_VERSION,
          redirectPort: DEFAULT_REDIRECT_PORT,
          ...(parsed.credentials ?? {}),
        },
        profile: parsed.profile,
        drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    } catch {
      return defaultState();
    }
  }

  private persist(): void {
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  getActiveAccessToken(): { token?: string; source: 'saved' | 'env' | 'none' } {
    if (this.state.credentials.accessToken?.trim()) {
      return { token: this.state.credentials.accessToken.trim(), source: 'saved' };
    }
    if (process.env.LINKEDIN_ACCESS_TOKEN?.trim()) {
      return { token: process.env.LINKEDIN_ACCESS_TOKEN.trim(), source: 'env' };
    }
    return { source: 'none' };
  }

  getCredentials(): LinkedInCredentials {
    return {
      ...this.state.credentials,
      clientId: this.state.credentials.clientId || process.env.LINKEDIN_CLIENT_ID,
      clientSecret:
        this.state.credentials.clientSecret || process.env.LINKEDIN_CLIENT_SECRET,
      apiVersion:
        this.state.credentials.apiVersion ||
        process.env.LINKEDIN_API_VERSION ||
        DEFAULT_API_VERSION,
      redirectPort: this.state.credentials.redirectPort || DEFAULT_REDIRECT_PORT,
      manualPersonUrn:
        this.state.credentials.manualPersonUrn || process.env.LINKEDIN_PERSON_URN,
    };
  }

  updateCredentials(patch: Partial<LinkedInCredentials>): void {
    this.state.credentials = {
      ...this.state.credentials,
      ...patch,
    };
    this.persist();
  }

  clearAccessToken(): void {
    delete this.state.credentials.accessToken;
    delete this.state.credentials.tokenExpiresAt;
    delete this.state.profile;
    this.persist();
  }

  getProfile(): LinkedInProfile | undefined {
    if (this.state.profile) {
      return this.state.profile;
    }
    const manual = this.getCredentials().manualPersonUrn;
    if (manual) {
      return {
        personUrn: manual.startsWith('urn:li:') ? manual : `urn:li:person:${manual}`,
        name: 'LinkedIn Member',
      };
    }
    return undefined;
  }

  setProfile(profile: LinkedInProfile | undefined): void {
    this.state.profile = profile;
    this.persist();
  }

  saveDraft(input: {
    id?: string;
    commentary: string;
    visibility: PostVisibility;
    disableReshare?: boolean;
    articleUrl?: string;
    articleTitle?: string;
    articleDescription?: string;
  }): PostDraft {
    const now = new Date().toISOString();
    const existingIdx = input.id
      ? this.state.drafts.findIndex((d) => d.id === input.id)
      : -1;
    const draft: PostDraft = {
      id: input.id && existingIdx >= 0 ? input.id : crypto.randomUUID().slice(0, 8),
      commentary: input.commentary,
      visibility: input.visibility,
      disableReshare: Boolean(input.disableReshare),
      articleUrl: input.articleUrl?.trim() || undefined,
      articleTitle: input.articleTitle?.trim() || undefined,
      articleDescription: input.articleDescription?.trim() || undefined,
      updatedAt: now,
    };
    if (existingIdx >= 0) {
      this.state.drafts[existingIdx] = draft;
    } else {
      this.state.drafts.unshift(draft);
    }
    this.state.drafts = this.state.drafts.slice(0, 50);
    this.persist();
    return draft;
  }

  deleteDraft(id: string): boolean {
    const before = this.state.drafts.length;
    this.state.drafts = this.state.drafts.filter((d) => d.id !== id);
    if (this.state.drafts.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  addPublishedPost(post: Omit<PublishedPost, 'id'>): PublishedPost {
    const record: PublishedPost = {
      id: crypto.randomUUID().slice(0, 8),
      ...post,
    };
    this.state.history.unshift(record);
    this.state.history = this.state.history.slice(0, 100);
    this.persist();
    return record;
  }

  getPublicState(): PublicAppState {
    const { token, source } = this.getActiveAccessToken();
    const creds = this.getCredentials();
    const port = creds.redirectPort || DEFAULT_REDIRECT_PORT;
    return {
      connected: Boolean(token),
      tokenSource: source,
      maskedToken: maskToken(token),
      tokenExpiresAt: creds.tokenExpiresAt,
      hasOAuthApp: Boolean(creds.clientId && creds.clientSecret),
      clientId: creds.clientId,
      redirectUri: `http://localhost:${port}/callback`,
      apiVersion: creds.apiVersion || DEFAULT_API_VERSION,
      profile: this.getProfile(),
      drafts: this.state.drafts,
      history: this.state.history,
    };
  }
}
