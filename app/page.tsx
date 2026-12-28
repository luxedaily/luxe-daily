"use client";

import { FormEvent, useMemo, useRef, useState } from "react";

type VideoScene = {
  durationSeconds: number;
  headline: string;
  caption: string;
  narration: string;
  visual: { url: string; source: string } | null;
};

type WeeklyVideo = {
  id: string;
  day: string;
  kind: "short" | "long" | "comparison";
  shortLabel?: string;
  title: string;
  description: string;
  tags: string[];
  thumbnailText: string;
  scenes: VideoScene[];
};

function wrapText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  const words = text.split(" ");
  let line = "";
  let lineNumber = 0;
  for (const word of words) {
    const testLine = `${line}${word} `;
    if (context.measureText(testLine).width > maxWidth && line) {
      context.fillText(line.trim(), x, y + lineNumber * lineHeight);
      line = `${word} `;
      lineNumber++;
    } else {
      line = testLine;
    }
  }
  context.fillText(line.trim(), x, y + lineNumber * lineHeight);
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This source image cannot be included in the exported video."));
    image.src = url;
  });
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [topic, setTopic] = useState("");
  const [comparisonLeft, setComparisonLeft] = useState("");
  const [comparisonRight, setComparisonRight] = useState("");
  const [shortsPerDay, setShortsPerDay] = useState<1 | 2>(1);
  const [videos, setVideos] = useState<WeeklyVideo[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const selected = useMemo(() => videos.find((video) => video.id === selectedId) || videos[0], [videos, selectedId]);
  const shortsCount = shortsPerDay * 7;

  async function generate(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setVideos([]);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          topic: topic.trim(),
          comparisonLeft: comparisonLeft.trim(),
          comparisonRight: comparisonRight.trim(),
          shortsPerDay,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not generate the weekly plan.");
      setVideos(data.videos);
      setSelectedId(data.videos[0]?.id || "");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not generate the weekly plan.");
    } finally {
      setLoading(false);
    }
  }

  function previewVoice() {
    if (!selected) return;
    window.speechSynthesis.cancel();
    if (speaking) {
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(selected.scenes.map((scene) => scene.narration).join(" "));
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function exportVideo() {
    if (!selected || !canvasRef.current || recording) return;
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("This browser could not create a video canvas.");
      return;
    }
    if (!("MediaRecorder" in window) || !canvas.captureStream) {
      setError("Video export is not supported in this browser. Try a recent version of Chrome or Edge.");
      return;
    }

    const audioContext = new AudioContext();
    let recorder: MediaRecorder | undefined;
    try {
      await audioContext.resume();
      setRecording(true);
      setError("");
      const voiceResponse = await fetch("/api/voiceover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: selected.scenes.map((scene) => scene.narration).join("\n\n") }),
      });
      const voiceData = await voiceResponse.json();
      if (!voiceResponse.ok) throw new Error(voiceData.error || "Could not create the voiceover.");

      const binary = atob(voiceData.audio);
      const audioBytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) audioBytes[index] = binary.charCodeAt(index);
      const audioBuffer = await audioContext.decodeAudioData(audioBytes.buffer);
      const source = audioContext.createBufferSource();
      const audioDestination = audioContext.createMediaStreamDestination();
      source.buffer = audioBuffer;
      source.connect(audioDestination);

      canvas.width = selected.kind === "short" ? 720 : 1280;
      canvas.height = selected.kind === "short" ? 1280 : 720;
      const canvasStream = canvas.captureStream(30);
      canvasStream.addTrack(audioDestination.stream.getAudioTracks()[0]);
      const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
        .find((candidate) => MediaRecorder.isTypeSupported(candidate));
      if (!mimeType) throw new Error("This browser cannot encode WebM video with audio.");

      const chunks: Blob[] = [];
      recorder = new MediaRecorder(canvasStream, { mimeType });
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${selected.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.webm`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        canvasStream.getTracks().forEach((track) => track.stop());
        void audioContext.close();
        setRecording(false);
      };
      recorder.onerror = () => {
        setError("The browser could not finish rendering this video.");
        setRecording(false);
        void audioContext.close();
      };

      const sceneImages = await Promise.all(selected.scenes.map(async (scene) => {
        if (!scene.visual?.url) return null;
        try {
          return await loadImage(scene.visual.url);
        } catch {
          return null;
        }
      }));
      const totalWeight = selected.scenes.reduce((sum, scene) => sum + Math.max(scene.narration.length, 1), 0);
      const durations = selected.scenes.map((scene) => audioBuffer.duration * Math.max(scene.narration.length, 1) / totalWeight);

      recorder.start();
      source.start();
      for (let index = 0; index < selected.scenes.length; index++) {
        const scene = selected.scenes[index];
        const image = sceneImages[index];
        const frameCount = Math.max(1, Math.ceil(durations[index] * 30));
        for (let frame = 0; frame < frameCount; frame++) {
          const progress = frame / frameCount;
          const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
          gradient.addColorStop(0, "#090909");
          gradient.addColorStop(1, "#2b1a12");
          context.fillStyle = gradient;
          context.fillRect(0, 0, canvas.width, canvas.height);

          if (image) {
            const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
            const width = image.width * scale;
            const height = image.height * scale;
            try {
              context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
            } catch {
              // Some remote image hosts block canvas use; retain the text-only background.
            }
            context.fillStyle = "rgba(9, 9, 9, 0.62)";
            context.fillRect(0, 0, canvas.width, canvas.height);
          }

          context.fillStyle = "#caa66a";
          context.textAlign = "center";
          context.font = `700 ${selected.kind === "short" ? 54 : 68}px Georgia`;
          wrapText(context, scene.headline, canvas.width / 2, canvas.height * 0.38, canvas.width * 0.8, selected.kind === "short" ? 66 : 78);
          context.fillStyle = "#f7f2e8";
          context.font = `500 ${selected.kind === "short" ? 30 : 38}px Arial`;
          wrapText(context, scene.caption, canvas.width / 2, canvas.height * 0.59, canvas.width * 0.76, selected.kind === "short" ? 40 : 50);
          if (scene.visual?.source) {
            context.fillStyle = "rgba(255, 255, 255, 0.75)";
            context.font = "16px Arial";
            context.fillText(`Image: ${scene.visual.source}`, canvas.width / 2, canvas.height * 0.92);
          }
          context.fillStyle = "#caa66a";
          context.fillRect(canvas.width * 0.15, canvas.height * 0.96, canvas.width * 0.7 * progress, 5);
          await new Promise((resolve) => window.setTimeout(resolve, 1000 / 30));
        }
      }

      if (recorder.state === "recording") recorder.stop();
    } catch (caught) {
      if (recorder?.state === "recording") recorder.stop();
      else {
        setRecording(false);
        void audioContext.close();
      }
      setError(caught instanceof Error ? caught.message : "Could not export this video.");
    }
  }

  const label = (video: WeeklyVideo) => {
    if (video.kind === "long") return "Weekly long video";
    if (video.kind === "comparison") return "Weekly comparison";
    return `Short${video.shortLabel ? ` ${video.shortLabel}` : ""}`;
  };

  return (
    <main>
      <header className="topbar">
        <div className="brand">LUXE DAILY</div>
        <a href="#studio">Plan this week</a>
      </header>

      <section className="hero">
        <p className="eyebrow">AI MEDIA STUDIO</p>
        <h1>A week of stories.<br /><em>One smart plan.</em></h1>
        <p>Batch a week of YouTube videos from one topic or article. Add narration and relevant images when you export.</p>
      </section>

      <section className="studio" id="studio">
        <form onSubmit={generate}>
          <label>Weekly topic</label>
          <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. The future of quiet luxury" />
          <label>Or use an article URL</label>
          <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/article" />

          <div className="comparisonFields">
            <label>Comparison item one</label>
            <input value={comparisonLeft} onChange={(event) => setComparisonLeft(event.target.value)} placeholder="e.g. Rolex Submariner" required />
            <label>Comparison item two</label>
            <input value={comparisonRight} onChange={(event) => setComparisonRight(event.target.value)} placeholder="e.g. Omega Seamaster" required />
          </div>

          <fieldset>
            <legend>Short videos per day</legend>
            <label className="radioChoice">
              <input type="radio" name="shorts" checked={shortsPerDay === 1} onChange={() => setShortsPerDay(1)} />
              1 daily · 7 Shorts
            </label>
            <label className="radioChoice">
              <input type="radio" name="shorts" checked={shortsPerDay === 2} onChange={() => setShortsPerDay(2)} />
              2 daily · 14 Shorts
            </label>
          </fieldset>

          <p className="usageNote">
            One Gemini request creates the whole week. Exa researches topic-based plans; Firecrawl extracts article URLs.
            Gemini voiceover is requested only when you export a selected video.
          </p>
          <button type="submit" disabled={loading || (!url.trim() && !topic.trim())}>
            {loading ? "Planning this week..." : `Generate ${shortsCount} Shorts + long + comparison`}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>

      {videos.length > 0 && selected && (
        <section className="results">
          <div className="resultHeading">
            <div>
              <p className="eyebrow">WEEKLY VIDEO PLAN · {videos.length} VIDEOS</p>
              <h2>{selected.title}</h2>
            </div>
            <button className="exportButton" onClick={exportVideo} disabled={recording}>
              {recording ? "Creating voiceover and rendering..." : "Export selected with voiceover"}
            </button>
          </div>

          <div className="weeklyGrid">
            <nav className="videoList" aria-label="Weekly videos">
              {videos.map((video) => (
                <button key={video.id} className={video.id === selected.id ? "videoChoice active" : "videoChoice"} onClick={() => setSelectedId(video.id)}>
                  <span>{video.day} · {label(video)}</span>
                  <strong>{video.title}</strong>
                </button>
              ))}
            </nav>

            <div className="videoWorkspace">
              <div className={`preview ${selected.kind === "short" ? "short" : "wide"}`}>
                {selected.scenes[0]?.visual?.url && (
                  // External source imagery is selected from article/research results.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={selected.scenes[0].visual.url} alt={`Relevant visual from ${selected.scenes[0].visual.source}`} />
                )}
                <div className="previewOverlay">
                  <span>{label(selected).toUpperCase()} · {selected.day.toUpperCase()}</span>
                  <h3>{selected.scenes[0]?.headline}</h3>
                  <p>{selected.scenes[0]?.caption}</p>
                </div>
              </div>

              <div className="videoDetails">
                <div className="detailActions">
                  <button className="secondary" onClick={previewVoice}>{speaking ? "Stop voice preview" : "Free voice preview"}</button>
                </div>
                <h3>Scenes and narration</h3>
                <div className="scenes">
                  {selected.scenes.map((scene, index) => (
                    <article key={`${scene.headline}-${index}`}>
                      <span>{String(index + 1).padStart(2, "0")} · {scene.durationSeconds}s</span>
                      <h4>{scene.headline}</h4>
                      {scene.visual && <p className="imageCredit">Relevant image: {scene.visual.source}</p>}
                      <p>{scene.narration}</p>
                    </article>
                  ))}
                </div>
                <h3>YouTube details</h3>
                <dl>
                  <dt>Description</dt><dd>{selected.description}</dd>
                  <dt>Tags</dt><dd>{selected.tags.join(", ")}</dd>
                  <dt>Thumbnail</dt><dd>{selected.thumbnailText}</dd>
                </dl>
              </div>
            </div>
          </div>
        </section>
      )}
      <canvas className="renderCanvas" ref={canvasRef} />
    </main>
  );
}
