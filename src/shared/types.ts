export type PostVisibility = 'PUBLIC' | 'CONNECTIONS';

export interface LinkedInProfile {
  personUrn: string;
  name: string;
  email?: string;
  picture?: string;
}

export interface LinkedInCredentials {
  accessToken?: string;
  tokenExpiresAt?: string;
  clientId?: string;
  clientSecret?: string;
  redirectPort?: number;
  apiVersion?: string;
  manualPersonUrn?: string;
}

export interface PostDraft {
  id: string;
  commentary: string;
  visibility: PostVisibility;
  disableReshare: boolean;
  articleUrl?: string;
  articleTitle?: string;
  articleDescription?: string;
  updatedAt: string;
}

export interface PublishedPost {
  id: string;
  postUrn: string;
  postUrl: string;
  commentary: string;
  visibility: PostVisibility;
  hasImage: boolean;
  articleUrl?: string;
  publishedAt: string;
}

export interface PublicAppState {
  connected: boolean;
  tokenSource: 'saved' | 'env' | 'none';
  maskedToken?: string;
  tokenExpiresAt?: string;
  hasOAuthApp: boolean;
  clientId?: string;
  redirectUri: string;
  apiVersion: string;
  profile?: LinkedInProfile;
  drafts: PostDraft[];
  history: PublishedPost[];
}

export interface ComposerInitialData {
  mode: 'compose' | 'published';
  state: PublicAppState;
  prefill?: {
    draftId?: string;
    commentary?: string;
    visibility?: PostVisibility;
    disableReshare?: boolean;
    articleUrl?: string;
    articleTitle?: string;
    articleDescription?: string;
  };
  justPublished?: PublishedPost;
  error?: string;
}
