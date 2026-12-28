import { NextResponse } from "next/server";

export const runtime = "nodejs";

type GenerateRequest = {
  url?: string;
  topic?: string;
};

async function scrapeArticle(url: string) {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) return null;

  const response = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      url,
      formats: ["markdown"],
      onlyMainContent: true,
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Firecrawl failed: ${message}`);
  }

  const data = await response.json();
  return data.data?.markdown || data.markdown || "";
}

async function researchTopic(topic: string) {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) return "";

  const response = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: topic,
      type: "auto",
      numResults: 5,
      contents: {
        text: true,
        highlights: true,
      },
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Exa failed: ${message}`);
  }

  const data = await response.json();
  const results = Array.isArray(data.results) ? data.results : [];
  return results
    .map((result: { title?: string; url?: string; text?: string; highlights?: string[] }, index: number) => {
      const evidence = result.text || result.highlights?.join("\n") || "";
      return `Research ${index + 1}: ${result.title || "Untitled"}\nURL: ${result.url || ""}\n${evidence.slice(0, 5000)}`;
    })
    .join("\n\n");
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
    if (!url && !topic) {
      return NextResponse.json({ error: "Add an article URL or topic." }, { status: 400 });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing. Add it to the Codespaces secrets or .env.local." },
        { status: 500 }
      );
    }

    let source = topic || "";
    if (url) {
      const article = await scrapeArticle(url);
      if (!article) {
        source = `Article URL: ${url}\nUse a topic inferred from this URL if exact article content is unavailable.`;
      } else {
        source = `Article URL: ${url}\nArticle content:\n${article.slice(0, 18000)}`;
      }
    } else if (topic) {
      const research = await researchTopic(topic);
      source = research
        ? `Topic: ${topic}\nExa research evidence:\n${research}`
        : `Topic: ${topic}\nUse reputable general knowledge without inventing current facts.`;
    }

    const prompt = `You are a luxury editorial video producer.
Create a YouTube video package using this source:

${source}

Return ONLY a valid JSON object with this exact structure:
{
  "title": "SEO YouTube title",
  "description": "2-4 sentence YouTube description",
  "tags": ["tag1", "tag2"],
  "thumbnailText": "5 words or fewer",
  "short": {
    "scenes": [
      {"durationSeconds": 5, "headline": "Short hook", "caption": "One visual caption", "narration": "Natural spoken sentence"}
    ]
  },
  "long": {
    "scenes": [
      {"durationSeconds": 8, "headline": "Section title", "caption": "One visual caption", "narration": "Natural spoken paragraph"}
    ]
  }
}

Requirements:
- short: 5-8 scenes totaling 30-60 seconds, each scene 4-8 seconds.
- long: 8-12 scenes totaling 4-8 minutes, each scene 20-45 seconds.
- Write engaging editorial copy, accurate to the source, and avoid unsupported claims.
- If a topic is supplied instead of an article, use general, clearly non-fabricated knowledge.
- No markdown fences.`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    if (!response.ok) {
      const message = await response.text();
      return NextResponse.json({ error: `Gemini failed: ${message}` }, { status: 502 });
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
    const plan = extractJson(text);
    return NextResponse.json(plan);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
