# LUXE DAILY

LUXE DAILY is an AI-assisted YouTube video planning and export studio for luxury media.

It uses:

- Google Gemini for scripts, titles, descriptions, tags, thumbnails, and scene plans
- Exa for topic research and source discovery
- Firecrawl for article extraction
- Browser Canvas and MediaRecorder for 9:16 short and 16:9 long-format WebM exports
- Browser text-to-speech for a spoken preview

## Run locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and add:

   - `GEMINI_API_KEY`
   - `EXA_API_KEY` (recommended for topic research)
   - `FIRECRAWL_API_KEY` (optional for topic-only generation)

3. Start the app:

   ```bash
   npm run dev
   ```

Open the forwarded port shown by Codespaces or `http://localhost:3000`.

## APIs

Gemini and Firecrawl can both be used within free-tier limits. Usage limits and pricing are controlled by the providers and may change. Add keys as Codespaces secrets or local environment variables; never commit `.env.local`.
