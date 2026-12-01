import { NextResponse } from "next/server";
import { auth } from "@/auth";

const GEMINI_PROMPT = `Anda adalah sistem pembaca label/stiker kode aset Barang Milik Daerah (BMD).
Tugas Anda: baca gambar ini dan ekstrak semua nomor kode barang / kode aset (contoh format: 1.3.2.5.1.3.2.1001 atau 1.3.02.05.01.03.002.0001 atau kode inventaris bertitik/strip) serta nomor register (angka 3-6 digit) yang tercetak pada stiker, label, atau bodi barang.
Utamakan membaca nomor kode asetnya walaupun gambar agak miring atau kurang terang.
Kembalikan HANYA JSON valid dengan struktur persis berikut:
{
  "assetCodes": ["..."],
  "registerNumbers": ["..."],
  "rawText": "semua teks relevan yang terbaca pada label"
}
Jika tidak ada kode yang terbaca, kembalikan array kosong.`;

async function callGeminiVision(apiKey: string, model: string, imageBase64: string, mimeType: string) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: GEMINI_PROMPT },
            {
              inline_data: {
                mime_type: mimeType || "image/jpeg",
                data: imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    }),
  });
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { available: false, error: "GEMINI_API_KEY belum dikonfigurasi." },
        { status: 200 }
      );
    }

    const body = await req.json();
    const imageBase64 = typeof body?.imageBase64 === "string" ? body.imageBase64 : "";
    const mimeType = typeof body?.mimeType === "string" ? body.mimeType : "image/jpeg";

    if (!imageBase64) {
      return NextResponse.json({ error: "Gambar tidak ditemukan." }, { status: 400 });
    }

    let response = await callGeminiVision(apiKey, "gemini-2.5-flash", imageBase64, mimeType);
    if (response.status === 404) {
      response = await callGeminiVision(apiKey, "gemini-2.0-flash", imageBase64, mimeType);
    }

    if (!response.ok) {
      const errText = await response.text();
      console.error("Gemini API error:", response.status, errText);
      return NextResponse.json(
        {
          available: false,
          error: `Gemini API gagal (${response.status}).`,
        },
        { status: 200 }
      );
    }

    const data = await response.json();
    const rawContent = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

    let parsed: { assetCodes?: string[]; registerNumbers?: string[]; rawText?: string } = {};
    try {
      const cleanedJson = rawContent
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      parsed = JSON.parse(cleanedJson);
    } catch {
      parsed = { assetCodes: [], registerNumbers: [], rawText: rawContent };
    }

    return NextResponse.json({
      available: true,
      assetCodes: Array.isArray(parsed.assetCodes) ? parsed.assetCodes.map(String) : [],
      registerNumbers: Array.isArray(parsed.registerNumbers) ? parsed.registerNumbers.map(String) : [],
      rawText: typeof parsed.rawText === "string" ? parsed.rawText : "",
    });
  } catch (error: any) {
    console.error("Error in /api/assets/detect-code:", error);
    return NextResponse.json(
      { available: false, error: error?.message || "Gagal memproses gambar dengan Gemini AI." },
      { status: 200 }
    );
  }
}
