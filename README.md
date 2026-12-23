# dsh-antigravity

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org/)
[![DeepSeek Harness Plugin](https://img.shields.io/badge/DeepSeek%20Harness-Web%20Plugin-6366f1.svg)](https://github.com/deepseek-ai/deepseek-harness)

**Google Antigravity & Cloud Code Assist model provider for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness).**

Use **Gemini**, **Claude**, and **GPT-OSS** models inside DeepSeek Harness Web through your Google Antigravity / Cloud Code Assist account — complete with one-click Google OAuth, an automatic `agy` CLI backend, live quota bars, and model management in DSH Settings.

<p align="center">
  <img src="./assets/images/chat-model-picker.png" alt="dsh-antigravity model picker in DeepSeek Harness" width="100%" />
</p>

English | [简体中文](./README.zh.md)

> [!NOTE]
> Unofficial community integration. This project is not affiliated with or endorsed by Google. Use it only with accounts and services you are authorized to access.

---

## Features

- **Dual Execution Backend** — Automatically uses the official Antigravity CLI (`agy` / `agy.exe`) when installed (`stream-json` execution, live model & usage discovery), and falls back seamlessly to direct Cloud Code Assist `v1internal` OAuth streaming.
- **Multi-Family Model Support** — Access Gemini (`gemini-3.7-flash`, `gemini-3.1-pro`, `gemini-2.5-pro`, etc.), Claude (`claude-opus-4-6`, `claude-sonnet-4-6`), and `gpt-oss-120b` from a single `antigravity` provider route.
- **Built-in Web Settings UI** — Sign in with Google OAuth, toggle individual models on/off, and monitor **5-hour** & **weekly** quota limits with live reset countdowns in **Settings > Antigravity**.
- **Dynamic Model & Reasoning Routing** — Resolves public model IDs via live `fetchAvailableModels` discovery with static routing fallbacks.
- **DSH 0.2.2+ / 0.3.0+ Compatible** — Updated for modern `@deepseek-ai/dsh-llm` (`ToolCallId`, `ToolResultMessage`, and `ReplayEnvelope`) while preserving legacy fallbacks.
- **Bilingual Settings UI** — Full English and Simplified Chinese (`i18n`) support.

---

## Quick Start

### Option 1: Install from GitHub (Recommended)

```sh
dsh plugin --profile web add github:sonhoang23/dsh-antigravity
```

### Option 2: Install from Local Tarball

```sh
git clone https://github.com/sonhoang23/dsh-antigravity.git
cd dsh-antigravity
npm run pack:dist
dsh plugin --profile web add ./dist/dsh-antigravity-0.0.4.tgz
```

The package declares a DSH bundle patch (`cordis.patch.yml`), so `dsh plugin add` automatically mounts both the host adapter and the Web settings page.

### Option 3: Manual Installation

If your DSH version does not support `dsh plugin add`:

```sh
cp -R dsh-antigravity "$DSH_HOME/profiles/web/node_modules/"
```

Add the plugin to `$DSH_HOME/profiles/web/cordis.patch.yml`:

```yaml
- insert:
    - id: dsh-antigravity
      name: dsh-antigravity
```

Then restart DSH Web:

```sh
dsh web
```

---

## Login & Quota Dashboard

1. Open **Settings > Antigravity** in DSH Web and click **Login**.
2. Complete the Google OAuth flow in your browser.

![Antigravity Settings - Not Signed In](./assets/images/settings-not-signed-in.png)

Once signed in, the settings page displays your account details, model toggles, and live quota grouped by pool:

- **Gemini Models** — Gemini Flash / Pro variants share one quota pool (green bars).
- **Claude and GPT models** — Claude Opus, Claude Sonnet, and GPT-OSS share a separate 3P quota pool (cyan bars).

Each pool displays both a **5-hour limit** (short-term burst smoothing) and a **weekly limit** (subscription tier cap) with a live countdown to reset.

![Antigravity Settings - Signed In with Quota](./assets/images/settings-signed-in.png)

### Headless / Remote OAuth Helper

The plugin starts a loopback OAuth callback server at `http://localhost:51121/oauth-callback`. If the Web service cannot open a browser directly, run the CLI helper on the same machine:

```sh
node "$DSH_HOME/profiles/web/node_modules/dsh-antigravity/bin/antigravity-login.mjs"
```

Credentials are saved to:

```text
$DSH_HOME/storages/antigravity-oauth.json
```

> [!CAUTION]
> Keep `antigravity-oauth.json` private — it contains your OAuth access and refresh tokens.

---

## Supported Models

After signing in, choose **Antigravity** in DSH's model picker. You can enable or disable individual models in **Settings > Antigravity** (enabled models appear first, with live remaining quota shown beside each).

| Model ID | Name | Quota Pool |
|---|---|---|
| `gemini-3.7-flash` | Gemini 3.7 Flash | Gemini |
| `gemini-3.6-flash` | Gemini 3.6 Flash | Gemini |
| `gemini-3.5-flash` | Gemini 3.5 Flash | Gemini |
| `gemini-3.1-pro` | Gemini 3.1 Pro | Gemini |
| `gemini-3.1-flash-image` | Gemini 3.1 Flash Image | Gemini |
| `gemini-3-flash` | Gemini 3 Flash | Gemini |
| `gemini-2.5-pro` | Gemini 2.5 Pro | Gemini |
| `gemini-2.5-flash` | Gemini 2.5 Flash | Gemini |
| `claude-opus-4-6` | Claude Opus 4.6 | Claude & GPT (3P) |
| `claude-sonnet-4-6` | Claude Sonnet 4.6 | Claude & GPT (3P) |
| `gpt-oss-120b` | GPT-OSS 120B | Claude & GPT (3P) |

Models in the same quota pool share weekly and 5-hour limits. Usage scales with token cost, so heavier models (such as Claude Opus) consume quota faster than lighter ones.

---

## Configuration (Optional)

| Environment Variable | Description |
|---|---|
| `ANTIGRAVITY_DISABLE_AGY` | Set to `1` to bypass the `agy` CLI backend and force direct OAuth `v1internal` API requests. |
| `ANTIGRAVITY_AGY_BIN` | Custom path to the `agy` / `agy.exe` binary. |
| `ANTIGRAVITY_AGY_APP_DATA_DIR` | Override the `agy` app data directory name (default: `dsh-antigravity`). |
| `ANTIGRAVITY_BASE_URL` | Custom `https://*.googleapis.com` API endpoint override. |
| `ANTIGRAVITY_CALLBACK_HOST` | Loopback host for the OAuth callback server (`127.0.0.1`, `::1`, or `localhost`). |
| `ANTIGRAVITY_CALLBACK_PORT` | Port for the local OAuth callback server (default: `51121`). |

---

## Fork Notes

- **Upstream**: [LiZhenNet/dsh-antigravity](https://github.com/LiZhenNet/dsh-antigravity)
- **Key improvements in this fork**:
  - Added official Antigravity CLI (`agy` / `agy.exe`) backend in [`lib/agy-cli.js`](./lib/agy-cli.js) for model discovery, usage reporting, and `stream-json` execution, with automatic OAuth `v1internal` fallback.
  - Updated `@deepseek-ai/dsh-llm` integration for DSH `0.2.2-rc.5` / `0.3.0-rc.4` (`ToolCallId` with `CallId` fallback, `ToolResultMessage` handling for `role === "tool"`, and `ReplayEnvelope` `{ response, blocks }` support).

---

## License

[MIT](./LICENSE)
