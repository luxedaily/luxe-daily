import { NextResponse } from "next/server";

export const runtime = "nodejs";

type GenerateRequest = {
  url?: string;
  topic?: string;
  comparisonLeft?: string;
  comparisonRight?: string;
  shortsPerDay?: number;
};

type ImageSource = { url: string; source: string };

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
  if (start === -1 || end === -1) throw new Error("Gemini returned an invalid weekly plan.");
  return JSON.parse(text.slice(start, end + 1));
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as GenerateRequest;
    const url = body.url?.trim();
    const topic = body.topic?.trim();
    const comparisonLeft = body.comparisonLeft?.trim();
    const comparisonRight = body.comparisonRight?.trim();
    const shortsPerDay = body.shortsPerDay === 2 ? 2 : 1;

    if (!url && !topic) {
      return NextResponse.json({ error: "Add an article URL or a weekly topic." }, { status: 400 });
    }
    if (!comparisonLeft || !comparisonRight || comparisonLeft.toLowerCase() === comparisonRight.toLowerCase()) {
      return NextResponse.json({ error: "Add two different items for this week's comparison video." }, { status: 400 });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY is missing. Add it to Codespaces secrets." }, { status: 500 });
    }

    let source = topic || "";
    let images: ImageSource[] = [];
    if (url) {
      const article = await scrapeArticle(url);
      source = `Article URL: ${url}\nArticle content:\n${article.markdown.slice(0, 18000)}`;
      images = article.images;
    } else {
      const research = await researchTopic(`${topic}; compare ${comparisonLeft} and ${comparisonRight}`);
      source = research.research
        ? `Weekly topic: ${topic}\nComparison items: ${comparisonLeft} and ${comparisonRight}\nExa research evidence:\n${research.research}`
        : `Weekly topic: ${topic}\nComparison items: ${comparisonLeft} and ${comparisonRight}\nUse established, non-current facts only; do not invent statistics or product claims.`;
      images = research.images;
    }

    const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const shortCount = 7 * shortsPerDay;
    const expectedVideoCount = shortCount + 2;
    const prompt = `You are a careful editorial YouTube producer. Create one complete weekly publishing plan from the source below.

SOURCE:
${source}

RELEVANT IMAGE SOURCES (use only their numeric indexes in visualIndex; do not invent image URLs):
${JSON.stringify(images.map((image, index) => ({ index, source: image.source })))}

Return ONLY JSON with this shape:
{
  "videos": [
    {
      "day": "Monday",
      "kind": "short",
      "title": "Video title",
      "description": "YouTube description",
      "tags": ["tag"],
      "thumbnailText": "Short thumbnail phrase",
      "scenes": [
        {"durationSeconds": 6, "headline": "Scene headline", "caption": "Short on-screen caption", "narration": "Natural narration sentence", "visualIndex": 0}
      ]
    }
  ]
}

Requirements:
- Return exactly ${expectedVideoCount} videos: ${shortCount} Shorts (exactly ${shortsPerDay} each day Monday through Sunday), one 4-8 minute long video on Saturday, and one 2-4 minute comparison video on Wednesday.
- Use kind "short", "long", or "comparison". Add shortLabel "A" or "B" only for the two-Shorts-per-day plan.
- Short videos: 5-8 scenes, total 30-60 seconds, each 4-8 seconds. Long video: 8-12 scenes, total 4-8 minutes. Comparison: 6-10 scenes, total 2-4 minutes.
- The comparison must fairly compare exactly ${comparisonLeft} and ${comparisonRight}; do not invent facts. If evidence is insufficient, say what viewers should verify.
- Every scene needs concise narration that is suitable to speak aloud and a caption. Use visualIndex from the image list where relevant, otherwise null.
- Keep each narration clear and grounded in the supplied source. Do not copy long passages.
- No extra text or markdown fences.`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6, responseMimeType: "application/json" },
        }),
      }
    );
    if (!response.ok) return NextResponse.json({ error: `Gemini failed: ${await response.text()}` }, { status: 502 });

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
    const generated = extractJson(text);
    if (!Array.isArray(generated.videos) || generated.videos.length !== expectedVideoCount) {
      throw new Error(`Gemini returned an incomplete weekly plan. Expected ${expectedVideoCount} videos; please try again.`);
    }

    const videoKinds = generated.videos.map((video: { kind?: string }) => video.kind);
    if (
      videoKinds.filter((kind: string) => kind === "short").length !== shortCount ||
      videoKinds.filter((kind: string) => kind === "long").length !== 1 ||
      videoKinds.filter((kind: string) => kind === "comparison").length !== 1
    ) {
      throw new Error("Gemini returned the wrong mix of Shorts, long videos, and comparison videos. Please try again.");
    }

    const videos = generated.videos.map((video: {
      day?: string;
      kind?: string;
      shortLabel?: string;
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
    }, index: number) => {
      if (
        !days.includes(video.day || "") ||
        !["short", "long", "comparison"].includes(video.kind || "") ||
        (video.kind === "long" && video.day !== "Saturday") ||
        (video.kind === "comparison" && video.day !== "Wednesday") ||
        !video.title?.trim() ||
        !Array.isArray(video.scenes) ||
        video.scenes.length === 0 ||
        video.scenes.some((scene) => !scene.headline?.trim() || !scene.caption?.trim() || !scene.narration?.trim())
      ) {
        throw new Error("Gemini returned incomplete video details. Please try generating the weekly plan again.");
      }

      const scenes = video.scenes.map((scene) => {
        const headline = scene.headline?.trim();
        const caption = scene.caption?.trim();
        const narration = scene.narration?.trim();
        const imageIndex = scene.visualIndex;
        if (!headline || !caption || !narration) {
          throw new Error("Gemini returned incomplete scene details. Please try generating the weekly plan again.");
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

      return {
        id: `${video.day}-${video.kind}-${video.shortLabel || index + 1}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
        day: video.day,
        kind: video.kind,
        shortLabel: video.shortLabel,
        title: video.title,
        description: video.description || "",
        tags: Array.isArray(video.tags) ? video.tags : [],
        thumbnailText: video.thumbnailText || "",
        scenes,
      };
    });

    for (const day of days) {
      if (videos.filter((video: { day: string; kind: string }) => video.day === day && video.kind === "short").length !== shortsPerDay) {
        throw new Error(`Gemini did not return ${shortsPerDay} Shorts for every day. Please try again.`);
      }
    }

    return NextResponse.json({ videos, imageCount: images.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
