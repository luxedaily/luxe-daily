"use client";

import { FormEvent, useRef, useState } from "react";

type VideoScene = {
  durationSeconds: number;
  headline: string;
  caption: string;
  narration: string;
  visual: { url: string; source: string } | null;
  price: VideoPrice | null;
};

type VideoImage = { url: string; source: string };

type VideoPrice = {
  item: string;
  amount: string;
  market: string;
  sourceTitle: string;
  sourceUrl: string;
  sourcePublishedDate: string | null;
  checkedAt: string;
};

type VideoPlan = {
  day: string;
  kind: "short" | "long" | "comparison";
  title: string;
  description: string;
  tags: string[];
  thumbnailText: string;
  prices: VideoPrice[];
  scenes: VideoScene[];
  imageSources: VideoImage[];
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

function splitSubtitles(text: string) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line: string[] = [];
  for (const word of words) {
    line.push(word);
    if (line.length >= 7 || /[.!?]$/.test(word)) {
      lines.push(line.join(" "));
      line = [];
    }
  }
  if (line.length) lines.push(line.join(" "));
  return lines.length ? lines : [text];
}

function proxiedImageUrl(url: string) {
  return `/api/image?url=${encodeURIComponent(url)}`;
}

function loadImage(url: string) {
  return fetch(url).then(async (response) => {
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(
        typeof body?.error === "string"
          ? body.error
          : `Image request failed (${response.status}).`
      );
    }
    return URL.createObjectURL(await response.blob());
  }).then((objectUrl) => new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("The proxy returned data that the browser could not decode as an image."));
    };
    image.src = objectUrl;
  }));
}

export default function Home() {
  const [url, setUrl] = useState("");
  const [topic, setTopic] = useState("");
  const [comparisonLeft, setComparisonLeft] = useState("");
  const [comparisonRight, setComparisonRight] = useState("");
  const [selection, setSelection] = useState("short:Monday");
  const [video, setVideo] = useState<VideoPlan | null>(null);
  const [previewImageIndex, setPreviewImageIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [kind, day] = selection.split(":");
  const isComparison = kind === "comparison";
  const canGenerate = Boolean(
    url.trim() ||
    topic.trim() ||
    (isComparison && comparisonLeft.trim() && comparisonRight.trim())
  );
  const selectionLabel = kind === "short"
    ? "Short video"
    : kind === "long" ? "Weekly long video" : "Weekly comparison";
  const previewImages = video
    ? [...new Map([
        ...(video.scenes[0]?.visual ? [video.scenes[0].visual] : []),
        ...video.imageSources,
      ].map((image) => [image.url, image])).values()]
    : [];

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!canGenerate) {
      setError(isComparison
        ? "Add both comparison items, or enter a topic or article URL."
        : "Enter a topic or article URL before generating.");
      return;
    }
    if (
      isComparison &&
      comparisonLeft.trim().toLowerCase() === comparisonRight.trim().toLowerCase()
    ) {
      setError("Choose two different comparison items.");
      return;
    }
    setLoading(true);
    setError("");
    setVideo(null);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          topic: topic.trim(),
          kind,
          day,
          comparisonLeft: isComparison ? comparisonLeft.trim() : "",
          comparisonRight: isComparison ? comparisonRight.trim() : "",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not generate the video.");
      setPreviewImageIndex(0);
      setVideo(data.video);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not generate the video.");
    } finally {
      setLoading(false);
    }
  }

  function previewVoice() {
    if (!video) return;
    window.speechSynthesis.cancel();
    if (speaking) {
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(video.scenes.map((scene) => scene.narration).join(" "));
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function exportVideo() {
    if (!video || !canvasRef.current || recording) return;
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
        body: JSON.stringify({ text: video.scenes.map((scene) => scene.narration).join("\n\n") }),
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

      canvas.width = video.kind === "short" ? 720 : 1280;
      canvas.height = video.kind === "short" ? 1280 : 720;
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
        link.download = `${video.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.webm`;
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

      const imageUrls = [...new Set([
        ...video.scenes.map((scene) => scene.visual?.url),
        ...video.imageSources.map((image) => image.url),
      ].filter((imageUrl): imageUrl is string => Boolean(imageUrl)))].slice(0, 8);
      const imageResults = await Promise.all(imageUrls.map(async (imageUrl) => {
        try {
          return { url: imageUrl, image: await loadImage(proxiedImageUrl(imageUrl)) };
        } catch (caught) {
          return {
            url: imageUrl,
            error: caught instanceof Error ? caught.message : "Unknown image-loading error.",
          };
        }
      }));
      const loadedImages = imageResults.filter(
        (entry): entry is { url: string; image: HTMLImageElement } => "image" in entry
      ).map(({ url, image }) => [url, image] as const);
      if (loadedImages.length === 0) {
        const reason = imageResults[0] && "error" in imageResults[0]
          ? imageResults[0].error
          : "No usable image URLs were returned.";
        throw new Error(`No researched images could be loaded: ${reason} Try a topic with specific products.`);
      }
      const loadedImageByUrl = new Map(loadedImages);
      const sceneImages = video.scenes.map((scene, index) =>
        (scene.visual?.url ? loadedImageByUrl.get(scene.visual.url) : undefined) ??
        loadedImages[index % loadedImages.length][1]
      );
      const totalWeight = video.scenes.reduce((sum, scene) => sum + Math.max(scene.narration.length, 1), 0);
      const durations = video.scenes.map((scene) => audioBuffer.duration * Math.max(scene.narration.length, 1) / totalWeight);
      const totalFrames = durations.reduce((sum, duration) => sum + Math.ceil(duration * 30), 0);
      let elapsedFrames = 0;
      const backdrops = [
        ["#123c62", "#7b3b74", "#d48345"],
        ["#07565d", "#24558a", "#d0a247"],
        ["#4a2d70", "#a54262", "#dc8b54"],
        ["#154b48", "#3f667d", "#ba7449"],
      ];

      recorder.start();
      source.start();
      for (let index = 0; index < video.scenes.length; index++) {
        const scene = video.scenes[index];
        const image = sceneImages[index];
        const priceCheckedDate = scene.price ? new Date(scene.price.checkedAt).toLocaleDateString() : "";
        const subtitleLines = splitSubtitles(scene.narration);
        const frameCount = Math.max(1, Math.ceil(durations[index] * 30));
        for (let frame = 0; frame < frameCount; frame++) {
          const progress = frame / frameCount;
          const colors = backdrops[index % backdrops.length];
          const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
          gradient.addColorStop(0, colors[0]);
          gradient.addColorStop(0.55, colors[1]);
          gradient.addColorStop(1, colors[2]);
          context.fillStyle = gradient;
          context.fillRect(0, 0, canvas.width, canvas.height);

          if (image) {
            const scale = Math.max(canvas.width / image.width, canvas.height / image.height) * (1 + progress * 0.075);
            const width = image.width * scale;
            const height = image.height * scale;
            try {
              const pan = Math.sin(progress * Math.PI) * canvas.width * 0.025;
              context.drawImage(image, (canvas.width - width) / 2 + pan, (canvas.height - height) / 2, width, height);
            } catch {
              // Some remote image hosts block canvas use; retain the text-only background.
            }
          } else {
            const glow = context.createRadialGradient(
              canvas.width * (0.25 + progress * 0.15), canvas.height * 0.28, 4,
              canvas.width * 0.3, canvas.height * 0.3, canvas.width * 0.8
            );
            glow.addColorStop(0, "rgba(201, 154, 98, 0.25)");
            glow.addColorStop(1, "rgba(201, 154, 98, 0)");
            context.fillStyle = glow;
            context.fillRect(0, 0, canvas.width, canvas.height);
          }

          const shade = context.createLinearGradient(0, 0, 0, canvas.height);
          shade.addColorStop(0, "rgba(5, 8, 14, 0.18)");
          shade.addColorStop(0.44, "rgba(5, 8, 14, 0.12)");
          shade.addColorStop(1, "rgba(5, 8, 14, 0.84)");
          context.fillStyle = shade;
          context.fillRect(0, 0, canvas.width, canvas.height);

          context.textAlign = "left";
          context.fillStyle = "#d9b477";
          context.font = "700 20px Arial";
          context.fillText("LUXE DAILY", canvas.width * 0.09, canvas.height * 0.09);
          context.fillStyle = "rgba(255,255,255,0.78)";
          context.font = "16px Arial";
          context.fillText(`SCENE ${String(index + 1).padStart(2, "0")} / ${String(video.scenes.length).padStart(2, "0")}`, canvas.width * 0.09, canvas.height * 0.125);
          context.fillStyle = "rgba(217,180,119,0.75)";
          context.fillRect(canvas.width * 0.09, canvas.height * 0.16, canvas.width * 0.14, 3);

          context.globalAlpha = Math.min(1, 0.45 + progress * 2.5);
          context.fillStyle = "#e1bd80";
          context.textAlign = "center";
          context.shadowColor = "rgba(0,0,0,0.55)";
          context.shadowBlur = 18;
          context.font = `700 ${video.kind === "short" ? 58 : 76}px Georgia`;
          wrapText(context, scene.headline, canvas.width / 2, canvas.height * 0.38, canvas.width * 0.82, video.kind === "short" ? 68 : 84);
          context.shadowBlur = 0;
          context.fillStyle = "#fffaf1";
          context.font = `500 ${video.kind === "short" ? 29 : 36}px Arial`;
          wrapText(context, scene.caption, canvas.width / 2, canvas.height * 0.54, canvas.width * 0.78, video.kind === "short" ? 40 : 50);
          context.globalAlpha = 1;

          if (scene.price) {
            const cardX = canvas.width * 0.08;
            const cardY = canvas.height * 0.68;
            const cardWidth = canvas.width * 0.84;
            const cardHeight = canvas.height * 0.11;
            context.fillStyle = "rgba(9, 13, 20, 0.82)";
            context.fillRect(cardX, cardY, cardWidth, cardHeight);
            context.fillStyle = "#d9b477";
            context.fillRect(cardX, cardY, 5, cardHeight);
            context.textAlign = "left";
            context.fillStyle = "#fffaf1";
            context.font = `700 ${video.kind === "short" ? 23 : 28}px Arial`;
            context.fillText(`${scene.price.item}: ${scene.price.amount}`, cardX + 18, cardY + cardHeight * 0.42, cardWidth - 36);
            context.fillStyle = "rgba(255,250,241,0.75)";
            context.font = "15px Arial";
            context.fillText(`${scene.price.market}  ·  checked ${priceCheckedDate}`, cardX + 18, cardY + cardHeight * 0.78, cardWidth - 36);
          }

          const subtitleIndex = Math.min(
            subtitleLines.length - 1,
            Math.floor(progress * subtitleLines.length)
          );
          const subtitleY = canvas.height * 0.85;
          context.fillStyle = "rgba(7, 10, 16, 0.82)";
          context.fillRect(canvas.width * 0.07, subtitleY - canvas.height * 0.035, canvas.width * 0.86, canvas.height * 0.075);
          context.fillStyle = "#fff";
          context.textAlign = "center";
          context.font = `700 ${video.kind === "short" ? 27 : 33}px Arial`;
          context.fillText(subtitleLines[subtitleIndex], canvas.width / 2, subtitleY + canvas.height * 0.01, canvas.width * 0.8);

          if (scene.visual?.source || scene.price?.sourceTitle) {
            context.fillStyle = "rgba(255, 255, 255, 0.75)";
            context.textAlign = "center";
            context.font = "14px Arial";
            const credits = [
              scene.price?.sourceTitle ? `Price source: ${scene.price.sourceTitle}` : "",
              scene.visual?.source ? `Image: ${scene.visual.source}` : "",
            ].filter(Boolean).join("  ·  ");
            context.fillText(credits, canvas.width / 2, canvas.height * 0.92, canvas.width * 0.84);
          }
          context.fillStyle = "rgba(255,255,255,0.18)";
          context.fillRect(canvas.width * 0.09, canvas.height * 0.96, canvas.width * 0.82, 4);
          context.fillStyle = "#caa66a";
          context.fillRect(canvas.width * 0.09, canvas.height * 0.96, canvas.width * 0.82 * ((elapsedFrames + frame + 1) / totalFrames), 4);
          await new Promise((resolve) => window.setTimeout(resolve, 1000 / 30));
        }
        elapsedFrames += frameCount;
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

  return (
    <main>
      <header className="topbar">
        <div className="brand">LUXE DAILY</div>
        <a href="#studio">Create a video</a>
      </header>

      <section className="hero">
        <p className="eyebrow">AI MEDIA STUDIO</p>
        <h1>One story at a time.<br /><em>Your choice.</em></h1>
        <p>Choose today’s Short or pick the weekly long or comparison video. Generate only the video you selected.</p>
      </section>

      <section className="studio" id="studio">
        <form onSubmit={generate}>
          <label>Video to make</label>
          <select value={selection} onChange={(event) => setSelection(event.target.value)}>
            {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((weekday) => (
              <option key={weekday} value={`short:${weekday}`}>{weekday}</option>
            ))}
            <option value="long:Saturday">Weekly long video</option>
            <option value="comparison:Wednesday">Weekly comparison video</option>
          </select>

          <label>Topic</label>
          <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. The future of quiet luxury" />
          <label>Or use an article URL</label>
          <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/article" />

          {isComparison && (
            <div className="comparisonFields">
              <label>Comparison item one</label>
              <input value={comparisonLeft} onChange={(event) => setComparisonLeft(event.target.value)} placeholder="e.g. Rolex Submariner" required />
              <label>Comparison item two</label>
              <input value={comparisonRight} onChange={(event) => setComparisonRight(event.target.value)} placeholder="e.g. Omega Seamaster" required />
            </div>
          )}

          <p className="usageNote">
            Each request creates only this one video. Exa researches topic-based videos; Firecrawl extracts article URLs.
            Gemini voiceover is requested only when you export the video.
          </p>
          <button type="submit" disabled={loading}>
            {loading ? "Creating video..." : "Generate video"}
          </button>
          {!canGenerate && <p className="formHint">Enter a topic or article URL. For a comparison, the two items are enough.</p>}
        </form>
        {error && <p className="error">{error}</p>}
      </section>

      {video && (
        <section className="results">
          <div className="resultHeading">
            <div>
              <p className="eyebrow">{selectionLabel.toUpperCase()} · READY TO EDIT</p>
              <h2>{video.title}</h2>
            </div>
            <button className="exportButton" onClick={exportVideo} disabled={recording}>
              {recording ? "Creating voiceover and rendering..." : "Export selected with voiceover"}
            </button>
          </div>

          <div className="videoWorkspace">
              <div className={`preview ${video.kind === "short" ? "short" : "wide"}`}>
                {previewImages[previewImageIndex] && (
                  // External source imagery is selected from article/research results.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={proxiedImageUrl(previewImages[previewImageIndex].url)}
                    alt={`Relevant visual from ${previewImages[previewImageIndex].source}`}
                    onError={() => setPreviewImageIndex((index) => index + 1)}
                  />
                )}
                <div className="previewOverlay">
                  <span>SCENE 01 / {String(video.scenes.length).padStart(2, "0")}</span>
                  <h3>{video.scenes[0]?.headline}</h3>
                  <p>{video.scenes[0]?.caption}</p>
                  {video.scenes[0]?.price && (
                    <div className="previewPrice">
                      <strong>{video.scenes[0].price.item} · {video.scenes[0].price.amount}</strong>
                      <small>{video.scenes[0].price.market}</small>
                    </div>
                  )}
                </div>
              </div>

              <div className="videoDetails">
                <div className="detailActions">
                  <button className="secondary" onClick={previewVoice}>{speaking ? "Stop voice preview" : "Free voice preview"}</button>
                </div>
                <h3>Scenes and narration</h3>
                <div className="scenes">
                  {video.scenes.map((scene, index) => (
                    <article key={`${scene.headline}-${index}`}>
                      <span>{String(index + 1).padStart(2, "0")} · {scene.durationSeconds}s</span>
                      <h4>{scene.headline}</h4>
                      {scene.visual && <p className="imageCredit">Relevant image: {scene.visual.source}</p>}
                      {scene.price && (
                        <p className="priceCredit">
                          Price cue: {scene.price.item} · {scene.price.amount} ({scene.price.market})
                        </p>
                      )}
                      <p>{scene.narration}</p>
                    </article>
                  ))}
                </div>
                <h3>Current prices from research</h3>
                {video.prices.length > 0 ? (
                  <div className="priceList">
                    {video.prices.map((price, index) => (
                      <article key={`${price.item}-${index}`} className="priceCard">
                        <div>
                          <span>{price.market}</span>
                          <h4>{price.item}</h4>
                        </div>
                        <strong>{price.amount}</strong>
                        <p>
                          Checked {new Date(price.checkedAt).toLocaleDateString()}
                          {price.sourcePublishedDate ? ` · Source dated ${new Date(price.sourcePublishedDate).toLocaleDateString()}` : ""}
                        </p>
                        <a href={price.sourceUrl} target="_blank" rel="noreferrer">{price.sourceTitle}</a>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="noPrice">No dated, verifiable price was found in the research sources, so none was added.</p>
                )}
                <h3>YouTube details</h3>
                <dl>
                  <dt>Description</dt><dd>{video.description}</dd>
                  <dt>Tags</dt><dd>{video.tags.join(", ")}</dd>
                  <dt>Thumbnail</dt><dd>{video.thumbnailText}</dd>
                </dl>
              </div>
          </div>
        </section>
      )}
      <canvas className="renderCanvas" ref={canvasRef} />
    </main>
  );
}
