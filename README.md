# LUXE DAILY

LUXE DAILY is an AI-assisted weekly YouTube video planning and export studio for luxury media.

It uses:

- Google Gemini for scripts, titles, descriptions, tags, thumbnails, and scene plans
- Exa for topic research and source discovery
- Firecrawl for article extraction
- Browser Canvas and MediaRecorder for 9:16 Shorts and 16:9 long/comparison WebM exports with voiceover
- Browser text-to-speech for a spoken preview

The weekly planner makes one Gemini text-generation request for seven Shorts, one long video, and one comparison. Choose two Shorts per day for a 16-video plan. Topic research uses one Exa search; article plans use one Firecrawl scrape. Each exported video makes one additional Gemini voiceover request, so only export videos you are ready to render.

Article and research images are used when available. External image hosts may block video-canvas use; those scenes fall back to the designed text background. Check image usage rights before publishing.

## Run locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and add:

   - `GEMINI_API_KEY`
   - `EXA_API_KEY` (recommended for topic research)
   - `FIRECRAWL_API_KEY` (required when generating from an article URL)

3. Start the app:

   ```bash
   npm run dev
   ```

Open the forwarded port shown by Codespaces or `http://localhost:3000`.

## APIs

Provider free-tier availability, quotas, and pricing can change. Voiceover generation uses additional Gemini API quota for each exported video. Add keys as Codespaces secrets or local environment variables; never commit `.env.local`.
