import { NextResponse } from "next/server";
import { auth } from "@/auth";

const GEMINI_PROMPT = `Anda adalah sistem pembaca label/stiker kode aset Barang Milik Daerah (BMD).
Tugas Anda: baca gambar ini dan fokus mengekstrak:
1. Kode Aset / Kode Barang berawalan "1.3." — bisa berupa:
   a) Teks bertitik biasa, contoh: "1.3.2.5.1.3.2" atau "1.3.02.05.01.03.002".
   b) Angka di dalam KOTAK-KOTAK KOLOM (tabel grid) di mana kotak pertama berisi "1", kotak kedua berisi "3", lalu kotak-kotak berikutnya berisi angka kode (contoh: [1] [3] [02] [05] [01] [03] [002]). Gabungkan angka-angka dalam kotak kolom tersebut dengan tanda titik (.) menjadi "1.3.02.05.01.03.002".
2. Nomor Register / No. Reg — bisa tertulis "No. Reg", "Reg.", "No. Register", atau berada di kotak kolom khusus register (biasanya 1-6 digit angka seperti "0001", "1002", "12").

PENTING:
- Utamakan membaca kode berawalan 1.3.x.x.x (baik bertitik maupun di dalam kotak kolom) DAN No. Reg-nya, walaupun gambar agak miring, terbalik, atau kurang terang.
- Jika kode 1.3.x.x.x dan No. Reg sama-sama terbaca, WAJIB gabungkan keduanya dengan tanda titik (.) di field "bestQuery" (contoh: "1.3.02.05.01.03.002.0001").
- Kembalikan HANYA JSON valid dengan struktur persis berikut:
{
  "assetCodes": ["1.3.x.x.x..."],
  "registerNumbers": ["0001"],
  "bestQuery": "1.3.x.x.x.0001",
  "rawText": "teks relevan yang terbaca pada label"
}
Jika tidak ada kode 1.3.x.x.x atau No. Reg yang terbaca, kembalikan array kosong dan bestQuery "".`;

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

    let parsed: { assetCodes?: string[]; registerNumbers?: string[]; bestQuery?: string; rawText?: string } = {};
    try {
      const cleanedJson = rawContent
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      parsed = JSON.parse(cleanedJson);
    } catch {
      parsed = { assetCodes: [], registerNumbers: [], bestQuery: "", rawText: rawContent };
    }

    return NextResponse.json({
      available: true,
      assetCodes: Array.isArray(parsed.assetCodes) ? parsed.assetCodes.map(String) : [],
      registerNumbers: Array.isArray(parsed.registerNumbers) ? parsed.registerNumbers.map(String) : [],
      bestQuery: typeof parsed.bestQuery === "string" ? parsed.bestQuery.trim() : "",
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
