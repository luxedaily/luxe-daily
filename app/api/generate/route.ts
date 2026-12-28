import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

type GenerateRequest = {
  url?: string;
  topic?: string;
  kind?: "short" | "long" | "comparison";
  day?: string;
  comparisonLeft?: string;
  comparisonRight?: string;
};

type ImageSource = { url: string; source: string };
type SourceContent = { source: string; images: ImageSource[] };
type CachedSource = { expiresAt: number; value: Promise<SourceContent> };

const sourceCacheGlobal = globalThis as typeof globalThis & {
  __luxeDailySourceCache?: Map<string, CachedSource>;
};
const sourceCache = sourceCacheGlobal.__luxeDailySourceCache ??= new Map<string, CachedSource>();
const SOURCE_CACHE_TTL_MS = 30 * 60 * 1000;
const SOURCE_CACHE_MAX_ENTRIES = 100;

async function getCachedSource(
  key: string,
  loader: () => Promise<SourceContent>,
  enabled: boolean
) {
  if (!enabled) return { source: await loader(), reused: false };

  const now = Date.now();
  for (const [cacheKey, entry] of sourceCache) {
    if (entry.expiresAt <= now) sourceCache.delete(cacheKey);
  }

  const existing = sourceCache.get(key);
  if (existing) return { source: await existing.value, reused: true };

  const value = loader();
  sourceCache.set(key, { expiresAt: now + SOURCE_CACHE_TTL_MS, value });
  if (sourceCache.size > SOURCE_CACHE_MAX_ENTRIES) {
    const oldestKey = sourceCache.keys().next().value;
    if (oldestKey) sourceCache.delete(oldestKey);
  }

  try {
    return { source: await value, reused: false };
  } catch (error) {
    if (sourceCache.get(key)?.value === value) sourceCache.delete(key);
    throw error;
  }
}

async function scrapeArticle(url: string) {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) {
    throw new Error("FIRECRAWL_API_KEY is needed to use an article URL. Add it in Codespaces secrets.");
  }

  const response = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
  });
  if (!response.ok) throw new Error(`Firecrawl failed: ${await response.text()}`);

  const data = await response.json();
  const markdown = data.data?.markdown || data.markdown || "";
  const images = [...markdown.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g)]
    .map((match) => ({ url: match[1], source: new URL(url).hostname }))
    .slice(0, 12);
  return { markdown, images };
}

async function researchTopic(query: string) {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) return { research: "", images: [] as ImageSource[] };

  const response = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      type: "auto",
      numResults: 5,
      contents: { text: true, highlights: true },
      extras: { imageLinks: 3 },
    }),
  });
  if (!response.ok) throw new Error(`Exa failed: ${await response.text()}`);

  const data = await response.json();
  const results = Array.isArray(data.results) ? data.results : [];
  const images: ImageSource[] = [];
  const research = results.map((result: {
    title?: string;
    url?: string;
    text?: string;
    highlights?: string[];
    image?: string;
    extras?: { imageLinks?: string[] };
  }, index: number) => {
    const source = result.title || result.url || `Research ${index + 1}`;
    for (const image of [result.image, ...(result.extras?.imageLinks || [])]) {
      if (typeof image === "string" && image.startsWith("https://") && !images.some((item) => item.url === image)) {
        images.push({ url: image, source });
      }
    }
    const evidence = result.text || result.highlights?.join("\n") || "";
    return `Research ${index + 1}: ${source}\nURL: ${result.url || ""}\n${evidence.slice(0, 3500)}`;
  }).join("\n\n");
  return { research, images: images.slice(0, 12) };
}

function extractJson(text: string) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Gemini returned an invalid video plan.");
  return JSON.parse(text.slice(start, end + 1));
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as GenerateRequest;
    const url = body.url?.trim();
    const topic = body.topic?.trim();
    const kind = body.kind;
    const day = body.day?.trim();
    const comparisonLeft = body.comparisonLeft?.trim();
    const comparisonRight = body.comparisonRight?.trim();
    const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

    const hasComparisonPair = Boolean(comparisonLeft && comparisonRight);
    if (!url && !topic && !(kind === "comparison" && hasComparisonPair)) {
      return NextResponse.json({ error: "Add an article URL or a topic." }, { status: 400 });
    }
    if (!kind || !["short", "long", "comparison"].includes(kind) || !day) {
      return NextResponse.json({ error: "Choose one video to generate." }, { status: 400 });
    }
    if ((kind === "short" && !days.includes(day)) ||
      (kind === "long" && day !== "Saturday") ||
      (kind === "comparison" && day !== "Wednesday")) {
      return NextResponse.json({ error: "Choose a valid day for this video type." }, { status: 400 });
    }
    if (kind === "comparison" && (
      !comparisonLeft ||
      !comparisonRight ||
      comparisonLeft.toLowerCase() === comparisonRight.toLowerCase()
    )) {
      return NextResponse.json({ error: "Add two different items for this week's comparison video." }, { status: 400 });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY is missing. Add it to Codespaces secrets." }, { status: 500 });
    }

    const researchQuery = kind === "comparison"
      ? `${topic || ""}; compare ${comparisonLeft} and ${comparisonRight}`
      : topic || "";
    const cacheIdentity = url
      ? { type: "article", url }
      : { type: "topic", query: researchQuery, label: topic || `${comparisonLeft} vs ${comparisonRight}` };
    const cacheKey = createHash("sha256").update(JSON.stringify(cacheIdentity)).digest("hex");
    const cachedSource = await getCachedSource(cacheKey, async () => {
      if (url) {
        const article = await scrapeArticle(url);
        return {
          source: `Article URL: ${url}\nArticle content:\n${article.markdown.slice(0, 18000)}`,
          images: article.images,
        };
      }

      const research = await researchTopic(researchQuery);
      const label = topic || `${comparisonLeft} vs ${comparisonRight}`;
      return {
        source: research.research
          ? `Topic: ${label}\nExa research evidence:\n${research.research}`
          : `Topic: ${label}\nUse established, non-current facts only; do not invent statistics or product claims.`,
        images: research.images,
      };
    }, Boolean(url || process.env.EXA_API_KEY));
    const { source, images } = cachedSource.source;

    const comparisonInstructions = kind === "comparison"
      ? `Compare ${comparisonLeft} and ${comparisonRight} fairly. Do not invent facts; if evidence is insufficient, tell viewers what to verify.`
      : "Do not turn this into a comparison video.";
    const durationInstructions = kind === "short"
      ? "Create 5-8 scenes lasting 4-8 seconds each, totaling 30-60 seconds."
      : kind === "long"
        ? "Create 8-12 scenes lasting 20-45 seconds each, totaling 4-8 minutes."
        : "Create 6-10 scenes lasting 15-30 seconds each, totaling 2-4 minutes.";
    const prompt = `You are a careful editorial YouTube producer. Create ONE video, not a weekly batch.

SOURCE:
${source}

RELEVANT IMAGE SOURCES (use only their numeric indexes in visualIndex; do not invent image URLs):
${JSON.stringify(images.map((image, index) => ({ index, source: image.source })))}

Return ONLY one JSON object with this shape:
{"day":"${day}","kind":"${kind}","title":"Video title","description":"YouTube description","tags":["tag"],"thumbnailText":"Short thumbnail phrase","scenes":[{"durationSeconds":6,"headline":"Scene headline","caption":"Short on-screen caption","narration":"Natural narration sentence","visualIndex":0}]}

Requirements:
- The selected video is a ${kind} scheduled for ${day}. Return exactly one video with that day and kind.
- ${durationInstructions}
- ${comparisonInstructions}
- Every scene needs concise narration that is suitable to speak aloud and a caption. Use visualIndex from the image list where relevant, otherwise null.
- Keep each narration clear and grounded in the supplied source. Do not copy long passages.
- No extra text or markdown fences.`;

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`;
    let response: Response | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetch(geminiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6, responseMimeType: "application/json" },
        }),
      });

      if (response.ok || ![429, 500, 502, 503, 504].includes(response.status)) break;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }

    if (!response) {
      throw new Error("Gemini did not return a response. Please try again.");
    }
    if (!response.ok) {
      const error = response.status === 503
        ? `Gemini is temporarily busy. Please wait a minute and try again.${cachedSource.reused || url || process.env.EXA_API_KEY ? " Your article/research is kept in this running app for 30 minutes, so retrying the same request reuses it." : ""}`
        : response.status === 429
          ? "Gemini is rate-limited right now. Please wait a minute and try again."
          : `Gemini request failed (${response.status}): ${await response.text()}`;
      return NextResponse.json({ error }, { status: response.status });
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
    const video = extractJson(text) as {
      day?: string;
      kind?: string;
      title?: string;
      description?: string;
      tags?: string[];
      thumbnailText?: string;
      scenes?: Array<{
        durationSeconds?: number;
        headline?: string;
        caption?: string;
        narration?: string;
        visualIndex?: number | null;
      }>;
    };
    if (
      video.day !== day ||
      video.kind !== kind ||
      !video.title?.trim() ||
      !Array.isArray(video.scenes) ||
      video.scenes.length === 0 ||
      video.scenes.some((scene) => !scene.headline?.trim() || !scene.caption?.trim() || !scene.narration?.trim())
    ) {
      throw new Error("Gemini returned incomplete video details. Please try generating the video again.");
    }

    const scenes = video.scenes.map((scene) => {
      const headline = scene.headline?.trim();
      const caption = scene.caption?.trim();
      const narration = scene.narration?.trim();
      const imageIndex = scene.visualIndex;
      if (!headline || !caption || !narration) {
        throw new Error("Gemini returned incomplete scene details. Please try generating the video again.");
      }
      return {
        durationSeconds: Math.min(60, Math.max(3, Number(scene.durationSeconds) || 5)),
        headline,
        caption,
        narration,
        visual: typeof imageIndex === "number" && Number.isInteger(imageIndex) && images[imageIndex]
          ? images[imageIndex]
          : null,
      };
    });

    const videoPlan = {
      day,
      kind,
      title: video.title,
      description: video.description || "",
      tags: Array.isArray(video.tags) ? video.tags : [],
      thumbnailText: video.thumbnailText || "",
      scenes,
    };

    return NextResponse.json({ video: videoPlan, imageCount: images.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
