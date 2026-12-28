import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function isPublicAddress(address: string, version: number) {
  if (version === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 2 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }

  const firstGroup = Number.parseInt(address.split(":")[0] || "0", 16);
  return (firstGroup & 0xe000) === 0x2000 && !address.toLowerCase().startsWith("2001:db8:");
}

async function validateImageUrl(url: URL) {
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Only public HTTPS image URLs are allowed.");
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("Private image hosts are not allowed.");
  }

  const version = isIP(hostname);
  const addresses = version
    ? [{ address: hostname, family: version }]
    : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address, family }) => !isPublicAddress(address, family))) {
    throw new Error("Private image hosts are not allowed.");
  }
  return addresses;
}

async function fetchImage(url: URL) {
  const [address] = await validateImageUrl(url);
  return new Promise<Response>((resolve, reject) => {
    const request = httpsRequest(url, {
      headers: { "User-Agent": "LuxeDaily/1.0 image-fetch" },
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      signal: AbortSignal.timeout(10_000),
    }, (response) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      resolve(new Response(Readable.toWeb(response) as ReadableStream, {
        status: response.statusCode || 502,
        headers,
      }));
    });
    request.setTimeout(10_000, () => request.destroy(new Error("Image source timed out.")));
    request.on("error", reject);
    request.end();
  });
}

export async function GET(request: Request) {
  try {
    const requestedUrl = new URL(request.url).searchParams.get("url");
    if (!requestedUrl) return NextResponse.json({ error: "Image URL is required." }, { status: 400 });

    let target = new URL(requestedUrl);
    let response: Response | undefined;
    for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
      response = await fetchImage(target);

      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirectCount === 3) {
        return NextResponse.json({ error: "Image source redirected too many times." }, { status: 502 });
      }
      target = new URL(location, target);
    }

    if (!response?.ok || !response.body) {
      return NextResponse.json({ error: "Image source could not be loaded." }, { status: 502 });
    }

    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!contentType || !ALLOWED_IMAGE_TYPES.has(contentType)) {
      await response.body.cancel();
      return NextResponse.json({ error: "Image source returned an unsupported image format." }, { status: 415 });
    }

    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > MAX_IMAGE_BYTES) {
      await response.body.cancel();
      return NextResponse.json({ error: "Image source is too large." }, { status: 413 });
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_IMAGE_BYTES) {
        await reader.cancel();
        return NextResponse.json({ error: "Image source is too large." }, { status: 413 });
      }
      chunks.push(value);
    }

    const imageBytes = Buffer.concat(chunks);
    return new Response(new Uint8Array(imageBytes), {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(totalBytes),
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load image.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
