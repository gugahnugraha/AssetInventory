"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Camera,
  Upload,
  ScanSearch,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Search,
  Star,
  RotateCcw,
  RotateCw,
  Sparkles,
  QrCode,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";
import { CameraCaptureModal } from "@/components/CameraCaptureModal";
import {
  detectAssetCodeFromImage,
  matchAssetsByDetection,
  rotateImageFile,
  DetectionResult,
  AssetMatchCandidate,
} from "@/lib/asset-code-matcher";
import { uploadAssetPhotoAction, attachAssetPhotoAction } from "@/actions/asset";

interface AssetPhotoMatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  assets: any[];
  onPhotoAttached?: () => void;
}

export function AssetPhotoMatchModal({
  isOpen,
  onClose,
  assets,
  onPhotoAttached,
}: AssetPhotoMatchModalProps) {
  const router = useRouter();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [isCameraOpen, setIsCameraOpen] = React.useState(false);
  const [isZoomOpen, setIsZoomOpen] = React.useState(false);
  const [zoomScale, setZoomScale] = React.useState(1);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);

  const [isScanning, setIsScanning] = React.useState(false);
  const [scanProgress, setScanProgress] = React.useState(0);
  const [detection, setDetection] = React.useState<DetectionResult | null>(null);
  const [manualQuery, setManualQuery] = React.useState("");

  const [selectedAssetId, setSelectedAssetId] = React.useState<string | null>(null);
  const [setAsPrimary, setSetAsPrimary] = React.useState(false);

  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [savedInfo, setSavedInfo] = React.useState<{
    assetName: string;
    kodeLengkap: string;
  } | null>(null);

  const resetAll = React.useCallback(() => {
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setSelectedFile(null);
    setIsScanning(false);
    setScanProgress(0);
    setDetection(null);
    setManualQuery("");
    setSelectedAssetId(null);
    setSetAsPrimary(false);
    setIsSaving(false);
    setError(null);
    setSavedInfo(null);
    setIsZoomOpen(false);
    setZoomScale(1);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  React.useEffect(() => {
    if (!isOpen) {
      resetAll();
      setIsCameraOpen(false);
    }
  }, [isOpen, resetAll]);

  const candidates: AssetMatchCandidate[] = React.useMemo(() => {
    return matchAssetsByDetection(assets, detection, manualQuery);
  }, [assets, detection, manualQuery]);

  const selectedAsset = React.useMemo(() => {
    if (!selectedAssetId) return null;
    return assets.find((a) => a.id === selectedAssetId) || null;
  }, [assets, selectedAssetId]);

  // Auto-select top candidate when detection finishes or manual search narrows down
  React.useEffect(() => {
    if (candidates.length === 0) return;
    if (!selectedAssetId || !candidates.some((c) => c.asset.id === selectedAssetId)) {
      const top = candidates[0];
      if (top.score >= 80 || candidates.length === 1) {
        setSelectedAssetId(top.asset.id);
        setSetAsPrimary(!top.asset.fotoUtama);
      }
    }
  }, [candidates, selectedAssetId]);

  const processImageFile = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      setError("Ukuran gambar melebihi batas maksimal 5 MB.");
      return;
    }

    setError(null);
    setSavedInfo(null);
    setDetection(null);
    setManualQuery("");
    setSelectedAssetId(null);

    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setSelectedFile(file);

    setIsScanning(true);
    setScanProgress(0);
    try {
      const res = await detectAssetCodeFromImage(file, (pct) => setScanProgress(pct));
      setDetection(res);
      if (res.bestQuery) {
        setManualQuery(res.bestQuery);
      }
    } catch (err: any) {
      console.error("Code detection error:", err);
      setError("Gagal membaca gambar secara otomatis. Silakan cari kode/nama aset secara manual.");
    } finally {
      setIsScanning(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const handleRotateImage = async () => {
    if (!selectedFile || isScanning || isSaving) return;
    try {
      const rotated = await rotateImageFile(selectedFile, 90);
      await processImageFile(rotated);
    } catch (err: any) {
      console.error("Rotate image error:", err);
      setError(err?.message || "Gagal memutar gambar.");
    }
  };

  const handleSavePhoto = async () => {
    if (!selectedFile || !selectedAsset) return;

    setIsSaving(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const uploadRes = await uploadAssetPhotoAction(formData);
      if (uploadRes.error || !("objectKey" in uploadRes)) {
        setError(uploadRes.error || "Gagal mengunggah foto ke penyimpanan.");
        setIsSaving(false);
        return;
      }

      const attachRes = await attachAssetPhotoAction({
        assetId: selectedAsset.id,
        tempKey: uploadRes.objectKey as string,
        originalFileName: (uploadRes.originalFileName as string) || selectedFile.name,
        mimeType: (uploadRes.mimeType as string) || selectedFile.type || "image/jpeg",
        size: (uploadRes.size as number) || selectedFile.size,
        setAsPrimary,
      });

      if (attachRes.error) {
        setError(attachRes.error);
        setIsSaving(false);
        return;
      }

      if (onPhotoAttached) {
        onPhotoAttached();
      }
      const targetAssetId = selectedAsset.id;
      onClose();
      router.push(`/assets/${targetAssetId}/edit`);
    } catch (err: any) {
      console.error("Save evidence error:", err);
      setError(err?.message || "Terjadi kesalahan saat menyimpan foto evidence.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={() => {
          if (!isSaving) onClose();
        }}
        className="max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanSearch className="h-5 w-5 text-emerald-600" />
            Foto Evidence & Pencocokan Kode Aset
          </DialogTitle>
          <DialogDescription>
            Ambil foto atau unggah gambar stiker kode aset. Sistem akan memprioritaskan pembacaan nomor kode aset (OCR) dan mencocokkannya ke database secara otomatis.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 max-h-[75vh] overflow-y-auto pr-1">
          {savedInfo ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30 p-5 text-center space-y-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
              <div>
                <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                  Foto Dokumentasi Berhasil Disimpan!
                </p>
                <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-1">
                  Foto telah ditambahkan ke aset <strong>{savedInfo.assetName}</strong>{" "}
                  <span className="font-mono">({savedInfo.kodeLengkap})</span>.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                <Button type="button" onClick={resetAll} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  <Camera className="h-4 w-4 mr-1.5" />
                  Foto Aset Lainnya
                </Button>
                <Button type="button" variant="outline" onClick={onClose}>
                  Selesai & Tutup
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Capture / Upload buttons */}
              {!previewUrl ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsCameraOpen(true)}
                    className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                  >
                    <Camera className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                      Ambil Foto dari Kamera
                    </span>
                    <span className="text-[11px] text-zinc-500 text-center">
                      Kamera Laptop / HP Android
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/60 dark:bg-zinc-900/40 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer"
                  >
                    <Upload className="h-8 w-8 text-zinc-600 dark:text-zinc-300" />
                    <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Pilih / Upload Gambar
                    </span>
                    <span className="text-[11px] text-zinc-500 text-center">
                      JPG, PNG, WEBP (Maks. 5 MB)
                    </span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Photo preview + rotate + retake */}
                  <button
                    type="button"
                    onClick={() => {
                      setZoomScale(1);
                      setIsZoomOpen(true);
                    }}
                    title="Klik untuk memperbesar foto"
                    className="group relative w-full rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-950 flex items-center justify-center max-h-56 cursor-zoom-in"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewUrl}
                      alt="Preview Foto Evidence"
                      className="max-h-56 w-auto object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                    <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
                      <ZoomIn className="h-3.5 w-3.5" />
                      Perbesar
                    </span>
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isScanning || isSaving}
                      onClick={handleRotateImage}
                      title="Putar foto 90° searah jarum jam dan baca ulang kode aset"
                      className="h-9 text-xs w-full"
                    >
                      <RotateCw className="h-3.5 w-3.5 mr-1.5" />
                      Putar 90°
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isScanning || isSaving}
                      onClick={resetAll}
                      className="h-9 text-xs w-full"
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                      Ganti Foto
                    </Button>
                  </div>

                  {/* OCR Scanning Progress */}
                  {isScanning && (
                    <div className="p-3 rounded-lg border border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/30 space-y-2">
                      <div className="flex items-center justify-between text-xs font-medium text-sky-900 dark:text-sky-200">
                        <span className="flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin text-sky-600" />
                          Membaca nomor kode aset pada foto...
                        </span>
                        <span>{scanProgress}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-sky-200 dark:bg-sky-900 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-600 transition-all duration-150"
                          style={{ width: `${scanProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Detection summary & manual override */}
                  {!isScanning && detection && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-zinc-500 font-medium flex items-center gap-1">
                          <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                          Kode Terbaca ({detection.source === "gemini" ? "Gemini AI" : "OCR"}):
                        </span>
                        {detection.ocrCandidates.length > 0 ? (
                          detection.ocrCandidates.slice(0, 4).map((code) => (
                            <button
                              key={code}
                              type="button"
                              onClick={() => setManualQuery(code)}
                              className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 font-mono text-[11px] cursor-pointer"
                            >
                              {code}
                            </button>
                          ))
                        ) : (
                          <span className="text-zinc-400 italic">Tidak ada kode angka terbaca jelas</span>
                        )}
                        {detection.qrRawText && (
                          <Badge variant="outline" className="text-[10px] gap-1 text-sky-700 border-sky-200 bg-sky-50">
                            <QrCode className="h-3 w-3" />
                            QR Terdeteksi
                          </Badge>
                        )}
                      </div>

                      <div className="relative">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
                        <Input
                          value={manualQuery}
                          onChange={(e) => setManualQuery(e.target.value)}
                          placeholder="Kode aset (1.3.x.x.x) & No. Reg otomatis terisi di sini untuk mencari..."
                          className="pl-9 text-sm font-mono"
                        />
                      </div>
                    </div>
                  )}

                  {/* Candidate list */}
                  {!isScanning && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                          Hasil Pencocokan Database ({candidates.length})
                        </span>
                      </div>

                      {candidates.length === 0 ? (
                        <div className="p-4 rounded-lg border border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                          <span>
                            Belum ada aset yang cocok. Ketik sebagian <strong>kode aset</strong>, <strong>nomor register</strong>, atau <strong>nama barang</strong> pada kotak pencarian di atas.
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                          {candidates.map(({ asset, score, reason }) => {
                            const isSelected = selectedAssetId === asset.id;
                            return (
                              <button
                                key={asset.id}
                                type="button"
                                onClick={() => {
                                  setSelectedAssetId(asset.id);
                                  setSetAsPrimary(!asset.fotoUtama);
                                }}
                                className={`w-full text-left p-3 rounded-lg border transition-all cursor-pointer ${
                                  isSelected
                                    ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 ring-1 ring-emerald-500"
                                    : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700"
                                }`}
                              >
                                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 sm:gap-2">
                                  <div className="min-w-0">
                                    <p className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 break-all">
                                      {asset.kodeLengkap}
                                    </p>
                                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 sm:truncate">
                                      {asset.namaAset} {asset.merkType ? `— ${asset.merkType}` : ""}
                                    </p>
                                    <p className="text-[11px] text-zinc-500 mt-0.5">
                                      {asset.distribution?.nama || "-"}
                                      {asset.room ? ` • Ruang: ${asset.room.nama}` : ""}
                                      {asset.tahunPembelian ? ` • Tahun: ${asset.tahunPembelian}` : ""}
                                    </p>
                                  </div>
                                  <Badge
                                    variant="outline"
                                    className={`self-start shrink-0 text-[10px] ${
                                      score >= 80
                                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                        : "bg-sky-50 text-sky-700 border-sky-200"
                                    }`}
                                  >
                                    {reason}
                                  </Badge>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Primary photo option */}
                  {selectedAsset && (
                    <label className="flex items-center gap-2.5 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={setAsPrimary}
                        onChange={(e) => setSetAsPrimary(e.target.checked)}
                        className="rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <Star className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                      <span className="text-zinc-700 dark:text-zinc-300">
                        Jadikan sebagai <strong>Foto Utama</strong> aset ini
                        {!selectedAsset.fotoUtama && " (disarankan karena aset belum punya foto utama)"}
                      </span>
                    </label>
                  )}
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />

              {error && (
                <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}
        </div>

        {!savedInfo && (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>
              Batal
            </Button>
            <Button
              type="button"
              onClick={handleSavePhoto}
              disabled={!selectedFile || !selectedAsset || isScanning || isSaving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 mr-1.5" />
                  Simpan Foto Evidence
                </>
              )}
            </Button>
          </DialogFooter>
        )}
      </Dialog>

      <CameraCaptureModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={(file) => {
          setIsCameraOpen(false);
          processImageFile(file);
        }}
      />

      {isZoomOpen && previewUrl && (
        <div
          className="fixed inset-0 z-[70] bg-black/90 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-6"
          onClick={() => setIsZoomOpen(false)}
        >
          <div
            className="absolute top-3 right-3 sm:top-5 sm:right-5 flex items-center gap-2 z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setZoomScale((s) => (s === 1 ? 2 : 1))}
              className="h-9 text-xs shadow-lg"
            >
              {zoomScale === 1 ? (
                <>
                  <ZoomIn className="h-4 w-4 mr-1.5" />
                  Zoom 2x
                </>
              ) : (
                <>
                  <ZoomOut className="h-4 w-4 mr-1.5" />
                  Normal (1x)
                </>
              )}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setIsZoomOpen(false)}
              className="h-9 w-9 p-0 shadow-lg"
              aria-label="Tutup preview"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div
            className="max-h-[88dvh] max-w-[95vw] overflow-auto rounded-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Zoom Foto Evidence"
              onClick={() => setZoomScale((s) => (s === 1 ? 2 : 1))}
              style={{ transform: `scale(${zoomScale})`, transformOrigin: "center center" }}
              className={`max-h-[85dvh] max-w-[92vw] w-auto object-contain transition-transform duration-200 ${
                zoomScale > 1 ? "cursor-zoom-out" : "cursor-zoom-in"
              }`}
            />
          </div>
        </div>
      )}
    </>
  );
}
