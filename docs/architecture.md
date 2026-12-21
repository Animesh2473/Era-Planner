# Architecture guide

![Era Planner architecture](architecture.svg)

## Overview

Era Planner is a local-first web application. A browser renders the interface, a Node.js process serves the interface and its HTTP API, and optional Python processes handle camera-based focus tracking. The website source can also be loaded by the separate desktop wrapper in the full project.

The default server listens on loopback at `127.0.0.1:8766`. It is designed for a trusted local computer. It has no user-account or public hosting layer.

## Components

| Layer | Main files | Responsibility |
| --- | --- | --- |
| Page shell | `index.html`, `styles.css`, `simple-view.css` | Page structure, theme surfaces and responsive presentation |
| Navigation | `sidebar.js`, `sidebar.css`, `simple-view.js` | Collapsible rail, mobile drawer, section grouping and profile access |
| Planner | `app.js`, `features.js`, `recurrence.js` | Tasks, goals, habits, recurring occurrences, board and planning views |
| Customization | `customize.js`, `settings.js` | Per-page block layouts, themes, fonts and camera preferences |
| Browser persistence | `planner-persistence.js`, `planner-bootstrap.js` | Initial state, local drafts and save coordination |
| HTTP service | `serve.js` | Static file allowlist, JSON endpoints and integration with other modules |
| Durable storage | `planner-storage.js` | Versioned planner state, previous copy and conflict detection |
| Focus session | `focus.js`, `focus-server.js` | Session UI, timers, camera previews, worker lifecycle and commands |
| Insights | `focus-insights.js`, `insights-view.js`, `calendar-view.js` | Local observation history, aggregates, charts, heatmaps and streaks |
| Adaptive coaching | `focus-coach.js`, `focus_policy.py` | Contextual suggestion ranking and the Python focus policy |
| Camera worker | `focus_bridge.py`, `camera_devices.py`, `mood_model.py`, `Emotion detecter/` | Camera capture, face and object processing, expression estimates and learning state |
| AI integration | `ai-providers.js`, `ai-settings-view.js`, `ollama-coach.js` | Provider settings, model discovery, optional generation and local fallback |
| Support | `support.js`, `assets/support-qr.png` | Voluntary UPI support dialog and copy action |

## Planner save flow

1. The browser loads the planner bootstrap from the local server.
2. A user edits a task, goal, habit or preference. The browser updates its in-memory state and retains a local draft while saving.
3. The browser posts the state and its current revision to `/api/planner/state`.
4. The server checks the revision, writes a temporary file, keeps the previous state as a backup and replaces the saved file.
5. If another window has already saved a newer revision, the server returns a conflict. The user can review drafts in Settings.

Directly opening the HTML file uses browser storage. Server-dependent features require the local HTTP service.

## Focus session flow

1. A task starts a timer-only or camera-assisted session through the focus API.
2. For camera mode, the server launches `focus_bridge.py` using the configured Python executable. The worker receives session configuration and emits newline-delimited JSON messages.
3. The worker reads the face camera and optionally the desk camera. MediaPipe, OpenCV and the included detector support visual processing. Expression estimates may use DeepFace weights when available.
4. Optional Windows activity tracking reads foreground window titles and input timing. This integration uses `focus_windows.ps1` and is specific to Windows.
5. The server exposes session status and recent camera previews to the browser. Measured focus observations are aggregated for charts. Timer-only sessions have no measured focus score.
6. Pause, resume, break and stop commands control the session. The server stops the worker and releases camera resources when the session ends.

Camera estimates depend on lighting, positioning and model quality. Expression estimates can be corrected with a user check-in. They do not establish a person's actual emotion or health.

## Suggestions and learning

Two related mechanisms support suggestions.

- The Python focus policy maintains a Q-learning policy and context values. It considers focus state, task context, time and signals such as phone use. Feedback, observed changes and completion can update its values.
- The Node adaptive coach ranks suggestions using recorded outcomes and context, including goal, task, time, mood and recent focus. It applies weighted historical rewards, an exploration term and user feedback. Skipped options can be excluded for the current context.

After a suggestion is tried, focus insights can compare the next measured interval with the preceding estimate. Manual before/after ratings are also supported in the improvement plan. These observations show associations and may be influenced by task difficulty or other changes.

## AI provider flow

The browser requests a plan or coaching response from the local server. The server reads the configured provider and calls its API. Ollama and compatible local services can run on the same machine. Hosted providers require credentials and consent and may charge for requests.

Provider requests can contain task text, mood reports and aggregate focus context. Camera frames remain local. The app stores provider credentials in the local settings file as plain text, so restrict access to the data directory.

## API overview

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/planner/state` | GET, POST | Read or save planner state with revision checks |
| `/api/focus/status` | GET | Read current session status |
| `/api/focus/devices` | GET | Discover named webcams where supported |
| `/api/focus/frames` | GET | Read recent local camera previews |
| `/api/focus/start`, `/api/focus/command` | POST | Start or control a focus session |
| `/api/focus/insights` | GET | Query focus aggregates by range and reference date |
| `/api/focus/coach-plan`, `/api/focus/coach-feedback` | POST | Request an adaptive plan or record a response |
| `/api/ai/settings`, `/api/ai/models` | GET/POST as supported | Read or save provider settings and list models |
| `/api/ai/ollama-model` | POST | Pull or delete a model on a local Ollama server |
| `/api/coach`, `/api/plan` | POST | Generate coaching text or a proposed plan |

See `serve.js` and `focus-server.js` for request validation and the full route list.

## Local files

The default data directory is `planner-data/`. Override it with `PLANNER_DATA_DIR` when starting the server.

| File | Contents |
| --- | --- |
| `planner-state.json` | Planner state and revision |
| `planner-state.json.bak` | Previous saved planner state |
| `focus-insights.jsonl` | Append-only focus observations, sessions and suggestion outcomes |
| `planner_monitor_state.json` | Python monitor learning state and related preferences |
| `ai-settings.json` | Provider configuration and any saved API keys |

The GitHub copy ignores local data and credentials. Keep backups outside the repository. Browser drafts are stored in browser storage and can be reviewed through Settings.

## Platform boundaries

- The browser UI and Node service share the same source across supported desktop browsers.
- Camera availability depends on drivers and installed Python wheels. Windows named camera discovery uses FFmpeg and DirectShow.
- Window title and input timing tracking is Windows-only and optional.
- The separate Windows desktop build embeds the website in WebView2 and bundles a Python worker and Node runtime. The full project also contains a Linux portable launcher that opens the local website in a browser. Desktop build files and installers are outside this website repository.
- Static hosting can display static files but cannot provide the local Node and Python services.

## Verification

Run the Node and Python tests described in the README. The Chromium browser check exercises sidebar navigation, saved collapse state and the mobile drawer. The screenshot tool launches a temporary server and browser profile using synthetic data.
