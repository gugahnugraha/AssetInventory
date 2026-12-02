"use client";

export interface DetectionResult {
  rawOcrText: string;
  ocrCandidates: string[];
  bestQuery: string;
  qrAssetId: string | null;
  qrRawText: string | null;
  source?: "gemini" | "tesseract" | "qr";
}

export interface AssetMatchCandidate {
  asset: any;
  score: number;
  reason: string;
  matchedCode: string;
}

/**
 * Normalize a dotted asset code by stripping leading zeros per segment
 * e.g. "1.3.02.05.01.03.002.0001" -> "1.3.2.5.1.3.2.1"
 */
export function normalizeAssetCodeSegments(code: string): string {
  return code
    .trim()
    .split(".")
    .filter(Boolean)
    .map((seg) => {
      const n = parseInt(seg, 10);
      return isNaN(n) ? seg.toLowerCase() : String(n);
    })
    .join(".");
}

/**
 * Fix common OCR character confusions inside numeric/dotted code tokens.
 */
function sanitizeCodeToken(token: string): string {
  return token
    .replace(/[OoQq]/g, "0")
    .replace(/[Il|!]/g, "1")
    .replace(/[Zz]/g, "2")
    .replace(/[Ss]/g, "5")
    .replace(/[Bb]/g, "8")
    .replace(/[,:;_/\\\s-]+/g, ".")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+|\.+$/g, "");
}

/**
 * Extract candidate asset codes and register numbers from raw OCR text.
 */
export function extractCandidateCodes(rawText: string): string[] {
  if (!rawText) return [];
  const candidates = new Set<string>();

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Match sequences of digits/ambiguous chars separated by dots, hyphens, commas, or spaces
    const dottedMatches = line.match(/[0-9OoIl|SsBbZz]{1,6}(?:[\s.,:/_-]+[0-9OoIl|SsBbZz]{1,6}){2,}/g);
    if (dottedMatches) {
      for (const m of dottedMatches) {
        const cleaned = sanitizeCodeToken(m);
        const segs = cleaned.split(".").filter((s) => /^\d+$/.test(s));
        if (segs.length >= 3) {
          candidates.add(segs.join("."));
        }
      }
    }

    // Also extract standalone 4+ digit numbers (e.g. nomor register)
    const numMatches = line.match(/\b[0-9OoIl]{4,10}\b/g);
    if (numMatches) {
      for (const m of numMatches) {
        const cleaned = sanitizeCodeToken(m).replace(/\./g, "");
        if (/^\d{4,10}$/.test(cleaned)) {
          candidates.add(cleaned);
        }
      }
    }
  }

  // Sort 1.3.* codes first, then longer (more specific) codes
  return Array.from(candidates).sort((a, b) => {
    const aIs13 = a.startsWith("1.3.") ? 1 : 0;
    const bIs13 = b.startsWith("1.3.") ? 1 : 0;
    if (aIs13 !== bIs13) return bIs13 - aIs13;
    return b.length - a.length;
  });
}

/**
 * Load a File into an HTMLImageElement and draw it onto a scaled canvas.
 */
async function fileToCanvas(file: File, maxDim = 1600): Promise<HTMLCanvasElement> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Gagal memuat gambar."));
      image.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak didukung browser.");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Build a grayscale + high-contrast canvas copy for better OCR accuracy on stickers.
 */
function buildOcrCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;

  ctx.filter = "grayscale(100%) contrast(145%)";
  ctx.drawImage(source, 0, 0);
  ctx.filter = "none";
  return canvas;
}

/**
 * Rotate an image File clockwise by `degrees` (default 90) and return a new JPEG File.
 */
export async function rotateImageFile(file: File, degrees = 90): Promise<File> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Gagal memuat gambar untuk diputar."));
      image.src = objectUrl;
    });

    const rad = ((degrees % 360) * Math.PI) / 180;
    const swapDims = Math.abs(degrees % 180) === 90;
    const width = swapDims ? img.height : img.width;
    const height = swapDims ? img.width : img.height;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak didukung browser.");

    ctx.translate(width / 2, height / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
    if (!blob) throw new Error("Gagal memproses rotasi gambar.");

    const baseName = file.name.replace(/\.[^.]+$/, "") || "rotated-asset";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Read asset code text via Gemini Vision AI (priority 1), fallback to Tesseract OCR,
 * and QR code via jsQR (priority 2 fallback).
 */
export async function detectAssetCodeFromImage(
  file: File,
  onProgress?: (percent: number) => void
): Promise<DetectionResult> {
  const baseCanvas = await fileToCanvas(file, 1600);

  let rawOcrText = "";
  let ocrCandidates: string[] = [];
  let bestQuery = "";
  let source: "gemini" | "tesseract" | "qr" = "gemini";

  // 1. Priority 1A: Gemini Vision API
  let geminiSucceeded = false;
  try {
    if (onProgress) onProgress(25);
    const dataUrl = baseCanvas.toDataURL("image/jpeg", 0.85);
    const imageBase64 = dataUrl.split(",")[1] || "";

    if (imageBase64) {
      if (onProgress) onProgress(50);
      const res = await fetch("/api/assets/detect-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64, mimeType: "image/jpeg" }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json?.available) {
          geminiSucceeded = true;
          source = "gemini";
          rawOcrText = json.rawText || "";

          const assetCodes: string[] = (json.assetCodes || [])
            .map((c: any) => String(c).trim().replace(/\s+/g, "."))
            .filter(Boolean);
          const regNums: string[] = (json.registerNumbers || [])
            .map((r: any) => String(r).trim().replace(/\D/g, ""))
            .filter((r: string) => r.length >= 1);

          // Also extract No. Reg from rawText if Gemini only put it in rawText
          if (regNums.length === 0 && rawOcrText) {
            const regMatch = rawOcrText.match(/(?:no\.?\s*reg(?:ister)?|reg(?:ister)?)\s*[:.\-#]?\s*(\d{1,6})/i);
            if (regMatch?.[1]) {
              regNums.push(regMatch[1]);
            }
          }

          const combined = new Set<string>([...assetCodes, ...regNums]);
          for (const extracted of extractCandidateCodes(rawOcrText)) {
            combined.add(extracted);
          }

          ocrCandidates = Array.from(combined).sort((a, b) => {
            const aIs13 = a.startsWith("1.3.") ? 1 : 0;
            const bIs13 = b.startsWith("1.3.") ? 1 : 0;
            if (aIs13 !== bIs13) return bIs13 - aIs13;
            return b.length - a.length;
          });

          const primaryCode = assetCodes.find((c) => c.startsWith("1.3.")) || assetCodes[0] || ocrCandidates.find((c) => c.startsWith("1.3.")) || "";
          const primaryReg = regNums[0] || "";
          const rawBest = typeof json.bestQuery === "string" ? json.bestQuery.trim().replace(/\s+/g, ".") : "";

          if (primaryCode && primaryReg) {
            const codeSegments = primaryCode.split(".").filter(Boolean);
            const lastSeg = codeSegments[codeSegments.length - 1] || "";
            const lastInt = parseInt(lastSeg, 10);
            const regInt = parseInt(primaryReg, 10);
            const alreadyHasReg = codeSegments.length >= 8 && !isNaN(lastInt) && !isNaN(regInt) && lastInt === regInt;
            bestQuery = alreadyHasReg ? primaryCode : `${primaryCode}.${primaryReg}`;
          } else if (rawBest) {
            bestQuery = rawBest;
          } else {
            bestQuery = primaryCode || primaryReg || ocrCandidates[0] || "";
          }

          if (onProgress) onProgress(90);
        }
      }
    }
  } catch (err) {
    console.warn("Gemini Vision detection failed, falling back to local OCR:", err);
  }

  // 1B. Fallback to local Tesseract OCR if Gemini API is unavailable
  if (!geminiSucceeded) {
    source = "tesseract";
    const ocrCanvas = buildOcrCanvas(baseCanvas);
    try {
      const Tesseract = await import("tesseract.js");
      const result = await Tesseract.recognize(ocrCanvas, "eng", {
        logger: (m: any) => {
          if (m.status === "recognizing text" && typeof m.progress === "number" && onProgress) {
            onProgress(Math.round(m.progress * 100));
          }
        },
      });
      rawOcrText = result?.data?.text || "";
      ocrCandidates = extractCandidateCodes(rawOcrText);
      bestQuery = ocrCandidates.find((c) => c.startsWith("1.3.")) || ocrCandidates[0] || "";
    } catch (err) {
      console.warn("OCR recognition failed, continuing to QR fallback:", err);
    }
  }

  // 2. Priority 2: QR code fallback
  let qrAssetId: string | null = null;
  let qrRawText: string | null = null;

  try {
    const ctx = baseCanvas.getContext("2d");
    if (ctx) {
      const imageData = ctx.getImageData(0, 0, baseCanvas.width, baseCanvas.height);
      const jsQR = (await import("jsqr")).default;
      const qrResult = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "attemptBoth",
      });
      if (qrResult?.data) {
        qrRawText = qrResult.data.trim();
        const scanMatch = qrRawText.match(/\/scan\/([a-zA-Z0-9-]+)/);
        if (scanMatch) {
          qrAssetId = scanMatch[1];
        }
      }
    }
  } catch (err) {
    console.warn("QR scan failed:", err);
  }

  if (onProgress) onProgress(100);

  return {
    rawOcrText,
    ocrCandidates,
    bestQuery,
    qrAssetId,
    qrRawText,
    source,
  };
}

/**
 * Match detected OCR codes (prioritized) and QR fallback against loaded assets.
 */
export function matchAssetsByDetection(
  assets: any[],
  detection: DetectionResult | null,
  manualQuery?: string
): AssetMatchCandidate[] {
  const results = new Map<string, AssetMatchCandidate>();

  const upsert = (asset: any, score: number, reason: string, matchedCode: string) => {
    const existing = results.get(asset.id);
    if (!existing || score > existing.score) {
      results.set(asset.id, { asset, score, reason, matchedCode });
    }
  };

  // Manual / auto-populated searchbar query mode (supports "1.3.x.x.x" + "no.reg")
  const trimmedManual = manualQuery?.trim() || "";
  if (trimmedManual) {
    const tokens = trimmedManual.split(/\s+/).filter(Boolean);
    const codeToken = tokens.find((t) => t.includes(".")) || trimmedManual;
    const regToken = tokens.length > 1 ? tokens.find((t) => /^\d{1,6}$/.test(t)) || "" : "";

    const qLower = trimmedManual.toLowerCase();
    const qNorm = normalizeAssetCodeSegments(codeToken);
    const qDigits = (regToken || trimmedManual).replace(/\D/g, "");

    for (const asset of assets) {
      const kode = String(asset.kodeLengkap || "");
      const kodeNorm = normalizeAssetCodeSegments(kode);
      const reg = String(asset.nomorRegister || "");
      const regPadded = reg.padStart(4, "0");

      const codeExact = kode.toLowerCase() === qLower || (qNorm && kodeNorm === qNorm);
      const codePartial = kode.toLowerCase().includes(codeToken.toLowerCase()) || (qNorm && kodeNorm.includes(qNorm));
      const regExact = Boolean(
        regToken
          ? reg === String(parseInt(regToken, 10)) || regPadded === regToken
          : qDigits && qDigits.length >= 3 && (reg === String(parseInt(qDigits, 10)) || regPadded === qDigits)
      );

      if (codeExact || (codePartial && regToken && regExact)) {
        upsert(asset, 100, "Cocok Persis Kode & No. Reg", kode);
      } else if (codePartial) {
        upsert(asset, 85, "Cocok Kode Aset (1.3...)", kode);
      } else if (regExact) {
        upsert(asset, 70, "Cocok Nomor Register", regPadded);
      } else if (
        String(asset.namaAset || "").toLowerCase().includes(qLower) ||
        String(asset.merkType || "").toLowerCase().includes(qLower)
      ) {
        upsert(asset, 60, "Cocok Nama / Merk Aset", asset.namaAset);
      }
    }

    return Array.from(results.values()).sort((a, b) => b.score - a.score).slice(0, 15);
  }

  if (!detection) return [];

  // Priority 1: OCR Code Matching
  for (const candidate of detection.ocrCandidates) {
    const candNorm = normalizeAssetCodeSegments(candidate);
    const isDotted = candidate.includes(".");

    for (const asset of assets) {
      const kode = String(asset.kodeLengkap || "");
      const kodeNorm = normalizeAssetCodeSegments(kode);
      const reg = String(asset.nomorRegister || "");
      const regPadded = reg.padStart(4, "0");

      if (isDotted) {
        if (kode === candidate || kodeNorm === candNorm) {
          upsert(asset, 100, "Cocok Persis Kode Aset (OCR)", candidate);
        } else if (candNorm.length >= 6 && (kodeNorm.includes(candNorm) || candNorm.includes(kodeNorm))) {
          upsert(asset, 82, "Cocok Sebagian Kode Aset (OCR)", candidate);
        }
      } else {
        const candInt = String(parseInt(candidate, 10));
        if (reg === candInt || regPadded === candidate) {
          upsert(asset, 58, "Cocok Nomor Register (OCR)", candidate);
        }
      }
    }
  }

  // Priority 2: QR Code Fallback
  if (detection.qrAssetId) {
    const qrAsset = assets.find((a) => a.id === detection.qrAssetId);
    if (qrAsset) {
      const hasHighOcrMatch = Array.from(results.values()).some((r) => r.score >= 80);
      upsert(
        qrAsset,
        hasHighOcrMatch ? 75 : 95,
        "Cocok via QR Code",
        qrAsset.kodeLengkap
      );
    }
  } else if (detection.qrRawText) {
    const qrNorm = normalizeAssetCodeSegments(detection.qrRawText);
    for (const asset of assets) {
      const kode = String(asset.kodeLengkap || "");
      if (kode === detection.qrRawText || (qrNorm && normalizeAssetCodeSegments(kode) === qrNorm)) {
        const hasHighOcrMatch = Array.from(results.values()).some((r) => r.score >= 80);
        upsert(asset, hasHighOcrMatch ? 75 : 92, "Cocok via QR Code", kode);
      }
    }
  }

  return Array.from(results.values()).sort((a, b) => b.score - a.score).slice(0, 10);
}
