# Project Instructions

## Git & repository workflow
- Push changes directly to `main`; do not open pull requests.
- Publish every completed change set as exactly one commit.
- After pushing a code change, verify that the release pipeline succeeds before reporting the work complete: on Android, the GitHub Actions Release workflow (lint, unit tests, accessibility tests, Baseline Profile, release APK and tag sync); on the web, the Cloudflare build and deployment.
- This file is shared by VasilisPngs/AppUpdater, VasilisPngs/Adblock, VasilisPngs/Video-Player, VasilisPngs/AdblockDNS, VasilisPngs/GymTracker and VasilisPngs/News: every change to it is made identically in all six repositories at the same time.

## General rules
- Follow only Google's official guidance and rules: Material Design, the Android developer documentation and Google's own libraries and samples. When the user asks for something beyond them, first say plainly that it departs from Google and which guideline it breaks, and go ahead only once they confirm. A confirmed departure changes the code only, never this file, which stays on Google's guidance by default; a departure already in the code is the user's settled decision, so ask before reverting it.
- Use what Google and the platform already provide before writing anything: Google's components with their defaults, libraries and samples, and on the web the browser's built-in elements and APIs. Write custom code only where nothing official exists or the official one does not behave as Google's guidance requires.
- Keep each app focused on its core purpose; never add unrequested features, settings or speculative workarounds, and do not undo settled decisions or weaken requirements without a real technical reason.
- Prefer root-cause fixes and the simplest architecture that fully satisfies the requirements.
- Remove dead code, obsolete compatibility layers and workarounds, unused dependencies, resources, permissions and configuration.
- Accessibility, reduced motion included, follows Google's guidance on every platform, using the platform's built-in semantics before anything custom.
- Never commit secrets or tokens, and never include private URLs or tokens in cloud backups.
- All code, UI strings and commit messages are written in English.
- Source contains no comments of any kind: no inline, header, licence, KDoc or TODO comments and no commented-out code.
- Use the latest appropriate official technologies, APIs, libraries and tools, tracking the newest published build in any release channel, including preview, alpha, beta, release candidate and canary.
- Latest applies to APIs, not only to version numbers: check every API, library, pattern and tool against what Google's official documentation recommends today and migrate whatever is deprecated, superseded or advised against, such as SharedPreferences to DataStore or AndroidViewModel to ViewModel. Do this for all code a change touches, and across the whole codebase whenever dependencies are updated, reading their release notes for deprecations and replacements.
- A newer toolchain is only acceptable while the signed release APK still installs on a release device; never compile against a preview Android platform, which stamps the package as preview-built and makes it unparseable on release builds.
- Do not add a numeric product version to the visible product identity, release name, APK filename, release tag, or API User-Agent unless explicitly requested.

## Design
- The product design is strictly Google's latest Material 3 Expressive, never Material 2 or earlier Material 3.
- Frontend, UI and UX are uniform, symmetrical and consistent across screens and apps, with correct alignment and geometry by Google's measurements; this file never fixes spacings, dimensions, corners, breakpoints or thresholds, which always come from Google's current tokens, guidelines and sources so the apps follow Google when its values change.
- Colors are the Material 3 color roles that Material Color Utilities generates with `SchemeNeutral` at the newest spec version it defines, from the seed `#4285F4`, without dynamic color; move to `SchemeMonochrome` once a published Material Color Utilities release gives it a spec version newer than 2021. No color is hand-picked; every value comes from Material Color Utilities.
- Settings has Theme, a dialog with the radio buttons System default, Light and Dark, set to System default.
- Selection dialogs render their radio options directly on the dialog surface (never nested inside surface-container cards) and follow Material 3 dialog actions: an acknowledgement action such as OK when tapping applies immediately, or a confirming and dismissing pair — never a lone Cancel button.
- Text uses Google Sans from Google Fonts with the Material 3 type scale.
- Icons come from Material Symbols Rounded (never Outlined or Sharp), except a third party's own logo where the interface names that third party: default action icon buttons use filled icons (FILL 1) as Material 3 recommends; selectable and toggle items use unfilled (FILL 0) when not selected and filled (FILL 1) when selected, as Google's navigation bar and toggle button samples do; an icon whose unfilled and filled versions are identical is not used for a selectable item.
- Switches display Material Symbols Rounded check and close thumb icons for on and off, and primary page actions use the filled button style ahead of tonal secondary actions, following Material 3 Expressive.
- Every screen has a single-row top app bar whose title is the app name on the first top-level tab (as Google's Now in Android sample does) and the plain screen name on every other screen, and the entries of each list form a segmented group of surface-container items with Google's segmented gap, shapes and interaction shapes.

## Android
- Android always means the newest finished release in Google's documentation, named by its version number and API level: the apps compile against it and target it, and every statement about Android behavior refers to it, never to an older release.
- Use the official Compose Material 3 components inside `MaterialExpressiveTheme` with `MotionScheme.expressive()`, always the Expressive overload or variant where one exists, keeping the components' defaults, Google's rounded shapes included. The framework has no Material 3 Expressive window theme, so the platform theme is `Theme.DeviceDefault.DayNight`, never the Material Design 1 `Theme.Material`.
- On Android TV the design is Google's TV design instead, because Google's Android TV documentation asks TV apps for Compose for TV and calls the mobile Compose Material 3 not optimized for TV: Compose for TV's official components (`androidx.tv.material3`) inside its `MaterialTheme`, keeping their defaults, laid out, navigated and focused as Google's TV design guides and TV samples show, and never mixed with Compose Material 3 on one screen. An app that runs only on TV uses only this design; an app that also runs on phones shows its TV screens on devices with the leanback feature and its Material 3 Expressive screens everywhere else. The color roles, the Theme setting's three choices, the icons and the text of this file apply on TV too; what this file says about `TopAppBar`, `SegmentedListItem`, window margins and dialogs applies to the Material 3 Expressive screens.
- Write every generated color role for light and dark across default, medium and high contrast into `lightColorScheme()` and `darkColorScheme()`, switching contrast with `UiModeManager.contrast`.
- Use Material 3 Expressive `SegmentedListItem`s joined into a segmented group with Google's `segmentedShapes` and `SegmentedGap` in the surface container color of Google's samples, and keep Material 3's layout alignment: each breakpoint's window margins, the `TopAppBar`'s title and actions on the same edges as the content, and one alignment line for text and controls.
- Load Google Sans through Compose downloadable fonts.
- Dark-theme vector drawables in `drawable-night` use Material Symbols' negative grade for dark surfaces.
- Use Google's blur and transparency effects wherever Google's guidance uses them, such as the window blur behind dialogs.
- Guard every `DataStore` with a `ReplaceFileCorruptionHandler` so a corrupted preferences file cannot trap the app on startup.
- Add an R8 keep rule only for code that a missing rule demonstrably breaks.

## Web
- Google ships no Material 3 Expressive library for the web and Material Web is in maintenance mode, so components are written in plain HTML, CSS and JavaScript from the official Compose Material 3 tokens, never from third-party ports.
- The web apps run as home-screen apps on the newest iOS and in the newest Chrome on Windows: a web feature is used once both support it, a feature that only one of them supports is used only on that one and only where it is needed, and a prefix or fallback that either still needs stays.
- Write the generated color roles as CSS custom properties with `light-dark()`.
- Serve Google Sans woff2 files from Google Fonts in the latin, latin-ext and greek subsets from the app itself; every form control, text areas included, inherits the type scale so typed text uses the body large style.
- Icons are Material Symbols Rounded inline SVG paths; the app icon is an unfilled Material Symbols Rounded symbol sized by Google's adaptive icon guidance.
- Motion uses the Expressive spring tokens converted to CSS `linear()` easings with their settle durations, and a component's own durations and easings where its Compose or Android source defines them.
- Use the navigation bar at compact widths and the navigation rail from medium widths up, as Google's window size classes define.
- Input, confirmations and choices use Material dialogs, messages use snackbars, and loading uses the LoadingIndicator, contained for pull to refresh.
- Overflow actions open the Material 3 Expressive menu: groups of items in surface container low with the menu's gaps and outer corners; long lists to pick from open a modal bottom sheet in surface container low with its top corners, drag handle and maximum width, all as Google's tokens define.
- Choices such as theme, language or a category open a dialog with radio buttons, never the platform's native select.
- A setting that holds a value is a list row showing that value and opens a dialog to change it, as Android Settings' Private DNS does; a list the user adds to ends with an add row that opens a dialog, never an inline form; an empty section shows only its add row, and a full empty state is kept for a screen whose main content is empty.
- Lists are edited in place, never through an edit mode: a leading drag handle reorders, a trailing icon button removes, and a destructive removal asks first in a dialog.
- Layout uses Google's measurements, read from the current Compose Material 3 tokens and sources: list item heights by line count, side padding and the spacing between leading, content and trailing; the top app bar title inset with and without the navigation icon, with its action icons side by side; text inside a container aligns with the section headings, and a trailing control's visible edge with the content edge; on wider windows the top app bar lines up with the content column.
- A swipe acts as Compose's `SwipeToDismissBox`, with its positional and velocity thresholds: one gesture, never a half swipe that reveals a button to tap; past a threshold the action completes, anything less springs back, and the row's background turns from surface container highest to error container with the action's icon once the threshold is passed.

## Cloudflare
- Every recurring D1 query reads through an index, a partial index when it only looks for rows waiting for work. D1 counts every row read, rows of temporary sort tables included, against the free daily limit of 5,000,000 that all databases of the account share.
- Cache values that change slowly, such as a percentile threshold, instead of recomputing them on every run.

## Sources
- Never take Google's guidance, APIs, versions, runtime behavior or values from memory, earlier notes or saved links: read the current official source at the time of the work, find moved or renamed pages again from these entry points (which this file names instead of individual pages), and verify subtle Android framework or library behavior directly in AOSP or AndroidX source before relying on it.
- Android, Firebase, Google Developers and Kotlin documentation, the Android design guides included: Google's Android Knowledge Base through Android CLI, `android docs search` and then `android docs fetch`, and Google's official Android skills through `android skills find`. Android CLI comes from developer.android.com/tools/agents; install it when it is missing, run `android update` before use, and pass `--no-metrics` to every command so it sends no usage data.
- Material Design, Material 3 Expressive included: m3.material.io, starting from its home page and blog page, which list the newest pages that its sitemap.xml and feed miss, and using the sitemap for the rest; the site renders with JavaScript, so read it with headless Chromium, never a plain fetch.
- Compose Material 3 measurements and behavior: the androidx-main branch of platform/frameworks/support on android.googlesource.com under compose/material3, with the component tokens in its tokens folder and Google's samples in its samples folder; list a folder with `?format=JSON` and read a file with `?format=TEXT`.
- Compose for TV measurements and behavior: the androidx-main branch of platform/frameworks/support on android.googlesource.com under tv/tv-material, and Google's TV samples at github.com/android/tv-samples.
- Android platform and HTTP stack behavior: android.googlesource.com (such as platform/frameworks/base and platform/external/cronet) and chromium.googlesource.com, listed with `?format=JSON` and read with `?format=TEXT`.
- Colors from Material Color Utilities, icons from Material Symbols, fonts from Google Fonts, versions from Google Maven and the AndroidX release notes, the web platform from web.dev and developer.chrome.com, and the research and stories behind Google's design from design.google.
- Libraries and services outside Google: their maintainers' current documentation and release notes.
