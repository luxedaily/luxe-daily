"use client";

import { FormEvent, useRef, useState } from "react";

type Scene = {
  durationSeconds: number;
  headline: string;
  caption: string;
  narration: string;
};

type VideoPlan = {
  title: string;
  description: string;
  tags: string[];
  thumbnailText: string;
  short: { scenes: Scene[] };
  long: { scenes: Scene[] };
};

export default function Home() {
  const [url, setUrl] = useState("");
  const [topic, setTopic] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<VideoPlan | null>(null);
  const [format, setFormat] = useState<"short" | "long">("short");
  const [speaking, setSpeaking] = useState(false);
  const [recording, setRecording] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  async function generate(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setPlan(null);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), topic: topic.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not generate the video plan.");
      setPlan(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not generate the video plan.");
    } finally {
      setLoading(false);
    }
  }

  function previewVoice() {
    if (!plan) return;
    window.speechSynthesis.cancel();

    if (speaking) {
      setSpeaking(false);
      return;
    }

    setSpeaking(true);
    const scenes = format === "short" ? plan.short.scenes : plan.long.scenes;
    const text = scenes.map((scene) => scene.narration).join(" ");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  async function exportVideo() {
    if (!plan || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = format === "short" ? 720 : 1280;
    canvas.height = format === "short" ? 1280 : 720;
    const scenes = format === "short" ? plan.short.scenes : plan.long.scenes;
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp9" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: "video/webm" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${plan.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${format}.webm`;
      link.click();
      URL.revokeObjectURL(link.href);
      setRecording(false);
    };

    setRecording(true);
    recorder.start();
    for (const scene of scenes) {
      const frames = Math.max(1, Math.round(scene.durationSeconds * 30));
      for (let frame = 0; frame < frames; frame++) {
        const progress = frame / frames;
        const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        gradient.addColorStop(0, "#090909");
        gradient.addColorStop(1, "#2b1a12");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = "#caa66a";
        ctx.textAlign = "center";
        ctx.font = `700 ${format === "short" ? 56 : 72}px Georgia`;
        wrapText(ctx, scene.headline, canvas.width / 2, canvas.height * 0.42, canvas.width * 0.8, format === "short" ? 68 : 82);

        ctx.fillStyle = "#f7f2e8";
        ctx.font = `500 ${format === "short" ? 30 : 38}px Arial`;
        wrapText(ctx, scene.caption, canvas.width / 2, canvas.height * 0.62, canvas.width * 0.76, format === "short" ? 42 : 52);

        ctx.fillStyle = "#caa66a";
        ctx.fillRect(canvas.width * 0.42, canvas.height * 0.86, canvas.width * 0.16 * progress, 5);
        await new Promise((resolve) => setTimeout(resolve, 1000 / 30));
      }
    }
    recorder.stop();
  }

  function wrapText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
    const words = text.split(" ");
    let line = "";
    let lineNumber = 0;
    for (const word of words) {
      const testLine = `${line}${word} `;
      if (context.measureText(testLine).width > maxWidth && line !== "") {
        context.fillText(line.trim(), x, y + lineNumber * lineHeight);
        line = `${word} `;
        lineNumber++;
      } else {
        line = testLine;
      }
    }
    context.fillText(line.trim(), x, y + lineNumber * lineHeight);
  }

  const scenes = plan ? (format === "short" ? plan.short.scenes : plan.long.scenes) : [];

  return (
    <main>
      <header className="topbar">
        <div className="brand">LUXE DAILY</div>
        <a href="#studio">Create video</a>
      </header>

      <section className="hero">
        <p className="eyebrow">AI MEDIA STUDIO</p>
        <h1>Turn a story into<br /><em>luxury video.</em></h1>
        <p>Generate short and long-form YouTube scripts from any article or topic.</p>
      </section>

      <section className="studio" id="studio">
        <form onSubmit={generate}>
          <label>Article URL <span>optional</span></label>
          <input type="url" placeholder="https://example.com/article" value={url} onChange={(event) => setUrl(event.target.value)} />
          <label>Or choose a topic</label>
          <input placeholder="e.g. The future of quiet luxury" value={topic} onChange={(event) => setTopic(event.target.value)} />
          <button type="submit" disabled={loading || (!url && !topic)}>
            {loading ? "Crafting story..." : "Generate both formats"}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>

      {plan && (
        <section className="results">
          <div className="resultHeading">
            <div>
              <p className="eyebrow">YOUR VIDEO PACKAGE</p>
              <h2>{plan.title}</h2>
            </div>
            <div className="formatTabs" role="tablist">
              <button className={format === "short" ? "active" : ""} onClick={() => setFormat("short")}>Short · 9:16</button>
              <button className={format === "long" ? "active" : ""} onClick={() => setFormat("long")}>Long · 16:9</button>
            </div>
          </div>

          <div className="workspace">
            <div className={`preview ${format}`}>
              <canvas ref={canvasRef} />
              {scenes[0] && (
                <div className="previewCard">
                  <span>PREVIEW</span>
                  <h3>{scenes[0].headline}</h3>
                  <p>{scenes[0].caption}</p>
                </div>
              )}
            </div>

            <div className="details">
              <button className="secondary" onClick={previewVoice}>{speaking ? "Stop voice preview" : "Preview voice"}</button>
              <button className="secondary" onClick={exportVideo} disabled={recording}>{recording ? "Rendering..." : "Export WebM video"}</button>

              <h3>Scenes</h3>
              <div className="scenes">
                {scenes.map((scene, index) => (
                  <article key={`${scene.headline}-${index}`}>
                    <span>{String(index + 1).padStart(2, "0")} · {scene.durationSeconds}s</span>
                    <h4>{scene.headline}</h4>
                    <p>{scene.narration}</p>
                  </article>
                ))}
              </div>

              <h3>YouTube package</h3>
              <dl>
                <dt>Description</dt><dd>{plan.description}</dd>
                <dt>Tags</dt><dd>{plan.tags.join(", ")}</dd>
                <dt>Thumbnail</dt><dd>{plan.thumbnailText}</dd>
              </dl>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
