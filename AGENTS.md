# Project Instructions

## Git & repository workflow
- Push changes directly to `main`; do not open pull requests.
- Publish every completed change set as exactly one commit: pushing for release is always the final step, only after all planned edits, checks, audits and reviews are complete, never followed by post-push work that would require another push and release.
- After pushing a code change, verify that the release pipeline succeeds before reporting the work complete: on Android, the GitHub Actions Release workflow; on the web, the Cloudflare build and deployment.
- This file is shared by VasilisPngs/AppUpdater, VasilisPngs/Adblock, VasilisPngs/VideoPlayer, VasilisPngs/AdblockDNS, VasilisPngs/GymTracker and VasilisPngs/News: every change to it is made identically in all six repositories at the same time.

## General rules
- Follow only Google's official guidance and rules: Material Design, the Android developer documentation and Google's own libraries and samples. When the user asks for something beyond them, first say plainly that it departs from Google and which guideline it breaks, and go ahead only once they confirm. A confirmed departure changes the code only, never this file, which stays on Google's guidance by default. Ask before reverting an explicitly confirmed user departure, while proactively migrating code that merely reflects older Google guidance.
- Use what Google and the platform already provide before writing anything: always choose Google's official components with their defaults, libraries and samples, and on the web the browser's built-in elements and APIs whenever they exist. Write custom code only where nothing official exists or the official one does not behave as Google's guidance requires — and craft every custom component so its visual design, tokens, typography, color roles, surfaces, motion, interaction and accessibility feel indistinguishable from an official first-party Google component.
- Keep each app focused on its core purpose; never add unrequested features, settings or speculative workarounds, and do not undo settled decisions or weaken requirements without a real technical reason.
- Prefer root-cause fixes and the simplest architecture that fully satisfies the requirements.
- Follow Google's current official guidance for architecture, lifecycle-aware state, structured concurrency, cancellation and error handling, resource cleanup and focused high-value testing, avoiding brittle or redundant tests.
- Optimize performance and resource efficiency across both backend and frontend according to Google's latest official guidance: keep startup fast, UI and main threads responsive and jank-free, and CPU, memory, battery, storage, network and package or payload footprints lean.
- Remove dead code, obsolete compatibility layers and workarounds, unused dependencies, resources, permissions and configuration.
- Accessibility, reduced motion included, follows Google's guidance on every platform, using the platform's built-in semantics before anything custom.
- Follow Google's current official security and privacy practices (least privilege, safe input, IPC, native and network boundaries, and modern transport security); never commit secrets or tokens, and never include private URLs or tokens in cloud backups or logs.
- All code, UI strings and commit messages are written in English.
- Follow Google's official style guides for comments and documentation: keep code self-documenting, never leave commented-out code or redundant comments, and add concise comments or docstrings only where Google's style guides recommend them.
- Keep every technology, API, dependency, runtime, SDK, workflow and development or verification tool used across the projects continuously up to date with the latest appropriate official build in any release channel, including preview, alpha, beta, release candidate and canary.
- Latest applies to APIs, not only to version numbers: check every API, library, pattern and tool against what Google's official documentation recommends today and migrate whatever is deprecated, superseded or advised against. Do this for all code a change touches, and across the whole codebase whenever dependencies are updated, reading their release notes for deprecations and replacements.
- A newer toolchain is only acceptable while the signed release package still installs on a release device; never compile against a preview Android platform that makes the package unparseable on release builds.
- Do not add a numeric product version to the visible product identity, release name, APK filename, release tag, or API User-Agent unless explicitly requested.

## Design
- Product design strictly follows Google's latest published Material Design system, never a superseded generation.
- UI and UX are cohesive, balanced and visually aligned across screens and apps using Google's current official tokens, guidelines and samples. This file never fixes spacings, dimensions, corners, breakpoints, thresholds, surface roles, motion parameters or rigid component recipes, so every app evolves automatically as Google updates Material Design.
- Color, typography, iconography, motion, surfaces and visual effects (including dynamic color, contrast levels, variable fonts, icon styles and axes, and blur or translucency) follow Google's current official Material system and generators — never hand-picked ad-hoc styling or superseded libraries, except a third party's own logo where the interface names that third party.
- Use the full current Material component set, emphasis hierarchy, navigation, overlays, app bars, dialogs, sheets, menus, feedback and empty-state patterns where each fits best according to Google's current specs and official samples, rather than forcing every screen into a single pattern.
- When an app offers theme selection in Settings, default to System default and follow Google's current Material and platform guidance for the available options and selection pattern (or defer to system-level per-app theme controls if the platform recommends it).

## Android
- Compile against and target the newest finished Android release (including its current minor SDK release where applicable) in Google's documentation, keeping runtime behavior accurate for every supported SDK level.
- Build Android UI with Google's newest official Jetpack Compose Material theme, components, tokens, typography, iconography, color and contrast APIs, motion, blur and transparency effects and adaptive layouts, using the newest official platform or Material window theme Google recommends for the target Android release.
- Support each relevant form factor — phones, tablets, foldables, desktop windowing, Android TV and any other form factor an app targets — using whichever official Compose libraries, focus models and adaptive navigation patterns Google recommends today, keeping shared design rules consistent.
- Follow Google's current official Android guidance for app architecture, lifecycle-aware state and concurrency, background execution, networking and local persistence — guarding every local preferences or persistence store with Google's current official corruption-recovery mechanism (unless safe recovery is provided by default) so corrupted local state cannot trap the app on startup.
- Apply Google's current official Android performance, build and runtime optimizations (such as code and resource shrinking, compilation and startup profiles, main-thread and ANR discipline, rendering performance, battery and memory efficiency, and lean packaging), adding an R8 keep rule only for code that a missing rule demonstrably breaks.
- Follow Google's current Android security and privacy guidance across permissions, exported components, intents and deep links, file and storage access, network security and any native or JNI boundaries.

## Web
- Use Google's official web Material library whenever Google actively publishes and maintains one for the latest Material Design generation; while none exists, build components with standard web technologies directly from Google's current official Material design tokens, specs, reference implementations and first-party Google app patterns so they look and behave like official Google components, never from third-party ports.
- Target the newest Chromium and WebKit engines (including iOS home-screen web apps): adopt modern web platform features as soon as both support them, use progressive enhancement with feature detection for newer capabilities when they cleanly degrade on the other engine, and keep only prefixes or fallbacks that either engine genuinely still needs.
- Prefer standard built-in browser and CSS primitives for layout, theming, color schemes, contrast, typography, icons, motion, dialogs, popovers, menus, controls and view transitions whenever browsers support them and they match Google's current Material design and accessibility behavior; fall back to custom Material implementations whenever native platform chrome cannot match Google's current guidance.
- Deliver the required subsets (latin, latin-ext and greek) of Google's current official Material typeface using Google's and the web platform's current best delivery format and loading strategy, ensuring all content and form controls follow the Material type scale.
- Adaptive navigation, overlays, gestures, settings, list editing, destructive actions (using confirmation dialogs or immediate undo feedback as Google's current Material guidance recommends), empty states and breakpoint layout alignment all follow Google's current Material and platform guidelines and tokens.
- Follow Google's current web performance and efficiency guidance (such as Core Web Vitals, lean scripts, styles and assets, efficient loading, rendering and caching) without unnecessary dependencies or bloat.
- Follow Google's current web security and reliability practices across DOM and HTML handling, origin and transport security, resilient network and error handling, and clean PWA or offline lifecycles.

## Cloudflare
- Follow Cloudflare's current official Workers, D1 and platform best practices, keeping compatibility dates, runtime APIs, bindings, observability and tooling current while staying well within the account's active plan limits (Worker requests, CPU time, memory, subrequests, and D1 storage and daily read/write quotas).
- Every recurring D1 query reads through an index, using a partial index when it only targets rows waiting for work, and avoids unnecessary reads, writes and temporary sorts against the account's shared D1 daily limits.
- Cache or reuse slowly changing computed values instead of recomputing them on every run.

## GitHub
- Follow GitHub's current official Actions, Releases and repository security best practices: enforce least-privilege workflow `permissions`, handle untrusted inputs and secrets safely, keep official actions, runners and workflow features current, and keep repositories clean of stale branches and unused workflow configuration.
- Keep GitHub Actions workflows and Releases fast, reliable and lean: use parallel jobs, caching, timeouts, concurrency controls and path filters to avoid wasted runs and stay well within GitHub's Actions, storage and API limits, keeping release assets and tags cleanly in sync.

## Sources
- Never take Google's guidance, APIs, versions, runtime behavior or values from memory, earlier notes or saved links: read the current official source at the time of the work, find moved or renamed pages again from Google's official entry points, and verify subtle Android framework or library behavior directly in AOSP or AndroidX source before relying on it.
- Android, Firebase, Google Developers and Kotlin documentation (including Android design, architecture, performance and security guides): Google's current official developer documentation entry points, such as Google's Android Knowledge Base via Android CLI (from developer.android.com/tools/agents — install when missing, run `android update` before use, and pass `--no-metrics` to every command) or any newer official Google docs interface or MCP.
- Material Design (always the latest published generation): Google's official Material Design portal (starting from its home and blog pages for newly published guidance, plus its sitemap or structured docs, rendering JS-driven pages with headless Chromium when a plain fetch omits content).
- Compose Material, TV, Android platform and Chromium/HTTP reference sources: Google's official upstream source repositories (such as AOSP, AndroidX, Chromium and Google's official sample repositories).
- Colors, icons, fonts, versions and web platform guidance: Google's current official Material color, icon and font libraries and services, Google Maven and AndroidX release notes, web.dev, developer.chrome.com and design.google.
- Libraries and services outside Google: their maintainers' current documentation and release notes.
