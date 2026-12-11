# Live check: Windows desktop app

Needs `commands.build` and `live.exe` (path of the built app); find the exe after the build and save it to the config if missing. Evidence goes to `.valsym/evidence/app/`.

1. Release build. Failure: BLOCKER. New compiler warnings in changed files: MINOR each, MAJOR for nullable or async warnings.
2. Launch the exe with a 30 s timeout for the main window. Crash, error dialog or no window: BLOCKER.
3. Screenshot the main window (computer-use or screenshot tool). Read the app's log file if it has one: new errors are MAJOR.
4. Use the changed feature once (computer use or UI Automation). Fails: BLOCKER.
5. Close the app normally. The process must exit within 10 s and leave no tray icon: MAJOR if not.
6. When the change touches layout, window position or overlays: check 100% and 150% display scaling, and a second monitor when one is connected. Broken: MAJOR.
7. Record startup time and idle memory after 10 s in `.valsym/evidence/app/perf.json`; compare with the previous run. More than 30% worse: MAJOR.
8. Ship mode: the installer or zip builds, the version number is higher than the last GitHub release, and release notes are drafted from the commits since that release (shown to the user, never published).
