import http from 'node:http';
import crypto from 'node:crypto';
import type { LinkedInProfile, PostVisibility } from '../shared/types.js';
import { DEFAULT_API_VERSION, DEFAULT_REDIRECT_PORT } from './storage.js';

export class LinkedInApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details?: string,
  ) {
    super(message);
    this.name = 'LinkedInApiError';
  }
}

function buildHeaders(accessToken: string, apiVersion = DEFAULT_API_VERSION): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'X-Restli-Protocol-Version': '2.0.0',
    'Linkedin-Version': apiVersion,
  };
}

export async function fetchUserProfile(accessToken: string): Promise<LinkedInProfile> {
  const res = await fetch('https://api.linkedin.com/v2/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LinkedInApiError(
      `Failed to fetch LinkedIn profile (HTTP ${res.status}). Ensure your token has the "openid" and "profile" scopes, or provide a manual Person URN.`,
      res.status,
      text,
    );
  }

  const data = (await res.json()) as {
    sub?: string;
    name?: string;
    given_name?: string;
    family_name?: string;
    email?: string;
    picture?: string;
  };

  if (!data.sub) {
    throw new LinkedInApiError('LinkedIn /v2/userinfo did not return a member ID (sub).', 500);
  }

  const fullName =
    data.name || [data.given_name, data.family_name].filter(Boolean).join(' ') || 'LinkedIn Member';

  return {
    personUrn: `urn:li:person:${data.sub}`,
    name: fullName,
    email: data.email,
    picture: data.picture,
  };
}

export async function uploadImageToLinkedIn(params: {
  accessToken: string;
  ownerUrn: string;
  imageBase64: string;
  mimeType: string;
  apiVersion?: string;
}): Promise<string> {
  const apiVersion = params.apiVersion || DEFAULT_API_VERSION;

  // Step 1: Initialize upload
  const initRes = await fetch('https://api.linkedin.com/rest/images?action=initializeUpload', {
    method: 'POST',
    headers: {
      ...buildHeaders(params.accessToken, apiVersion),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      initializeUploadRequest: {
        owner: params.ownerUrn,
      },
    }),
  });

  if (!initRes.ok) {
    const text = await initRes.text().catch(() => '');
    throw new LinkedInApiError(
      `Failed to initialize image upload (HTTP ${initRes.status}): ${text || initRes.statusText}`,
      initRes.status,
      text,
    );
  }

  const initJson = (await initRes.json()) as {
    value?: {
      uploadUrl?: string;
      image?: string;
    };
  };

  const uploadUrl = initJson.value?.uploadUrl;
  const imageUrn = initJson.value?.image;
  if (!uploadUrl || !imageUrn) {
    throw new LinkedInApiError(
      'LinkedIn initializeUpload response missing uploadUrl or image URN.',
      500,
    );
  }

  // Step 2: Upload binary bytes
  const rawBase64 = params.imageBase64.includes(',')
    ? params.imageBase64.split(',')[1]
    : params.imageBase64;
  const buffer = Buffer.from(rawBase64, 'base64');

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': params.mimeType || 'image/png',
    },
    body: buffer,
  });

  if (!putRes.ok) {
    const text = await putRes.text().catch(() => '');
    throw new LinkedInApiError(
      `Failed to upload image bytes to LinkedIn (HTTP ${putRes.status}): ${text || putRes.statusText}`,
      putRes.status,
      text,
    );
  }

  return imageUrn;
}

export interface PublishPostParams {
  accessToken: string;
  authorUrn: string;
  commentary: string;
  visibility?: PostVisibility;
  disableReshare?: boolean;
  articleUrl?: string;
  articleTitle?: string;
  articleDescription?: string;
  imageBase64?: string;
  imageMimeType?: string;
  imageAltText?: string;
  apiVersion?: string;
}

export interface PublishPostResult {
  postUrn: string;
  postUrl: string;
  hasImage: boolean;
}

export async function publishPostToLinkedIn(
  params: PublishPostParams,
): Promise<PublishPostResult> {
  const apiVersion = params.apiVersion || DEFAULT_API_VERSION;
  const commentary = params.commentary.trim();
  if (!commentary) {
    throw new LinkedInApiError('Post commentary cannot be empty.', 400);
  }
  if (commentary.length > 3000) {
    throw new LinkedInApiError(
      `Post commentary exceeds LinkedIn's 3,000 character limit (${commentary.length} characters).`,
      400,
    );
  }

  let imageUrn: string | undefined;
  if (params.imageBase64) {
    imageUrn = await uploadImageToLinkedIn({
      accessToken: params.accessToken,
      ownerUrn: params.authorUrn,
      imageBase64: params.imageBase64,
      mimeType: params.imageMimeType || 'image/png',
      apiVersion,
    });
  }

  const payload: Record<string, unknown> = {
    author: params.authorUrn,
    commentary,
    visibility: params.visibility || 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByCreator: Boolean(params.disableReshare),
  };

  if (imageUrn) {
    payload.content = {
      media: {
        id: imageUrn,
        ...(params.imageAltText?.trim() ? { altText: params.imageAltText.trim() } : {}),
      },
    };
  } else if (params.articleUrl?.trim()) {
    payload.content = {
      article: {
        source: params.articleUrl.trim(),
        title: params.articleTitle?.trim() || params.articleUrl.trim(),
        ...(params.articleDescription?.trim()
          ? { description: params.articleDescription.trim() }
          : {}),
      },
    };
  }

  const res = await fetch('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: {
      ...buildHeaders(params.accessToken, apiVersion),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = `LinkedIn rejected the post (HTTP ${res.status})`;
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed.message) msg = `${msg}: ${parsed.message}`;
    } catch {
      if (text) msg = `${msg}: ${text}`;
    }
    throw new LinkedInApiError(msg, res.status, text);
  }

  let postUrn = res.headers.get('x-restli-id') || '';
  if (!postUrn) {
    try {
      const body = (await res.json()) as { id?: string };
      postUrn = body.id || '';
    } catch {
      // 201 Created from /rest/posts typically has empty body + x-restli-id header
    }
  }

  const postUrl = postUrn
    ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postUrn)}`
    : 'https://www.linkedin.com/feed/';

  return {
    postUrn: postUrn || `urn:li:share:${Date.now()}`,
    postUrl,
    hasImage: Boolean(imageUrn),
  };
}

let activeOAuthServer: http.Server | null = null;
let activeOAuthTimeout: NodeJS.Timeout | null = null;

export function closeActiveOAuthServer(): void {
  if (activeOAuthTimeout) {
    clearTimeout(activeOAuthTimeout);
    activeOAuthTimeout = null;
  }
  if (activeOAuthServer) {
    try {
      activeOAuthServer.close();
    } catch {
      // ignore
    }
    activeOAuthServer = null;
  }
}

export async function startLinkedInOAuth(params: {
  clientId: string;
  clientSecret: string;
  redirectPort?: number;
  onSuccess: (token: { accessToken: string; expiresIn?: number; profile?: LinkedInProfile }) => void;
}): Promise<{ authUrl: string; redirectUri: string }> {
  closeActiveOAuthServer();

  const port = params.redirectPort || DEFAULT_REDIRECT_PORT;
  const redirectUri = `http://localhost:${port}/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const scopes = ['openid', 'profile', 'email', 'w_member_social'].join(' ');

  const authUrl =
    'https://www.linkedin.com/oauth/v2/authorization?' +
    new URLSearchParams({
      response_type: 'code',
      client_id: params.clientId,
      redirect_uri: redirectUri,
      state,
      scope: scopes,
    }).toString();

  await new Promise<void>((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || '/', `http://localhost:${port}`);
        if (url.pathname !== '/callback') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const error = url.searchParams.get('error');
        const errorDesc = url.searchParams.get('error_description');
        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml('Authorization failed', `${error}: ${errorDesc || ''}`, false));
          closeActiveOAuthServer();
          return;
        }

        const returnedState = url.searchParams.get('state');
        const code = url.searchParams.get('code');
        if (!code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml('Invalid OAuth callback', 'Missing code or state mismatch.', false));
          closeActiveOAuthServer();
          return;
        }

        // Exchange code for access token
        const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            client_id: params.clientId,
            client_secret: params.clientSecret,
          }),
        });

        if (!tokenRes.ok) {
          const text = await tokenRes.text().catch(() => '');
          res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml('Token exchange failed', text || tokenRes.statusText, false));
          closeActiveOAuthServer();
          return;
        }

        const tokenData = (await tokenRes.json()) as {
          access_token?: string;
          expires_in?: number;
        };
        if (!tokenData.access_token) {
          res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml('Token missing', 'LinkedIn did not return an access_token.', false));
          closeActiveOAuthServer();
          return;
        }

        let profile: LinkedInProfile | undefined;
        try {
          profile = await fetchUserProfile(tokenData.access_token);
        } catch {
          // Profile fetch is optional if user only granted w_member_social
        }

        params.onSuccess({
          accessToken: tokenData.access_token,
          expiresIn: tokenData.expires_in,
          profile,
        });

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderCallbackHtml(
            'LinkedIn Connected!',
            `Signed in${profile ? ` as ${profile.name}` : ''}. You can close this tab and return to Antigravity.`,
            true,
          ),
        );
        closeActiveOAuthServer();
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderCallbackHtml(
            'Unexpected Error',
            err instanceof Error ? err.message : String(err),
            false,
          ),
        );
        closeActiveOAuthServer();
      }
    });

    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      activeOAuthServer = server;
      activeOAuthTimeout = setTimeout(() => closeActiveOAuthServer(), 5 * 60 * 1000);
      resolve();
    });
  });

  return { authUrl, redirectUri };
}

function renderCallbackHtml(title: string, message: string, ok: boolean): string {
  const accent = ok ? '#0a66c2' : '#c62828';
  const safeTitle = title.replace(/</g, '&lt;');
  const safeMsg = message.replace(/</g, '&lt;');
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f3f2ef; color: #191919; }
    .card { background: #fff; padding: 32px 36px; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); max-width: 440px; text-align: center; }
    h1 { margin: 0 0 12px; font-size: 20px; color: ${accent}; }
    p { margin: 0; font-size: 14px; line-height: 1.5; color: #555; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeMsg}</p>
  </div>
</body>
</html>`;
}
