# Era Planner

A local-first planner for daily tasks, long-term goals, habits and focused work. The website runs in your browser with a local Node.js server. Optional Python camera tracking and AI providers extend the planning tools.

![Era Planner daily dashboard with example tasks and habits](docs/screenshots/today.png)

*Screenshots use synthetic demo data in an isolated browser profile. Dates and content may differ in your planner.*

## Quick start

1. Install Node.js 20 or newer.
2. Download or clone this repository and open its folder in VS Code.
3. Open the VS Code terminal in the project folder and run

   ```sh
   node serve.js
   ```

4. Open [http://127.0.0.1:8766](http://127.0.0.1:8766) in your browser.
5. Keep the terminal running while you use the planner. Press Ctrl+C in the terminal to stop the server.

On Windows you can also double-click `Start Planner.cmd` after installing Node.js. No npm install is needed for the website. If port 8766 is in use, stop the other planner instance or set the `PORT` environment variable before starting the server.

Opening `index.html` directly provides a limited browser-storage mode. Start the local server for camera tracking, saved server data and AI integration. A static GitHub Pages deployment alone cannot run the Node and Python services.

## Using the planner

### Today and week planning

- **Today** shows the selected day's tasks and daily rituals. Use **Add a task** to create a task, set its time and link it to a goal or intention.
- Check a task to mark it complete. Use its edit button to change details or delete it.
- Choose **View my week** or **Week plan** to move between weeks and plan another day.
- Use **Start focus** on a task to open a focus session. A timer-only session works without a camera.

### Goals, intentions and recurring tasks

![Goals and intentions with linked task actions](docs/screenshots/goals.png)

- Open **Goals** and create a goal or intention. Edit its title, area and progress as needed.
- Link tasks to a goal when creating or editing them. Linked work appears with the goal.
- Set a repeat frequency when creating a task for daily, weekly, monthly or yearly work. Set an interval and optional end date.
- Open **More sections → Recurring tasks** to manage a series. Editing an occurrence lets you change that occurrence or the series.
- Use **Month plan** for monthly steps and **To-do board** for work moving through To do, Doing and Done.

### Habits, reflection and daily tools

- Open **More sections → Habits** to add rituals and check them off by date.
- **Habits & vibes** includes weekly habit checks, mood logging and a year-in-pixels view.
- **Reflection** records a dated mood and notes. **Year recap** and **Month plan** let you review and plan across years.
- **Daily tools** collects optional tools such as water, movement, lists and a brain dump. Expand the sections you need.
- Use **Customize** to reorder, resize, rename or hide supported blocks. Add personal notes or checklists and restore hidden blocks from the customization controls.

### Focus sessions and insights

![Focus heatmap and streak flow](docs/screenshots/focus-insights.png)

1. Select a task and choose **Start focus**.
2. Choose timer-only or camera-assisted mode. Camera-assisted sessions use your selected camera settings.
3. Pause, resume or end the session from the focus dock. When a suggestion appears, report whether you tried it or skip it.
4. Open **Focus insights** to review hourly, daily, monthly or yearly views. Filter by date and inspect focus by linked goal, task, mood and suggestion outcomes.
5. Use the heatmap's selector to switch between measured focus, all habits and individual habits. Select a day for details. **Streak flow** shows consecutive active days and the best streak in the selected year.

Camera scores and facial-expression labels are estimates. They can be inaccurate and are not medical assessments. Timer-only sessions do not generate measured focus scores. The adaptive coach uses observed changes and feedback to rank suggestions; an increase after a suggestion does not establish that the suggestion caused it.

### Appearance and navigation

![Planner settings](docs/screenshots/settings.png)

- **Settings** changes your planner name, theme, font, camera selection and AI provider.
- Use the sidebar toggle to collapse the desktop navigation. Hover or focus an icon for its label. On smaller screens the sidebar becomes a drawer.
- Preferences and planner changes are saved locally. Use **Settings → Planner backup** to export or import your plan.

## Optional camera setup

The planner works without Python in timer-only mode. Camera-assisted tracking needs a compatible webcam, Python 3.11 and the Python dependencies. Close other apps using the camera if it cannot open.

### Windows PowerShell

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-mood.txt
$env:PLANNER_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
node serve.js
```

Install FFmpeg and ensure `ffmpeg` is on your PATH for named Windows camera discovery. Windows window-title and input-timing tracking is optional and must be enabled for the session.

### Linux or macOS terminal

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-mood.txt
export PLANNER_PYTHON="$PWD/.venv/bin/python"
node serve.js
```

Camera support depends on your platform, drivers and available Python wheels. Named DirectShow discovery and Windows activity tracking are Windows-specific. Linux and macOS may need numeric camera indices or additional platform setup. The default is one face camera. Select **Face and desk cameras** in Settings to use two different devices.

The included EfficientDet Lite0 model is in `Emotion detecter/models/`. DeepFace expression inference also needs its weights in `~/.deepface/weights/facial_expression_model_weights.h5`. The [DeepFace model distribution](https://github.com/serengil/deepface_models/releases/download/v1.0/facial_expression_model_weights.h5) provides this file. Create the weights directory if needed and save the file there. The app can still run without expression estimates when weights are unavailable.

## AI providers

Open **Settings → Configure AI provider**. Choose Ollama, an OpenAI-compatible local server, OpenAI, Anthropic, Google Gemini or Mistral. Enter the server address or API key as needed, load available models where supported, and save your selection.

- For Ollama, start Ollama first and use its local address, usually `http://127.0.0.1:11434`. The provider settings include model management for pulling and removing local models.
- Hosted providers require your own credentials and consent. Requests may incur charges and send selected text or aggregate context to that provider.
- Camera frames are processed locally. The website also requests its optional fonts from Google Fonts when online and falls back to system fonts when unavailable.

## Support the project

Use **Buy me a coffee** at the bottom of the sidebar to view the supplied UPI QR code or copy the UPI ID. Contributions are voluntary and handled by your UPI app. Verify the recipient before paying.

<details>
<summary>Preview the support dialog</summary>

![Buy me a coffee dialog](docs/screenshots/support.png)

</details>

## Your data and privacy

By default, server data is stored in `planner-data/`. Set `PLANNER_DATA_DIR` to use another directory. The folder can contain planner state, a previous backup, focus observations, learning state and AI provider settings. API keys are stored locally in plain text. Keep this folder private and out of Git.

The server binds to `127.0.0.1`. Do not expose it to the public internet. Camera previews are sent from the local worker through the local server to your browser. Optional Windows activity tracking reads window titles and input timing when enabled. The app does not record page contents.

Use **Settings → Saved data** to inspect pending drafts if a save conflict occurs. Back up your planner before moving or deleting local files. Planner backups do not include API keys.

## Troubleshooting

| Issue | What to check |
| --- | --- |
| Page does not open | Confirm Node is installed, the terminal is running, and the displayed port matches the browser URL. |
| Camera will not open | Check OS camera permissions, close other camera apps, verify the Python environment, and select the correct device in Settings. |
| Camera list is empty | On Windows, check that FFmpeg is on PATH. Numeric indices can be used when named discovery is unavailable. |
| No emotion estimate | Check the DeepFace dependencies and expression weights. Face tracking can operate without the expression model. |
| AI request fails | Verify the provider address, model, key and consent setting. A local provider must be running. |
| Focus chart is empty | Complete a camera-assisted session. Timer-only sessions have no measured focus score. |
| Save conflict | Open **Settings → Saved data** and review the available draft before resolving the conflict. |

## Project architecture

![Era Planner component architecture](docs/architecture.svg)

The browser renders the planner and calls the local Node server. The server manages persistence, focus sessions, insights and AI requests. Camera sessions launch a Python worker that returns structured messages. See [the architecture guide](docs/architecture.md) for component responsibilities, data flow, endpoints and platform boundaries.

## Repository layout

| Files | Purpose |
| --- | --- |
| `index.html`, `styles.css`, `sidebar.*`, `simple-view.*` | Page shell, visual themes, responsive navigation and presentation |
| `app.js`, `features.js`, `recurrence.js`, `customize.js` | Planner views, tasks, recurring schedules and block customization |
| `focus.js`, `insights-view.js`, `calendar-view.js` | Focus controls, charts, heatmaps and streaks |
| `serve.js`, `planner-storage.js`, `planner-persistence.js` | Local HTTP service, durable state and browser draft handling |
| `focus-server.js`, `focus-insights.js`, `focus-coach.js` | Session orchestration, observations and adaptive suggestions |
| `focus_bridge.py`, `focus_policy.py`, `mood_model.py`, `camera_devices.py` | Camera worker, scoring policy, expression estimates and device discovery |
| `Emotion detecter/` | StateMonitor implementations and detector model |
| `ai-providers.js`, `ai-settings-view.js` | Provider configuration and model requests |
| `assets/`, `docs/`, `tests/` | Branding, documentation, screenshots and automated checks |

## Development and tests

```sh
node --test tests/*.test.js
python -m unittest discover -s tests -p "test_*.py"
```

Python tests require the relevant Python dependencies. The optional browser check uses Chromium and a separate temporary profile.

```sh
node tests/sidebar-browser.cjs
node docs/capture-screenshots.cjs
```

Use Node.js 22 or newer for the browser automation scripts. Set `CHROME_BINARY` to your Chromium executable if the default Windows Chrome path is unavailable. The screenshot script creates synthetic data and writes PNGs to `docs/screenshots/`.

This repository contains the website and local backend. Desktop installers and build artifacts are distributed separately and are intentionally excluded from Git.

## Community and project direction

- [Roadmap](ROADMAP.md) — planned work and contribution opportunities.
- [GitHub Discussions](https://github.com/Animesh2473/Era-Planner/discussions) — questions and ideas.
- [Issue templates](.github/ISSUE_TEMPLATE) — report bugs, request features or improve documentation.
- [Contributing](CONTRIBUTING.md) — development guidance.

## License

The original Era Planner code is available under the [MIT License](LICENSE). Third-party libraries, models and bundled components remain subject to their respective licenses. Review their notices and redistribution terms when building installers.
