import { NextRequest, NextResponse } from "next/server";
import { DocumentService } from "@/services/document";
import { auth } from "@/auth";
import prisma from "@/services/db";
import { EntityType, DocumentType } from "@prisma/client";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const key = searchParams.get("key");
    if (!key) {
      return new NextResponse("Missing key parameter", { status: 400 });
    }

    // 1. Authenticate user, or allow public access only for active asset photos (used by /scan/[id])
    const session = await auth();
    if (!session) {
      const isActiveAssetPhoto =
        key.startsWith("assets/") &&
        (Boolean(
          await prisma.document.findFirst({
            where: {
              objectKey: key,
              entityType: EntityType.ASSET,
              documentType: DocumentType.PHOTO,
              archivedAt: null,
            },
            select: { id: true },
          })
        ) ||
          Boolean(
            await prisma.asset.findFirst({
              where: { fotoUtama: key },
              select: { id: true },
            })
          ));

      if (!isActiveAssetPhoto) {
        return new NextResponse("Unauthorized", { status: 401 });
      }
    }

    // 2. Get the file from R2
    const { buffer, contentType } = await DocumentService.getFileFromR2(key);

    // 4. Return as Response with appropriate headers
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (error: any) {
    console.error("Error serving document:", error);
    return new NextResponse("File not found or access denied", { status: 404 });
  }
}
