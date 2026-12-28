import { NextResponse } from "next/server";

export const runtime = "nodejs";

function pcmToWav(pcm: Buffer, sampleRate: number) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { text?: string };
    const text = body.text?.trim();
    if (!text) return NextResponse.json({ error: "There is no narration to voice." }, { status: 400 });
    if (text.length > 16000) {
      return NextResponse.json({ error: "This narration is too long for one voiceover request. Shorten the script and try again." }, { status: 400 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return NextResponse.json({ error: "GEMINI_API_KEY is missing." }, { status: 500 });

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: `Read this narration clearly, naturally, and warmly. Keep the wording exactly as written:\n\n${text}` }],
          }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
            },
          },
        }),
      }
    );
    if (!response.ok) return NextResponse.json({ error: `Gemini voiceover failed: ${await response.text()}` }, { status: 502 });

    const data = await response.json();
    const audio = data.candidates?.[0]?.content?.parts?.find((part: {
      inlineData?: { data?: string; mimeType?: string };
    }) => part.inlineData?.data)?.inlineData;
    if (!audio?.data) {
      throw new Error("Gemini did not return voice audio. Check that the selected Gemini API key has access to text-to-speech.");
    }

    const pcm = Buffer.from(audio.data, "base64");
    const sampleRateMatch = audio.mimeType?.match(/rate=(\d+)/i);
    const sampleRate = sampleRateMatch ? Number(sampleRateMatch[1]) : 24000;
    const wav = audio.mimeType?.includes("wav") ? pcm : pcmToWav(pcm, sampleRate);
    return NextResponse.json({ audio: wav.toString("base64"), mimeType: "audio/wav" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected voiceover error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
