"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { 
  UserCheck, 
  Plus, 
  Edit3, 
  Trash2, 
  Boxes, 
  Loader2, 
  AlertTriangle,
  FileText,
  Search,
  Filter
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { createHolderAction, updateHolderAction, deleteHolderAction } from "@/actions/holder";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Role } from "@prisma/client";
import { useRouter } from "next/navigation";

const holderSchema = z.object({
  nama: z.string().min(1, "Nama pemegang wajib diisi"),
  nip: z.string().max(18, "NIP maksimal 18 digit").optional().or(z.literal("")),
  jabatan: z.string().min(1, "Jabatan wajib diisi"),
  jenisPegawai: z.enum(["PNS", "PPPK", "TENAGA_AHLI"]),
  distributionId: z.string().min(1, "Bidang wajib dipilih"),
});

const JENIS_PEGAWAI_OPTIONS = [
  { value: "PNS", label: "PNS" },
  { value: "PPPK", label: "PPPK" },
  { value: "TENAGA_AHLI", label: "Tenaga Ahli" },
] as const;

function getJenisPegawaiBadge(jenis?: string) {
  switch (jenis) {
    case "PPPK":
      return <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-sky-50 text-sky-700 border-sky-200">PPPK</Badge>;
    case "TENAGA_AHLI":
      return <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-800 border-amber-200">Tenaga Ahli</Badge>;
    default:
      return <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-emerald-50 text-emerald-700 border-emerald-200">PNS</Badge>;
  }
}

type HolderFormValues = z.infer<typeof holderSchema>;

interface HolderClientProps {
  initialHolders: any[];
  distributions: any[];
  userRole: Role;
}

export function HolderClient({ initialHolders, distributions, userRole }: HolderClientProps) {
  const router = useRouter();
  const [holders, setHolders] = React.useState(initialHolders);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedBidang, setSelectedBidang] = React.useState("ALL");
  const [selectedJenis, setSelectedJenis] = React.useState("ALL");
  const [error, setError] = React.useState<string | null>(null);

  // Modals state
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);
  const [isEditOpen, setIsEditOpen] = React.useState(false);
  const [selectedHolder, setSelectedHolder] = React.useState<any | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<{ id: string; name: string } | null>(null);
  const [alertDialog, setAlertDialog] = React.useState<{
    isOpen: boolean;
    title: string;
    description: string;
    variant: "success" | "danger" | "warning" | "info";
  }>({
    isOpen: false,
    title: "",
    description: "",
    variant: "info",
  });
  const triggerAlert = (title: string, description: string, variant: "success" | "danger" | "warning" | "info" = "info") => {
    setAlertDialog({ isOpen: true, title, description, variant });
  };

  const {
    register,
    handleSubmit,
    setValue,
    reset,
    formState: { errors },
  } = useForm<HolderFormValues>({
    resolver: zodResolver(holderSchema),
    defaultValues: {
      nama: "",
      nip: "",
      jabatan: "",
      jenisPegawai: "PNS",
      distributionId: "",
    },
  });

  React.useEffect(() => {
    setHolders(initialHolders);
  }, [initialHolders]);

  const filteredHolders = React.useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return holders.filter((h) => {
      const matchBidang = selectedBidang === "ALL" || h.distributionId === selectedBidang;
      const jenis = h.jenisPegawai || "PNS";
      const matchJenis = selectedJenis === "ALL" || jenis === selectedJenis;
      const matchSearch =
        !q ||
        String(h.nama || "").toLowerCase().includes(q) ||
        String(h.nip || "").toLowerCase().includes(q) ||
        String(h.jabatan || "").toLowerCase().includes(q);
      return matchBidang && matchJenis && matchSearch;
    });
  }, [holders, searchQuery, selectedBidang, selectedJenis]);

  const handleOpenEdit = (holder: any) => {
    if (userRole === Role.MANAGER) return;
    setSelectedHolder(holder);
    setValue("nama", holder.nama);
    setValue("nip", holder.nip);
    setValue("jabatan", holder.jabatan);
    setValue("jenisPegawai", (holder.jenisPegawai as "PNS" | "PPPK" | "TENAGA_AHLI") || "PNS");
    setValue("distributionId", holder.distributionId);
    setIsEditOpen(true);
  };

  const handleOpenCreate = () => {
    if (userRole === Role.MANAGER) return;
    reset();
    setIsCreateOpen(true);
  };

  const onCreateSubmit = async (values: HolderFormValues) => {
    if (userRole === Role.DEMO) {
      triggerAlert("Demo Only", "Anda tidak diizinkan melakukan perubahan.", "warning");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await createHolderAction(values);
      if (res.error) {
        setError(res.error);
        setIsSubmitting(false);
      } else if (res.success) {
        setIsCreateOpen(false);
        reset();
        setIsSubmitting(false);
        router.refresh();
      }
    } catch (err) {
      setError("Gagal membuat pemegang barang.");
      setIsSubmitting(false);
    }
  };

  const onEditSubmit = async (values: HolderFormValues) => {
    if (userRole === Role.DEMO) {
      triggerAlert("Demo Only", "Anda tidak diizinkan melakukan perubahan.", "warning");
      return;
    }
    if (!selectedHolder) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await updateHolderAction(selectedHolder.id, values);
      if (res.error) {
        setError(res.error);
        setIsSubmitting(false);
      } else if (res.success) {
        setIsEditOpen(false);
        setSelectedHolder(null);
        reset();
        setIsSubmitting(false);
        router.refresh();
      }
    } catch (err) {
      setError("Gagal memperbarui pemegang barang.");
      setIsSubmitting(false);
    }
  };

  const handleDelete = (id: string, name: string) => {
    if (userRole === Role.MANAGER) return;
    if (userRole === Role.DEMO) {
      triggerAlert("Demo Only", "Anda tidak diizinkan melakukan perubahan.", "warning");
      return;
    }
    if (userRole === Role.OPERATOR) {
      triggerAlert("Akses Terbatas", "Anda tidak diizinkan menghapus data master, hubungi Administrator!", "warning");
      return;
    }
    setDeleteTarget({ id, name });
  };

  const handleDeleteConfirmed = async () => {
    if (userRole === Role.DEMO) {
      triggerAlert("Demo Only", "Anda tidak diizinkan melakukan perubahan.", "warning");
      return;
    }
    if (userRole === Role.OPERATOR) {
      triggerAlert("Akses Terbatas", "Anda tidak diizinkan menghapus data master, hubungi Administrator!", "warning");
      return;
    }
    if (!deleteTarget) return;
    try {
      const res = await deleteHolderAction(deleteTarget.id);
      if (res.error) {
        setError(res.error);
      } else if (res.success) {
        router.refresh();
      }
    } catch (err) {
      console.error(err);
      setError("Gagal menghapus pemegang barang.");
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <>
    <div className="space-y-4 pt-0 pb-8">
      {/* Hero Header Banner */}
      <div className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-50 px-4 sm:px-6 py-5 rounded-2xl shadow-sm mb-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-zinc-900 dark:text-zinc-50">Pemegang Aset (PJB)</h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 font-medium">
              Kelola daftar aparatur penanggung jawab pemegang aset inventaris.
            </p>
          </div>
          {userRole !== Role.MANAGER && (
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Button onClick={handleOpenCreate} className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer shadow-sm font-bold border-0 transition-all">
                <Plus className="h-4 w-4" />
                Tambah Pemegang
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Search & Filter Bar */}
      <Card className="border-zinc-200/80 dark:border-zinc-800/80">
        <CardContent className="p-3 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative sm:col-span-2">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
              <Input
                placeholder="Cari nama, NIP, atau jabatan..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-zinc-400 shrink-0" />
              <select
                value={selectedJenis}
                onChange={(e) => setSelectedJenis(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="ALL">Semua Jenis Pegawai</option>
                {JENIS_PEGAWAI_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-zinc-400 shrink-0" />
              <select
                value={selectedBidang}
                onChange={(e) => setSelectedBidang(e.target.value)}
                className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="ALL">Semua Bidang</option>
                {distributions.map((dist) => (
                  <option key={dist.id} value={dist.id}>{dist.nama}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-2.5 text-xs text-zinc-500 font-medium">
            Menampilkan <strong>{filteredHolders.length}</strong> dari <strong>{holders.length}</strong> pegawai
          </div>
        </CardContent>
      </Card>

      {/* Table List */}
      <Card className="border-zinc-200/80 overflow-hidden">
        <CardContent className="p-0">
          {filteredHolders.length === 0 ? (
            <div className="text-center py-12 text-zinc-500 italic">
              {holders.length === 0
                ? "Belum ada pemegang barang terdaftar."
                : "Tidak ada pegawai yang sesuai dengan pencarian atau filter."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-zinc-100/80">
                  <TableRow>
                    <TableHead className="font-bold text-zinc-950">NIP & Nama</TableHead>
                    <TableHead className="font-bold text-zinc-950">Jenis Pegawai</TableHead>
                    <TableHead className="font-bold text-zinc-950">Jabatan</TableHead>
                    <TableHead className="font-bold text-zinc-950">Bidang</TableHead>
                    <TableHead className="font-bold text-zinc-950">Jumlah Aset Dipegang</TableHead>
                    {userRole !== Role.MANAGER && <TableHead className="text-right font-bold text-zinc-950">Aksi</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredHolders.map((holder) => (
                    <TableRow key={holder.id}>
                      <TableCell>
                        <div className="flex flex-col min-w-48">
                          <span className="font-bold text-zinc-950">{holder.nama}</span>
                          <span className="text-xs text-zinc-800 font-mono font-semibold mt-0.5">
                            {holder.nip && !holder.nip.startsWith("TA-") ? `NIP. ${holder.nip}` : "Non-NIP"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {getJenisPegawaiBadge(holder.jenisPegawai)}
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-zinc-900 font-medium">{holder.jabatan}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm font-semibold text-emerald-800">
                          {holder.distribution.nama}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 font-bold text-zinc-950">
                          <Boxes className="h-4 w-4 text-emerald-700 shrink-0" />
                          <span>{holder._count.assets} Aset</span>
                        </div>
                      </TableCell>
                      {userRole !== Role.MANAGER && (
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleOpenEdit(holder)}
                              className="h-8 w-8 text-zinc-500 hover:text-amber-500 cursor-pointer"
                            >
                              <Edit3 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDelete(holder.id, holder.nama)}
                              className="h-8 w-8 text-zinc-500 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* CREATE DIALOG */}
      <Dialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)}>
        <DialogHeader>
          <DialogTitle>Tambah Pemegang Barang</DialogTitle>
          <DialogDescription>Daftarkan penanggung jawab barang inventaris yang baru.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onCreateSubmit)} className="space-y-4 pt-2">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/20 text-rose-600 dark:text-rose-400 border border-rose-200/50 dark:border-rose-900/30 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Nama Lengkap</label>
            <Input
              placeholder="Contoh: H. Dadang, S.Kom., M.Si."
              {...register("nama")}
            />
            {errors.nama && <p className="text-xs text-rose-500 mt-1">{errors.nama.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">NIP <span className="text-zinc-400 font-normal lowercase">(opsional)</span></label>
            <Input
              placeholder="Contoh: 198203152008011003"
              maxLength={18}
              className="font-mono"
              {...register("nip")}
            />
            {errors.nip && <p className="text-xs text-rose-500 mt-1">{errors.nip.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Jenis Pegawai</label>
            <select
              {...register("jenisPegawai")}
              className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
            >
              {JENIS_PEGAWAI_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-background text-foreground">{opt.label}</option>
              ))}
            </select>
            {errors.jenisPegawai && <p className="text-xs text-rose-500 mt-1">{errors.jenisPegawai.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Jabatan</label>
            <Input
              placeholder="Contoh: Kepala Bidang Aset"
              {...register("jabatan")}
            />
            {errors.jabatan && <p className="text-xs text-rose-500 mt-1">{errors.jabatan.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Bidang Penempatan</label>
            <select
              {...register("distributionId")}
              className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="" className="bg-background text-foreground">Pilih Bidang</option>
              {distributions.map(d => (
                <option key={d.id} value={d.id} className="bg-background text-foreground">{d.nama}</option>
              ))}
            </select>
            {errors.distributionId && <p className="text-xs text-rose-500 mt-1">{errors.distributionId.message}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)} className="cursor-pointer">
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting} className="bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:pointer-events-none">
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Tambahkan"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* EDIT DIALOG */}
      <Dialog isOpen={isEditOpen} onClose={() => setIsEditOpen(false)}>
        <DialogHeader>
          <DialogTitle>Sunting Pemegang Barang</DialogTitle>
          <DialogDescription>Ubah detail informasi penanggung jawab barang inventaris.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onEditSubmit)} className="space-y-4 pt-2">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/20 text-rose-600 dark:text-rose-400 border border-rose-200/50 dark:border-rose-900/30 text-xs font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Nama Lengkap</label>
            <Input
              placeholder="Contoh: H. Dadang, S.Kom., M.Si."
              {...register("nama")}
            />
            {errors.nama && <p className="text-xs text-rose-500 mt-1">{errors.nama.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">NIP <span className="text-zinc-400 font-normal lowercase">(opsional)</span></label>
            <Input
              placeholder="Contoh: 198203152008011003"
              maxLength={18}
              className="font-mono"
              {...register("nip")}
            />
            {errors.nip && <p className="text-xs text-rose-500 mt-1">{errors.nip.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Jenis Pegawai</label>
            <select
              {...register("jenisPegawai")}
              className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
            >
              {JENIS_PEGAWAI_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-background text-foreground">{opt.label}</option>
              ))}
            </select>
            {errors.jenisPegawai && <p className="text-xs text-rose-500 mt-1">{errors.jenisPegawai.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Jabatan</label>
            <Input
              placeholder="Contoh: Kepala Bidang Aset"
              {...register("jabatan")}
            />
            {errors.jabatan && <p className="text-xs text-rose-500 mt-1">{errors.jabatan.message}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">Bidang Penempatan</label>
            <select
              {...register("distributionId")}
              className="w-full h-9 rounded-md border border-input bg-background text-foreground px-3 py-1 text-sm shadow-xs focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="" className="bg-background text-foreground">Pilih Bidang</option>
              {distributions.map(d => (
                <option key={d.id} value={d.id} className="bg-background text-foreground">{d.nama}</option>
              ))}
            </select>
            {errors.distributionId && <p className="text-xs text-rose-500 mt-1">{errors.distributionId.message}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsEditOpen(false)} className="cursor-pointer">
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting} className="bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:pointer-events-none">
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Simpan Perubahan"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </div>

    <ConfirmDialog
      isOpen={!!deleteTarget}
      onClose={() => setDeleteTarget(null)}
      onConfirm={handleDeleteConfirmed}
      title={`Hapus Pemegang "${deleteTarget?.name}"?`}
      description="Data pemegang barang ini akan dihapus. Hubungan pemegang dengan barang inventaris terkait akan dinonaktifkan."
      confirmLabel="Ya, Hapus"
      variant="danger"
    />

    <AlertDialog
      isOpen={alertDialog.isOpen}
      onClose={() => setAlertDialog(prev => ({ ...prev, isOpen: false }))}
      title={alertDialog.title}
      description={alertDialog.description}
      variant={alertDialog.variant}
    />
    </>
  );
}
