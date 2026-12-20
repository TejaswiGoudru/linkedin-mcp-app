# LinkedIn Publisher MCP App

An MCP App and Antigravity plugin for drafting, previewing, and publishing posts directly to LinkedIn via the LinkedIn Posts API (`/rest/posts`).

## Features

- **Interactive Post Composer UI** (`ui://linkedin/composer.html`) available inline in chat, in the side pane (`+` menu), and full-page in the sidebar.
- **Live LinkedIn Feed Preview** with character count (3,000 limit), audience visibility (`PUBLIC` / `CONNECTIONS`), and reshare toggle.
- **Attachments**: Upload images (via LinkedIn `/rest/images?action=initializeUpload`) or attach article/link cards.
- **Drafts & Publish History**: Persisted locally in `${PLUGIN_DATA}/state.json` (mode `0600`).
- **Flexible Auth**:
  - **Quick Connect**: Paste a LinkedIn OAuth Access Token (`openid`, `profile`, `w_member_social`) in the **Settings** tab (or set `LINKEDIN_ACCESS_TOKEN`).
  - **OAuth 2.0 Sign-In**: Enter your LinkedIn App Client ID & Client Secret and click **Connect with LinkedIn OAuth** (uses `http://localhost:3847/callback`).

## LinkedIn Developer Portal Setup

1. Create an app at [LinkedIn Developers](https://www.linkedin.com/developers/apps).
2. Under **Products**, request/add:
   - **Share on LinkedIn** (grants `w_member_social`)
   - **Sign In with LinkedIn using OpenID Connect** (grants `openid`, `profile`, `email`)
3. Either:
   - Use LinkedIn's **OAuth 2.0 Token Generator** to generate a token with `openid`, `profile`, `w_member_social` and paste it in the app's **Settings** tab, **OR**
   - Add `http://localhost:3847/callback` to **Authorized redirect URLs** and use the **OAuth 2.0 Sign-In** section in the **Settings** tab.

## Development

```bash
npm install
npm run typecheck
npm run build
```

To copy the built artifacts into the installed Antigravity plugin:

```bash
mkdir -p ~/.gemini/config/plugins/linkedin-publisher/dist/ui
cp dist/server.mjs ~/.gemini/config/plugins/linkedin-publisher/dist/server.mjs
cp dist/ui/index.html ~/.gemini/config/plugins/linkedin-publisher/dist/ui/index.html
```
