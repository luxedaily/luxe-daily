# LUXE DAILY

LUXE DAILY is an AI-assisted weekly YouTube video planning and export studio for luxury media.

It uses:

- Google Gemini for scripts, titles, descriptions, tags, thumbnails, and scene plans
- Exa for topic research and source discovery
- Firecrawl for article extraction
- Browser Canvas and MediaRecorder for 9:16 Shorts and 16:9 long/comparison WebM exports with voiceover
- Browser text-to-speech for a spoken preview

Choose one video per request from the dropdown: a Short for any day, the weekly long video, or the weekly comparison. This avoids generating all seven Shorts when you only need one. Each generation makes one Gemini text request, with up to two automatic retries for temporary overload. Topic videos use one Exa search; article videos use Firecrawl plus one Exa search for current pricing. Research and article content are cached in the running app for 30 minutes, so retrying the same topic/article after a Gemini error does not call Exa or Firecrawl again. Restarting the app clears this temporary cache. Each exported video makes one additional Gemini voiceover request.

The script only includes a price when Exa research returns a cited source; each price shows its market, source, and research-check date. If sources do not support a verifiable price, the script leaves it out. Exported scenes use gentle image motion, editorial title/caption overlays, and a price card when a scene cites a price.

Image candidates are gathered from multiple Exa result pages as well as article images. Images load through a size-limited HTTPS proxy so browser cross-origin rules do not silently turn the export into text-only frames. Exported narration is timed with word-group subtitles. Check image usage rights before publishing.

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
