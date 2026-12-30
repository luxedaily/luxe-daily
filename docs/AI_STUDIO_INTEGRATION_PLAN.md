# LUXE DAILY — AI Studio / GitHub Integration Plan

## Current source-of-truth findings

The uploaded Google AI Studio export is a Vite + React + TypeScript application with an Express server and Firebase persistence. Its core app is `src/App.tsx`; the main views are Dashboard, Research, Product Tracker, Studio, Assistant, and Performance. The project includes Google sign-in, Firestore workspace sync, Firebase Storage media uploads, BYOK provider-key handling, research evidence parsing, price/source classification, video workflow helpers, CapCut package generation, SRT subtitle generation, and storage-rule tests.

The existing GitHub `main` branch is a separate Next.js application. Its current entry point is `app/page.tsx`, and its unique capabilities include:
- Gemini-powered video plan generation in `app/api/generate/route.ts`
- Exa research and Firecrawl article extraction
- Gemini TTS voiceover in `app/api/voiceover/route.ts`
- Browser Canvas + MediaRecorder WebM export in `app/page.tsx`
- A security-hardened HTTPS image proxy in `app/api/image/route.ts` (public HTTPS only, DNS/IP validation, redirect limits, image MIME allow-list, and 5 MB response cap)

These are different application architectures and different API contracts. The Next.js routes currently read server environment keys; the AI Studio Express server uses BYOK request headers and intentionally does not store the owner's provider keys. A blind file copy or package.json replacement would break the existing app or weaken its key-handling model.

## Required integration outcome

Use the AI Studio Vite/React/Express/Firebase application as the primary LUXE DAILY product foundation, while retaining the GitHub Next.js app's unique video-generation features by porting their functionality into the Express API and existing Studio workflow. Do not maintain two competing production frontends.

Preserve the existing AI Studio app modules and user data model:
- Dashboard, Research, Products, Studio, Storyboard, Assistant, Performance
- Watches, Perfumes, Jewelry, Handbags, Accessories
- Google authentication, local-first persistence, Firestore sync, Firebase Storage
- Research evidence/source classification, price verification/conflict handling
- Existing video storyboard, FFmpeg/CapCut workflow, SEO package and SRT exports
- BYOK key storage and request-header contract

Port and consolidate GitHub-only capabilities:
1. Topic/article-to-video generation using Gemini, Exa and Firecrawl.
2. Source-attributed image discovery and factual price citations.
3. Gemini TTS voiceover generation with the user's BYOK Gemini key.
4. Image proxy protections equivalent to the existing Next.js implementation.
5. Keep browser WebM export if it remains useful, but prefer the existing FFmpeg MP4 pipeline where available. Do not remove either workflow until parity is verified.

## Non-negotiable safety and compatibility rules

- Do not overwrite the AI Studio project with a new scaffold or redesign.
- Do not replace the root package.json wholesale. Merge scripts and dependencies deliberately.
- Do not introduce a second competing React app or duplicate Studio workflows.
- Never commit real API keys, Firebase service-account files, tokens, or .env files. Keep only safe placeholders in .env.example.
- Preserve BYOK: provider keys must come from the signed-in user's configured key store and be sent only in the relevant request headers. Do not silently switch to server-owned keys.
- Keep the HTTPS image proxy's DNS/IP, redirect, content-type, and byte-size protections. Revalidate every redirect target to prevent SSRF/DNS rebinding.
- Preserve Firebase security rules and storage deletion ownership/prefix validation.
- Keep all existing working features and data schemas backward-compatible. Add migrations only when necessary and tested.
- Do not change production deployment or merge to main during integration.

## Verification required before completion

1. Inventory every existing API route and UI workflow before changing anything.
2. Map each Next.js capability to one existing Express endpoint or a clearly named new endpoint.
3. Add/adjust tests for BYOK headers, provider errors, rate limiting, source attribution, price evidence, image proxy SSRF protections, and video generation.
4. Run TypeScript/lint, unit tests, Firebase Storage Emulator tests, and production build. Report actual results; do not claim unrun tests passed.
5. Manually verify Google sign-in, local data, Firestore sync, product research, video creation, voiceover, media upload/download, CapCut package, SRT, and performance logging.
6. Document any required Firebase configuration, provider keys, deployment variables, and one-time migration steps.
7. Only after all checks pass, open a pull request from `integration/full-luxe-daily-app` to `main`. Do not merge without explicit owner approval.

## Known integration blockers to resolve, not hide

- The repository is Next.js while the AI Studio export is Vite + Express.
- GitHub's current API routes use server environment variables; AI Studio uses BYOK request headers.
- The AI Studio export references `firebase-applet-config.json`; ensure the real project config is present in the intended deployment environment and never publish private credentials.
- Verify FFmpeg availability in the target host; browser WebM export and FFmpeg MP4 assembly are not interchangeable.
- The source ZIP includes AI Studio/checkpoint artifacts. Do not import `.checkpoints/`, `.aistudio/`, temporary media caches, build output, or secrets into the production source tree.

This document is an integration specification, not a claim that the merge or tests have already been completed.
