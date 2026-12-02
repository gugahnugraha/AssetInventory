import prisma from "./db";
import { Kondisi, Prisma, EntityType, DocumentType } from "@prisma/client";
import { createAuditLog } from "./auditLog";
import { DocumentService } from "./document";

export interface AssetFilterInput {
  search?: string;
  kondisi?: string;
  distributionId?: string;
  kibId?: string;
  categoryId?: string;
}

export async function getAllAssets(opdId: string, filters?: AssetFilterInput) {
  try {
    const where: Prisma.AssetWhereInput = { opdId };

    if (filters) {
      const { search, kondisi, distributionId, kibId, categoryId } = filters;

      if (kondisi) {
        where.kondisi = kondisi as Kondisi;
      }

      if (distributionId) {
        where.distributionId = distributionId;
      }

      if (categoryId) {
        where.categoryId = categoryId;
      } else if (kibId) {
        where.category = { kibId };
      }

      if (search) {
        const searchConditions: Prisma.AssetWhereInput[] = [
          { kodeLengkap: { contains: search, mode: "insensitive" } },
          { namaAset: { contains: search, mode: "insensitive" } },
          { merkType: { contains: search, mode: "insensitive" } },
          { category: { nama: { contains: search, mode: "insensitive" } } },
          { category: { kib: { nama: { contains: search, mode: "insensitive" } } } },
          { category: { kib: { kode: { contains: search, mode: "insensitive" } } } },
          { distribution: { nama: { contains: search, mode: "insensitive" } } },
          { holder: { nama: { contains: search, mode: "insensitive" } } },
          {
            attributes: {
              some: {
                OR: [
                  { value: { contains: search, mode: "insensitive" } },
                  { categoryAttribute: { nama: { contains: search, mode: "insensitive" } } }
                ]
              }
            }
          }
        ];

        // Custom logic to handle dotted numeric search (ignore leading zeros)
        const trimmedSearch = search.trim();
        const isDottedNumeric = /^[0-9]+(\.[0-9]+)+$/.test(trimmedSearch);
        
        if (isDottedNumeric) {
          const numParts = trimmedSearch.split('.').map(p => parseInt(p, 10));
          let seq = numParts;
          // Ignore fixed prefix 1.3
          if (seq.length >= 2 && seq[0] === 1 && seq[1] === 3) {
            seq = seq.slice(2);
          }
          if (seq.length > 0) {
            const fields = ['kode1', 'kode2', 'kode3', 'kode4', 'kode5', 'nomorRegister'] as const;
            for (let i = 0; i <= fields.length - seq.length; i++) {
              const condition: any = {};
              for (let j = 0; j < seq.length; j++) {
                condition[fields[i + j]] = seq[j];
              }
              searchConditions.push(condition);
            }
          }
        } else {
          // Single number match across all numeric fields to ignore leading zeros
          const singleNum = parseInt(trimmedSearch, 10);
          if (!isNaN(singleNum) && /^[0-9]+$/.test(trimmedSearch)) {
            searchConditions.push({ kode1: singleNum });
            searchConditions.push({ kode2: singleNum });
            searchConditions.push({ kode3: singleNum });
            searchConditions.push({ kode4: singleNum });
            searchConditions.push({ kode5: singleNum });
            searchConditions.push({ nomorRegister: singleNum });
          }
        }

        // We already pushed nomorRegister in singleNum check, but to keep existing behavior:
        const regNum = parseInt(search);
        if (!isNaN(regNum) && !/^[0-9]+$/.test(trimmedSearch)) {
          searchConditions.push({ nomorRegister: regNum });
        }

        // Map text search to Kondisi enum, but only if the search query is reasonably long to avoid false positives
        const searchLower = trimmedSearch.toLowerCase();
        if (searchLower.length >= 4) {
          if ("normal".includes(searchLower)) searchConditions.push({ kondisi: "NORMAL" });
          if ("rusak ringan".includes(searchLower)) searchConditions.push({ kondisi: "RUSAK_RINGAN" });
          if ("rusak berat".includes(searchLower)) searchConditions.push({ kondisi: "RUSAK_BERAT" });
          if ("hilang".includes(searchLower)) searchConditions.push({ kondisi: "HILANG" });
          if ("dalam perbaikan".includes(searchLower)) searchConditions.push({ kondisi: "DALAM_PERBAIKAN" });
          if ("dipinjam".includes(searchLower)) searchConditions.push({ kondisi: "DIPINJAM" });
          if ("sudah dihapus".includes(searchLower)) searchConditions.push({ kondisi: "SUDAH_DIHAPUS" });
        }

        // Add year search if it looks like a year
        const yearNum = parseInt(search);
        if (!isNaN(yearNum) && yearNum >= 1900 && yearNum <= 2100) {
          searchConditions.push({ tahunPembelian: yearNum });
        }

        where.OR = searchConditions;
      }
    }

    return await prisma.asset.findMany({
      where,
      include: {
        opd: true,
        category: {
          include: {
            kib: true
          }
        },
        distribution: true,
        room: {
          include: {
            distribution: true,
            pjHolder: true,
          },
        },
        holder: true,
        attributes: {
          include: {
            categoryAttribute: true
          }
        },
        reconciliations: {
          include: {
            period: true
          }
        }
      },
      orderBy: { createdAt: "desc" },
    });
  } catch (error) {
    throw new Error(`Gagal mengambil data aset: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function getAssetById(id: string) {
  try {
    const asset = await prisma.asset.findUnique({
      where: { id },
      include: {
        opd: true,
        category: {
          include: {
            kib: true,
            attributes: {
              orderBy: { displayOrder: "asc" }
            }
          }
        },
        distribution: true,
        room: {
          include: {
            distribution: true,
            pjHolder: true,
          },
        },
        holder: true,
        attributes: {
          include: {
            categoryAttribute: true
          }
        },
        auditLogs: {
          include: {
            user: {
              select: {
                nama: true,
                role: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        },
        history: {
          include: {
            fromDistribution: true,
            toDistribution: true,
            fromRoom: true,
            toRoom: true,
            fromHolder: true,
            toHolder: true,
            creator: {
              select: {
                nama: true,
                role: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!asset) return null;

    // Fetch photos polymorphic
    const photos = await prisma.document.findMany({
      where: {
        entityId: id,
        entityType: "ASSET",
        documentType: "PHOTO",
        archivedAt: null,
      },
      orderBy: { uploadedAt: "desc" },
    });

    // Fetch documents for each history entry
    const historyWithDocs = await Promise.all(
      asset.history.map(async (h) => {
        const docs = await prisma.document.findMany({
          where: {
            entityId: h.id,
            entityType: "MUTATION",
            archivedAt: null,
          },
        });
        return {
          ...h,
          documents: docs,
        };
      })
    );

    return {
      ...asset,
      photos,
      history: historyWithDocs,
    };
  } catch (error) {
    console.error("Error in getAssetById:", error);
    throw new Error("Gagal mengambil data detail aset");
  }
}

export interface CreateAssetInput {
  kode1: string;
  kode2: string;
  kode3: string;
  kode4: string;
  kode5: string;
  nomorRegister: string;
  categoryId: string;
  namaAset: string;
  merkType: string;
  material?: string | null;
  caraPerolehan?: string | null;
  spesifikasi?: string | null;
  harga: number;
  tahunPembelian: number;
  distributionId: string;
  roomId?: string | null;
  holderId?: string | null;
  kondisi: Kondisi;
  catatan?: string | null;
  fotoUtama?: string | null;
  opdId: string;
  photos?: { tempKey: string; originalFileName: string; mimeType: string; size: number; isPrimary: boolean }[];
  dynamicAttributes?: Record<string, string>;
}

export async function createAsset(data: CreateAssetInput, userId: string) {
  let committedKeys: string[] = [];
  try {
    const registerInt = parseInt(data.nomorRegister, 10);
    if (isNaN(registerInt)) {
      throw new Error("Nomor register harus berupa angka/integer.");
    }
    const registerStr = String(registerInt).padStart(4, '0');

    const k1 = parseInt(data.kode1, 10);
    const k2 = parseInt(data.kode2, 10);
    const k3 = parseInt(data.kode3, 10);
    const k4 = parseInt(data.kode4, 10);
    const k5 = parseInt(data.kode5, 10);

    if (isNaN(k1) || isNaN(k2) || isNaN(k3) || isNaN(k4) || isNaN(k5)) {
      throw new Error("Kode klasifikasi aset harus berupa angka/integer.");
    }

    const k1Str = String(k1).padStart(2, '0');
    const k2Str = String(k2).padStart(2, '0');
    const k3Str = String(k3).padStart(2, '0');
    const k4Str = String(k4).padStart(2, '0');
    const k5Str = String(k5).padStart(3, '0');
    const kodeLengkap = `1.3.${k1Str}.${k2Str}.${k3Str}.${k4Str}.${k5Str}.${registerStr}`;

    // Verify uniqueness of full code
    const existing = await prisma.asset.findUnique({
      where: { kodeLengkap },
    });

    if (existing) {
      throw new Error(`Aset dengan kode lengkap ${kodeLengkap} sudah terdaftar.`);
    }

    const assetId = crypto.randomUUID();
    const validPhotos = (data.photos || []).filter((p) => !!p.tempKey);
    const hasPrimaryPhoto = validPhotos.some((p) => p.isPrimary);
    const normalizedPhotos = validPhotos.map((p, index) => ({
      ...p,
      isPrimary: hasPrimaryPhoto ? p.isPrimary : index === 0,
    }));

    // Copy temporary photos in R2 BEFORE opening the DB transaction so network latency cannot expire Prisma tx
    const preparedPhotos = await DocumentService.copyTemporaryAssetPhotos(assetId, normalizedPhotos);
    committedKeys = preparedPhotos.map((p) => p.objectKey);
    const primaryPrepared = preparedPhotos.find((p) => p.isPrimary) || preparedPhotos[0] || null;

    const createdAsset = await prisma.$transaction(
      async (tx) => {
        // 1. Create the Asset
        const asset = await tx.asset.create({
          data: {
            id: assetId,
            kode1: k1,
            kode2: k2,
            kode3: k3,
            kode4: k4,
            kode5: k5,
            nomorRegister: registerInt,
            kodeLengkap,
            categoryId: data.categoryId,
            namaAset: data.namaAset,
            merkType: data.merkType,
            material: data.material || null,
            caraPerolehan: data.caraPerolehan || null,
            spesifikasi: data.spesifikasi || null,
            harga: data.harga,
            tahunPembelian: data.tahunPembelian,
            distributionId: data.distributionId,
            roomId: (data.roomId && data.roomId.trim() !== "" && data.roomId !== "none" && data.roomId !== "null") ? data.roomId : null,
            holderId: (data.holderId && data.holderId.trim() !== "" && data.holderId !== "none" && data.holderId !== "null") ? data.holderId : null,
            kondisi: data.kondisi,
            catatan: data.catatan,
            fotoUtama: primaryPrepared?.objectKey || null,
            opdId: data.opdId,
          },
        });

        // 2. Save Document rows for prepared photos
        if (preparedPhotos.length > 0) {
          await tx.document.createMany({
            data: preparedPhotos.map((p) => ({
              entityType: EntityType.ASSET,
              entityId: asset.id,
              documentType: DocumentType.PHOTO,
              bucket: p.bucket,
              objectKey: p.objectKey,
              originalFileName: p.originalFileName,
              mimeType: p.mimeType,
              size: p.size,
              isPrimary: p.isPrimary,
              uploadedBy: userId,
            })),
          });
        }

        // 3. Create Dynamic Attributes
        if (data.dynamicAttributes) {
          const categoryAttributes = await tx.categoryAttribute.findMany({
            where: { id: { in: Object.keys(data.dynamicAttributes) } }
          });
          const attrMap = new Map(categoryAttributes.map(a => [a.id, a.nama]));

          const attrData = Object.entries(data.dynamicAttributes)
            .filter(([_, val]) => val !== undefined && val !== null && val.trim() !== "")
            .map(([attrId, val]) => {
              const attrName = attrMap.get(attrId) || "";
              let cleanVal = val.trim();
              if (attrName.toLowerCase().includes("polisi")) {
                cleanVal = cleanVal.replace(/\s+/g, "").toUpperCase();
              }
              return {
                assetId: asset.id,
                categoryAttributeId: attrId,
                value: cleanVal
              };
            });
          if (attrData.length > 0) {
            await tx.assetAttribute.createMany({
              data: attrData
            });
          }
        }

        // 4. Create Audit Log
        await tx.auditLog.create({
          data: {
            userId,
            assetId: asset.id,
            action: "CREATE",
            newValue: JSON.stringify(asset),
          },
        });

        return asset;
      },
      { maxWait: 10000, timeout: 20000 }
    );

    // 5. Cleanup temporary objects in R2 only after DB transaction commits
    if (preparedPhotos.length > 0) {
      await Promise.allSettled(preparedPhotos.map((p) => DocumentService.deleteFromR2(p.tempKey)));
    }

    return createdAsset;
  } catch (error: any) {
    console.error("Error in createAsset:", error);
    // Cleanup committed R2 files if transaction fails
    for (const key of committedKeys) {
      await DocumentService.deleteFromR2(key);
    }
    throw new Error(error.message || "Gagal membuat data aset baru");
  }
}

export interface UpdateAssetInput {
  kode1?: string;
  kode2?: string;
  kode3?: string;
  kode4?: string;
  kode5?: string;
  nomorRegister?: string;
  categoryId?: string;
  namaAset?: string;
  merkType?: string;
  material?: string | null;
  caraPerolehan?: string | null;
  spesifikasi?: string | null;
  harga?: number;
  tahunPembelian?: number;
  distributionId?: string;
  roomId?: string | null;
  holderId?: string | null;
  kondisi?: Kondisi;
  catatan?: string | null;
  fotoUtama?: string | null;
  photos?: { tempKey: string; originalFileName: string; mimeType: string; size: number; isPrimary: boolean }[];
  deletePhotoIds?: string[];
  dynamicAttributes?: Record<string, string>;
}

export async function updateAsset(id: string, data: UpdateAssetInput, userId: string) {
  let committedKeys: string[] = [];
  try {
    const existingAsset = await prisma.asset.findUnique({
      where: { id },
    });

    if (!existingAsset) {
      throw new Error("Aset tidak ditemukan.");
    }

    // Recompute complete code if parts are updated
    let kodeLengkap = existingAsset.kodeLengkap;
    const k1 = data.kode1 !== undefined ? parseInt(data.kode1, 10) : existingAsset.kode1;
    const k2 = data.kode2 !== undefined ? parseInt(data.kode2, 10) : existingAsset.kode2;
    const k3 = data.kode3 !== undefined ? parseInt(data.kode3, 10) : existingAsset.kode3;
    const k4 = data.kode4 !== undefined ? parseInt(data.kode4, 10) : existingAsset.kode4;
    const k5 = data.kode5 !== undefined ? parseInt(data.kode5, 10) : existingAsset.kode5;
    const regInt = data.nomorRegister !== undefined ? parseInt(data.nomorRegister, 10) : existingAsset.nomorRegister;
    
    const regStr = String(regInt).padStart(4, '0');
    const k1Str = String(k1).padStart(2, '0');
    const k2Str = String(k2).padStart(2, '0');
    const k3Str = String(k3).padStart(2, '0');
    const k4Str = String(k4).padStart(2, '0');
    const k5Str = String(k5).padStart(3, '0');
    const newKodeLengkap = `1.3.${k1Str}.${k2Str}.${k3Str}.${k4Str}.${k5Str}.${regStr}`;

    if (newKodeLengkap !== existingAsset.kodeLengkap) {
      // Verify uniqueness of the new full code
      const doubleCode = await prisma.asset.findUnique({
        where: { kodeLengkap: newKodeLengkap },
      });
      if (doubleCode) {
        throw new Error(`Aset dengan kode lengkap ${newKodeLengkap} sudah terdaftar.`);
      }
      kodeLengkap = newKodeLengkap;
    }

    // Determine next detail index from all historical PHOTO docs and copy new photos in R2 BEFORE DB tx
    const allHistoricalPhotos = await prisma.document.findMany({
      where: {
        entityId: id,
        entityType: EntityType.ASSET,
        documentType: DocumentType.PHOTO,
      },
      select: { objectKey: true },
    });

    let maxDetailIdx = 0;
    for (const doc of allHistoricalPhotos) {
      const match = doc.objectKey.match(/detail-(\d+)/);
      if (match) {
        const idx = parseInt(match[1], 10);
        if (idx > maxDetailIdx) {
          maxDetailIdx = idx;
        }
      }
    }

    const validNewPhotos = (data.photos || []).filter((p) => !!p.tempKey);
    const preparedPhotos = await DocumentService.copyTemporaryAssetPhotos(id, validNewPhotos, maxDetailIdx);
    committedKeys = preparedPhotos.map((p) => p.objectKey);

    const requestedPrimaryKey = DocumentService.extractObjectKeyFromUrl(data.fotoUtama);

    const result = await prisma.$transaction(
      async (tx) => {
        // 1. Process deletePhotoIds
        if (data.deletePhotoIds && data.deletePhotoIds.length > 0) {
          await tx.document.updateMany({
            where: {
              id: { in: data.deletePhotoIds },
              entityId: id,
              entityType: EntityType.ASSET,
              documentType: DocumentType.PHOTO,
              archivedAt: null,
            },
            data: { archivedAt: new Date() },
          });
        }

        // 2. Insert new Document records for prepared photos
        if (preparedPhotos.length > 0) {
          await tx.document.createMany({
            data: preparedPhotos.map((p) => ({
              entityType: EntityType.ASSET,
              entityId: id,
              documentType: DocumentType.PHOTO,
              bucket: p.bucket,
              objectKey: p.objectKey,
              originalFileName: p.originalFileName,
              mimeType: p.mimeType,
              size: p.size,
              isPrimary: false, // synchronized below across all active photos
              uploadedBy: userId,
            })),
          });
        }

        // 3. Synchronize primary photo across both newly uploaded and existing active photos
        const activeDocs = await tx.document.findMany({
          where: {
            entityId: id,
            entityType: EntityType.ASSET,
            documentType: DocumentType.PHOTO,
            archivedAt: null,
          },
          orderBy: { uploadedAt: "asc" },
        });

        const newPrimaryPrepared = preparedPhotos.find((p) => p.isPrimary);
        let targetPrimaryDoc =
          (newPrimaryPrepared
            ? activeDocs.find((d) => d.objectKey === newPrimaryPrepared.objectKey)
            : undefined) ||
          (requestedPrimaryKey
            ? activeDocs.find((d) => d.objectKey === requestedPrimaryKey)
            : undefined) ||
          activeDocs.find((d) => d.isPrimary) ||
          activeDocs[0] ||
          null;

        let primaryKey: string | null = null;
        if (targetPrimaryDoc) {
          await tx.document.updateMany({
            where: {
              entityId: id,
              entityType: EntityType.ASSET,
              documentType: DocumentType.PHOTO,
              archivedAt: null,
              id: { not: targetPrimaryDoc.id },
              isPrimary: true,
            },
            data: { isPrimary: false },
          });
          if (!targetPrimaryDoc.isPrimary) {
            await tx.document.update({
              where: { id: targetPrimaryDoc.id },
              data: { isPrimary: true },
            });
          }
          primaryKey = targetPrimaryDoc.objectKey;
        }

        // 4. Perform the asset update
        const asset = await tx.asset.update({
          where: { id },
          data: {
            kode1: data.kode1 !== undefined ? parseInt(data.kode1, 10) : undefined,
            kode2: data.kode2 !== undefined ? parseInt(data.kode2, 10) : undefined,
            kode3: data.kode3 !== undefined ? parseInt(data.kode3, 10) : undefined,
            kode4: data.kode4 !== undefined ? parseInt(data.kode4, 10) : undefined,
            kode5: data.kode5 !== undefined ? parseInt(data.kode5, 10) : undefined,
            nomorRegister: data.nomorRegister !== undefined ? parseInt(data.nomorRegister, 10) : undefined,
            kodeLengkap,
            categoryId: data.categoryId,
            namaAset: data.namaAset,
            merkType: data.merkType,
            material: data.material,
            caraPerolehan: data.caraPerolehan,
            spesifikasi: data.spesifikasi,
            harga: data.harga,
            tahunPembelian: data.tahunPembelian,
            distributionId: data.distributionId,
            roomId: data.roomId !== undefined
              ? ((data.roomId && data.roomId.trim() !== "" && data.roomId !== "none" && data.roomId !== "null") ? data.roomId : null)
              : undefined,
            holderId: data.holderId !== undefined
              ? ((data.holderId && data.holderId.trim() !== "" && data.holderId !== "none" && data.holderId !== "null") ? data.holderId : null)
              : undefined,
            kondisi: data.kondisi,
            catatan: data.catatan,
            fotoUtama: primaryKey,
          },
        });

        // 5. Update Dynamic Attributes
        if (data.dynamicAttributes) {
          await tx.assetAttribute.deleteMany({
            where: { assetId: id }
          });
          const categoryAttributes = await tx.categoryAttribute.findMany({
            where: { id: { in: Object.keys(data.dynamicAttributes) } }
          });
          const attrMap = new Map(categoryAttributes.map(a => [a.id, a.nama]));

          const attrData = Object.entries(data.dynamicAttributes)
            .filter(([_, val]) => val !== undefined && val !== null && val.trim() !== "")
            .map(([attrId, val]) => {
              const attrName = attrMap.get(attrId) || "";
              let cleanVal = val.trim();
              if (attrName.toLowerCase().includes("polisi")) {
                cleanVal = cleanVal.replace(/\s+/g, "").toUpperCase();
              }
              return {
                assetId: id,
                categoryAttributeId: attrId,
                value: cleanVal
              };
            });
          if (attrData.length > 0) {
            await tx.assetAttribute.createMany({
              data: attrData
            });
          }
        }

        // 6. Create Audit Log
        await tx.auditLog.create({
          data: {
            userId,
            assetId: id,
            action: "UPDATE",
            oldValue: JSON.stringify(existingAsset),
            newValue: JSON.stringify(asset),
          },
        });

        const activePhotos = await tx.document.findMany({
          where: {
            entityId: id,
            entityType: EntityType.ASSET,
            documentType: DocumentType.PHOTO,
            archivedAt: null,
          },
          orderBy: { uploadedAt: "desc" },
        });

        return { asset, activePhotos };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    // Cleanup temporary objects in R2 after DB transaction commits
    if (preparedPhotos.length > 0) {
      await Promise.allSettled(preparedPhotos.map((p) => DocumentService.deleteFromR2(p.tempKey)));
    }

    return result;
  } catch (error: any) {
    console.error("Error in updateAsset:", error);
    // Cleanup committed R2 files if transaction fails
    for (const key of committedKeys) {
      await DocumentService.deleteFromR2(key);
    }
    throw new Error(error.message || "Gagal memperbarui data aset");
  }
}

export interface AttachAssetPhotoInput {
  assetId: string;
  opdId: string;
  tempKey: string;
  originalFileName: string;
  mimeType: string;
  size: number;
  setAsPrimary?: boolean;
}

/**
 * Attach a single temporary uploaded photo directly to an existing asset.
 */
export async function attachPhotoToAsset(input: AttachAssetPhotoInput, userId: string) {
  let committedKeys: string[] = [];
  try {
    const existingAsset = await prisma.asset.findUnique({
      where: { id: input.assetId },
    });

    if (!existingAsset || existingAsset.opdId !== input.opdId) {
      throw new Error("Aset tidak ditemukan atau Anda tidak memiliki akses.");
    }

    const activeCount = await prisma.document.count({
      where: {
        entityId: input.assetId,
        entityType: EntityType.ASSET,
        documentType: DocumentType.PHOTO,
        archivedAt: null,
      },
    });

    if (activeCount >= 5) {
      throw new Error("Aset ini sudah memiliki maksimal 5 foto dokumentasi.");
    }

    const allHistoricalPhotos = await prisma.document.findMany({
      where: {
        entityId: input.assetId,
        entityType: EntityType.ASSET,
        documentType: DocumentType.PHOTO,
      },
      select: { objectKey: true },
    });

    let maxDetailIdx = 0;
    for (const doc of allHistoricalPhotos) {
      const match = doc.objectKey.match(/detail-(\d+)/);
      if (match) {
        const idx = parseInt(match[1], 10);
        if (idx > maxDetailIdx) maxDetailIdx = idx;
      }
    }

    const makePrimary = Boolean(input.setAsPrimary || activeCount === 0 || !existingAsset.fotoUtama);

    const preparedPhotos = await DocumentService.copyTemporaryAssetPhotos(
      input.assetId,
      [
        {
          tempKey: input.tempKey,
          originalFileName: input.originalFileName,
          mimeType: input.mimeType,
          size: input.size,
          isPrimary: makePrimary,
        },
      ],
      maxDetailIdx
    );

    if (preparedPhotos.length === 0) {
      throw new Error("Gagal memproses file foto.");
    }

    const prepared = preparedPhotos[0];
    committedKeys = [prepared.objectKey];

    const result = await prisma.$transaction(
      async (tx) => {
        if (makePrimary) {
          await tx.document.updateMany({
            where: {
              entityId: input.assetId,
              entityType: EntityType.ASSET,
              documentType: DocumentType.PHOTO,
              archivedAt: null,
              isPrimary: true,
            },
            data: { isPrimary: false },
          });

          await tx.asset.update({
            where: { id: input.assetId },
            data: { fotoUtama: prepared.objectKey },
          });
        }

        const doc = await tx.document.create({
          data: {
            entityType: EntityType.ASSET,
            entityId: input.assetId,
            documentType: DocumentType.PHOTO,
            bucket: prepared.bucket,
            objectKey: prepared.objectKey,
            originalFileName: prepared.originalFileName,
            mimeType: prepared.mimeType,
            size: prepared.size,
            isPrimary: makePrimary,
            uploadedBy: userId,
          },
        });

        await tx.auditLog.create({
          data: {
            userId,
            assetId: input.assetId,
            action: "UPLOAD_PHOTO",
            newValue: JSON.stringify({
              objectKey: prepared.objectKey,
              originalFileName: prepared.originalFileName,
              isPrimary: makePrimary,
            }),
          },
        });

        return {
          doc,
          fotoUtama: makePrimary ? prepared.objectKey : existingAsset.fotoUtama,
        };
      },
      { maxWait: 10000, timeout: 20000 }
    );

    await DocumentService.deleteFromR2(input.tempKey);
    return result;
  } catch (error: any) {
    console.error("Error in attachPhotoToAsset:", error);
    for (const key of committedKeys) {
      await DocumentService.deleteFromR2(key);
    }
    throw new Error(error.message || "Gagal menyimpan foto ke aset.");
  }
}

export async function deleteAsset(id: string, userId: string) {
  try {
    const existingAsset = await prisma.asset.findUnique({
      where: { id },
    });

    if (!existingAsset) {
      throw new Error("Aset tidak ditemukan.");
    }

    return await prisma.$transaction(async (tx) => {
      // 1. Create audit log for deletion (since we cascade delete, log must be generated first or hold data)
      await tx.auditLog.create({
        data: {
          userId,
          assetId: id,
          action: "DELETE",
          oldValue: JSON.stringify(existingAsset),
        },
      });

      // 2. Delete Asset
      return await tx.asset.delete({
        where: { id },
      });
    });
  } catch (error: any) {
    console.error("Error in deleteAsset:", error);
    throw new Error(error.message || "Gagal menghapus aset");
  }
}

export async function getDashboardStats(opdId: string) {
  try {
    // Total assets
    const total = await prisma.asset.count({
      where: {
        opdId,
        kondisi: { not: Kondisi.SUDAH_DIHAPUS }
      }
    });

    // Total value of assets
    const totalValueResult = await prisma.asset.aggregate({
      where: {
        opdId,
        kondisi: { not: Kondisi.SUDAH_DIHAPUS }
      },
      _sum: {
        harga: true
      }
    });
    const totalValue = totalValueResult._sum.harga || 0;

    // Breakdowns by condition
    const condiciones = [
      { name: "normal", val: Kondisi.NORMAL },
      { name: "rusakRingan", val: Kondisi.RUSAK_RINGAN },
      { name: "rusakBerat", val: Kondisi.RUSAK_BERAT },
      { name: "hilang", val: Kondisi.HILANG },
      { name: "perbaikan", val: Kondisi.DALAM_PERBAIKAN },
      { name: "dipinjam", val: Kondisi.DIPINJAM }
    ];
    const counts = await Promise.all(condiciones.map(c => 
      prisma.asset.count({ where: { opdId, kondisi: c.val } })
    ));
    const [normal, rusakRingan, rusakBerat, hilang, perbaikan, dipinjam] = counts;

    // Asset per distribution
    const assetsByDist = await prisma.distribution.findMany({
      where: { opdId },
      select: {
        nama: true,
        _count: {
          select: {
            assets: {
              where: { kondisi: { not: Kondisi.SUDAH_DIHAPUS } }
            }
          },
        },
      },
    });

    const distChartData = assetsByDist.map(item => ({
      name: item.nama,
      total: item._count.assets,
    }));

    // Asset per namaAset (Top 5 + Others)
    const assetsByNama = await prisma.asset.groupBy({
      by: ["namaAset"],
      where: {
        opdId,
        kondisi: { not: Kondisi.SUDAH_DIHAPUS }
      },
      _count: {
        id: true,
      },
      orderBy: {
        _count: {
          id: "desc",
        },
      },
      take: 5,
    });

    const jenisChartData = assetsByNama.map(item => ({
      name: item.namaAset,
      total: item._count.id,
    }));

    // Trend by Year (Tahun Pembelian)
    const assetsByTahun = await prisma.asset.groupBy({
      by: ["tahunPembelian"],
      where: {
        opdId,
        kondisi: { not: Kondisi.SUDAH_DIHAPUS }
      },
      _count: {
        id: true,
      },
      orderBy: {
        tahunPembelian: "asc",
      },
      take: 10,
    });
    
    const tahunChartData = assetsByTahun.map(item => ({
      name: String(item.tahunPembelian),
      total: item._count.id,
    }));

    // Latest assets
    const latestAssets = await prisma.asset.findMany({
      where: {
        opdId,
        kondisi: { not: Kondisi.SUDAH_DIHAPUS }
      },
      include: {
        distribution: true,
        room: {
          include: {
            distribution: true,
            pjHolder: true,
          },
        },
        holder: true,
        category: {
          include: {
            kib: true
          }
        }
      },
      orderBy: { createdAt: "desc" },
      take: 5,
    });

    // Asset per KIB
    const kibList = await prisma.kib.findMany({
      include: {
        categories: {
          include: {
            _count: {
              select: {
                assets: {
                  where: {
                    opdId,
                    kondisi: { not: Kondisi.SUDAH_DIHAPUS }
                  }
                }
              }
            }
          }
        }
      }
    });

    const kibChartData = kibList.map(k => {
      let totalAssets = 0;
      k.categories.forEach(c => {
        totalAssets += c._count.assets;
      });
      return {
        name: `KIB ${k.kode} (${k.nama})`,
        kode: k.kode,
        value: totalAssets
      };
    });

    return {
      metrics: {
        total,
        normal,
        rusakRingan,
        rusakBerat,
        hilang,
        perbaikan,
        dipinjam,
        totalValue,
      },
      charts: {
        byDistribution: distChartData,
        byType: jenisChartData,
        byKib: kibChartData,
        byTahun: tahunChartData,
      },
      latestAssets,
    };
  } catch (error) {
    console.error("Error in getDashboardStats:", error);
    throw new Error("Gagal mengambil data statistik dashboard");
  }
}
