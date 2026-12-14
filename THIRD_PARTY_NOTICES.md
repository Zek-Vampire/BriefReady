# Third-Party Notices — BriefReady Redline Integration

## Fonts

### Plus Jakarta Sans
- **License**: OFL-1.1 (Open Font License)
- **Source**: Downloaded and self-hosted from Redline Choreography distribution
- **File**: `Godson/public/fonts/jakarta.woff2`
- **Attribution**: OFL-PlusJakartaSans.txt included in `Godson/public/fonts/`

### JetBrains Mono
- **License**: OFL-1.1 (Open Font License)
- **Source**: Downloaded and self-hosted from Redline Choreography distribution
- **File**: `Godson/public/fonts/jetbrains.woff2`
- **Attribution**: OFL-JetBrainsMono.txt included in `Godson/public/fonts/`

Both fonts are locally hosted; no runtime external font dependency is loaded.

## Images

### Aurora Field Background (`aurora-field.jpg`)
- **Source**: Generated locally by the assistant using internal image generation
- **Location**: `Godson/public/aurora-field.jpg`
- **Usage**: Landing page background (original Aurora design; replaced by Redline in this integration)
- **Note**: This file remains from the prior Aurora design; Redline uses its own background system via CSS `background` property and the `Atmosphere` component.

### Aurora Layers Illustration (`aurora-layers.jpg`)
- **Source**: Generated locally by the assistant using internal image generation
- **Location**: `Godson/public/aurora-layers.jpg`
- **Usage**: Empty/auth/demo illustration (original Aurora design; replaced by Redline in this integration)
- **Note**: This file remains from the prior Aurora design; Redline uses its own decorative light layers via the `rl-atmosphere` CSS/JS system.

## SVG Cursor Assets

Custom cursor SVG data-URIs are embedded in `Godson/redline/style.css` and `Godson/redline/motion.css`. Assets are from the Redline Choreography distribution and are original work; no third-party cursor fonts or libraries are used.

## Redline Choreography Source
- **Location**: `~/Downloads/Redline-Choreography/` (read-only visual reference)
- **License**: The Redline Choreography frontend is provided as a design reference for integration with BriefReady. The original repository contains `package.json`, `src/main.jsx`, `src/motion.css`, `DESIGN.md`, `MOTION.md`, `INTEGRATION.md`, `QA-results.json`, `QA-extra.json`, and preview-screenshots.
- **No deployment, deployment, or production migration** is authorized by this integration task.

## Provenance
- Font download and self-hosting executed by the implementation agent on 2026-12-14.
- Aurora images generated locally on 2026-12-14 (internal image generation capability).
- Redline CSS, motion system, and primitives integrated into `Godson/` on 2026-12-14.
- All changes preserve the existing production backend (Hono, D1, Groq, Workers AI) unchanged.
- No third-party dependencies were added beyond those already present (React 18, TypeScript, Vite, Lucide React).
