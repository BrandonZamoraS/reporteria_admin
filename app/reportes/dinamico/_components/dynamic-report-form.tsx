"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { SearchableCombobox } from "@/app/_components/searchable-combobox";
import { MAX_DYNAMIC_REPORT_PHOTOS } from "@/lib/reports/dynamic-report-types";
import {
  createDynamicReportFilename,
  resolveDynamicReportName,
} from "@/lib/reports/dynamic-report-layout";

/* ── Types ────────────────────────────────────────────────── */
type CompanyOption = {
  id: number;
  label: string;
};

type EstablishmentOption = {
  id: number;
  label: string;
};

type ReportProduct = {
  id: string;
  productName: string;
  description: string;
  photos: Blob[];
};

type StoreSection = {
  id: string;
  establishmentId: number | null;
  establishmentName: string;
  products: ReportProduct[];
};

type DynamicReportFormProps = {
  companies: CompanyOption[];
};

/* ── Photo compression via canvas ─────────────────────────── */
function compressPhoto(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);

      const canvas = document.createElement("canvas");
      const maxDim = 1200;
      let { width, height } = img;

      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("No se pudo obtener contexto del canvas"));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error("No se pudo comprimir la imagen"));
          }
        },
        "image/jpeg",
        0.7
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo cargar la imagen"));
    };

    img.src = url;
  });
}

/* ── Component ────────────────────────────────────────────── */
export function DynamicReportForm({ companies }: DynamicReportFormProps) {
  const [companyName, setCompanyName] = useState("");
  const [reportName, setReportName] = useState("");
  const [reportDescription, setReportDescription] = useState("");
  const [sections, setSections] = useState<StoreSection[]>([]);
  const [loading, setLoading] = useState(false);

  // Establishment options (filtered by company)
  const [establishments, setEstablishments] = useState<EstablishmentOption[]>([]);
  const [productSuggestions, setProductSuggestions] = useState<string[]>([]);
  const [establishmentsLoading, setEstablishmentsLoading] = useState(false);

  // Active add-store form state
  const [showAddStore, setShowAddStore] = useState(false);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [newEstablishmentName, setNewEstablishmentName] = useState("");
  const [newProductName, setNewProductName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPhotos, setNewPhotos] = useState<Blob[]>([]);
  const [compressing, setCompressing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fetchRequestIdRef = useRef(0);

  // Create object URLs for photo previews and revoke on cleanup
  const photoPreviewUrls = useMemo(() => {
    return newPhotos.map((photo) => URL.createObjectURL(photo));
  }, [newPhotos]);

  useEffect(() => {
    return () => {
      photoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [photoPreviewUrls]);

  /* ── Company selection ────────────────────────────────── */
  const handleCompanyChange = useCallback(
    async (value: string) => {
      const selected = companies.find((c) => c.label.toLowerCase() === value.trim().toLowerCase());
      const id = selected?.id ?? null;
      setCompanyName(value);
      setSections([]);
      setActiveStoreId(null);
      setShowAddStore(false);
      setNewEstablishmentName("");
      setNewProductName("");
      setNewDescription("");
      setNewPhotos([]);
      setEstablishments([]);
      setProductSuggestions([]);
      const requestId = ++fetchRequestIdRef.current;

      if (id) {
        setEstablishmentsLoading(true);
        try {
          const response = await fetch(
            `/reportes/dinamico/establecimientos?companyId=${id}`
          );
          // Ignore stale responses
          if (requestId !== fetchRequestIdRef.current) return;

          if (response.ok) {
            const data = await response.json();
            if (requestId !== fetchRequestIdRef.current) return;
            const raw = data.establishments as Array<{ id: number; name?: string; label?: string }>;
            setEstablishments(
              raw.map((e) => ({
                id: e.id,
                label: e.label ?? e.name ?? `Establecimiento ${e.id}`,
              }))
            );
            setProductSuggestions((data.products as string[] | undefined) ?? []);
          } else {
            toast.error("No se pudieron cargar los establecimientos.");
          }
        } catch {
          if (requestId !== fetchRequestIdRef.current) return;
          toast.error("Error al conectar con el servidor.");
        } finally {
          if (requestId === fetchRequestIdRef.current) {
            setEstablishmentsLoading(false);
          }
        }
      } else {
        setEstablishmentsLoading(false);
      }
    },
    [companies]
  );

  /* ── Photo file picker ─────────────────────────────────── */
  const handlePhotoSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      if (files.length === 0) return;

      // Filter to only image files
      const imageFiles = files.filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length === 0) {
        toast.error("Solo se permiten imagenes.");
        return;
      }

      const remaining = MAX_DYNAMIC_REPORT_PHOTOS - newPhotos.length;
      if (remaining <= 0) {
        toast.error(`Maximo ${MAX_DYNAMIC_REPORT_PHOTOS} fotos por producto.`);
        return;
      }

      setCompressing(true);
      try {
        const toCompress = imageFiles.slice(0, remaining);
        const compressed = await Promise.all(toCompress.map(compressPhoto));
        setNewPhotos((prev) => [...prev, ...compressed].slice(0, MAX_DYNAMIC_REPORT_PHOTOS));
      } catch {
        toast.error("Error al procesar las imagenes.");
      } finally {
        setCompressing(false);
        // Reset file input
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
      }
    },
    [newPhotos.length]
  );

  const removeNewPhoto = useCallback((index: number) => {
    setNewPhotos((prev) => prev.filter((_, i) => i !== index));
  }, []);

  /* ── Add store ─────────────────────────────────────────── */
  const handleAddStore = useCallback(() => {
    const establishmentName = newEstablishmentName.trim();
    if (!establishmentName) {
      toast.error("Escribe o selecciona un establecimiento.");
      return;
    }
    const knownEstablishment = establishments.find(
      (establishment) => establishment.label.toLowerCase() === establishmentName.toLowerCase()
    );
    const existingStore = sections.find(
      (store) => store.establishmentName.toLowerCase() === establishmentName.toLowerCase()
    );
    const storeId = existingStore?.id ?? crypto.randomUUID();
    if (!existingStore) {
      setSections((prev) => [
        ...prev,
        {
          id: storeId,
          establishmentId: knownEstablishment?.id ?? null,
          establishmentName,
          products: [],
        },
      ]);
    }
    setNewEstablishmentName("");
    setShowAddStore(false);
    setActiveStoreId(storeId);
  }, [newEstablishmentName, establishments, sections]);

  const resetProductDraft = useCallback(() => {
    setNewProductName("");
    setNewDescription("");
    setNewPhotos([]);
    setActiveStoreId(null);
  }, []);

  const handleAddProduct = useCallback(() => {
    if (compressing || !activeStoreId) return;
    if (!newProductName.trim()) {
      toast.error("Escribe o selecciona un producto.");
      return;
    }
    const product: ReportProduct = {
      id: crypto.randomUUID(),
      productName: newProductName.trim(),
      description: newDescription.trim(),
      photos: newPhotos,
    };
    setSections((prev) => prev.map((store) => store.id === activeStoreId
      ? { ...store, products: [...store.products, product] }
      : store));
    resetProductDraft();
  }, [compressing, activeStoreId, newProductName, newDescription, newPhotos, resetProductDraft]);

  const removeSection = useCallback((storeId: string) => {
    setSections((prev) => prev.filter((store) => store.id !== storeId));
    if (activeStoreId === storeId) resetProductDraft();
  }, [activeStoreId, resetProductDraft]);

  /* ── Download PDF ──────────────────────────────────────── */
  const handleDownload = useCallback(async () => {
    if (sections.length === 0) {
      toast.error("Agrega al menos una tienda.");
      return;
    }
    if (sections.some((store) => store.products.length === 0)) {
      toast.error("Agrega al menos un producto en cada tienda o elimina las tiendas vacías.");
      return;
    }
    if (activeStoreId) {
      toast.error("Guarda el producto que estás agregando o cancela antes de descargar.");
      return;
    }

    if (!companyName.trim()) {
      toast.error("Escribe o selecciona una empresa.");
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("companyName", companyName);
      formData.append("reportName", resolveDynamicReportName(reportName));
      formData.append("description", reportDescription);
      formData.append("sectionCount", String(sections.length));

      sections.forEach((section, i) => {
        formData.append(`section.${i}.establishmentId`, String(section.establishmentId));
        formData.append(`section.${i}.establishmentName`, section.establishmentName);
        formData.append(`section.${i}.productCount`, String(section.products.length));
        section.products.forEach((product, j) => {
          const prefix = `section.${i}.product.${j}`;
          formData.append(`${prefix}.productName`, product.productName);
          formData.append(`${prefix}.description`, product.description);
          product.photos.forEach((photo, k) => {
            formData.append(`${prefix}.photo.${k}`, photo, `photo_${i}_${j}_${k}.jpg`);
          });
        });
      });

      const response = await fetch("/reportes/dinamico/pdf", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        toast.error(errorData?.error ?? "Error al generar el PDF.");
        return;
      }

      // Trigger download
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = createDynamicReportFilename(reportName);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      toast.success("PDF generado correctamente.");
    } catch {
      toast.error("Error al conectar con el servidor.");
    } finally {
      setLoading(false);
    }
  }, [companyName, reportDescription, reportName, sections, activeStoreId]);

  /* ── Render ────────────────────────────────────────────── */
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <header className="rounded-[12px] bg-[#DDE2DD] p-3">
        <p className="text-[12px] text-[#5A7984]">Reportes</p>
        <h1 className="text-[20px] font-semibold text-foreground">Reporte Dinamico</h1>
      </header>

      {/* Company selector */}
      <section className="rounded-[12px] border border-[var(--border)] bg-white p-4">
        <label className="mb-1.5 block text-[13px] font-semibold text-[var(--muted)]">
          Empresa
        </label>
        <SearchableCombobox
          items={companies}
          getItemId={(company) => company.id}
          getItemLabel={(company) => company.label}
          inputValue={companyName}
          disabled={compressing || loading}
          onInputValueChange={handleCompanyChange}
          onSelect={() => {}}
          clearOnSelect={false}
          placeholder="Escribe o busca una empresa"
          className="w-full max-w-md"
          fieldClassName="border-[var(--border)] focus-within:border-foreground"
        />
      </section>

      {/* Report description */}
      <section className="rounded-[12px] border border-[var(--border)] bg-white p-4">
        <label className="mb-1.5 block text-[13px] font-semibold text-[var(--muted)]">
          Nombre del reporte
        </label>
        <input
          value={reportName}
          onChange={(e) => setReportName(e.target.value)}
          placeholder="Ej: Reporte de ventas de julio"
          className="mb-4 h-10 w-full max-w-xl rounded-[8px] border border-[var(--border)] bg-white px-3 text-[13px] outline-none focus:border-foreground"
        />

        <label className="mb-1.5 block text-[13px] font-semibold text-[var(--muted)]">
          Descripcion del reporte
        </label>
        <textarea
          value={reportDescription}
          onChange={(e) => setReportDescription(e.target.value)}
          rows={3}
          placeholder="Opcional: describe el proposito de este reporte..."
          className="w-full resize-none rounded-[8px] border border-[var(--border)] bg-white px-3 py-2 text-[13px] outline-none focus:border-foreground"
        />
      </section>

      {/* Each store owns its products and their independent photos. */}
      {sections.length > 0 && <h2 className="text-[14px] font-semibold">Tiendas ({sections.length})</h2>}
      {sections.map((store) => (
        <section key={store.id} className="rounded-[12px] border border-[var(--border)] bg-white p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-semibold text-foreground">{store.establishmentName}</h3>
              <p className="text-[12px] text-[var(--muted)]">{store.products.length} producto(s)</p>
            </div>
            <button
              type="button"
              onClick={() => removeSection(store.id)}
              disabled={compressing || loading}
              className="text-[12px] text-red-600 disabled:opacity-50"
            >Eliminar tienda</button>
          </div>
          <div className="flex flex-col gap-2 border-l-2 border-[#DDE2DD] pl-3">
            {store.products.map((product) => (
              <div key={product.id} className="flex items-start justify-between gap-3 rounded-[8px] bg-[#F4F7F4] p-3">
                <div className="min-w-0 flex-1">
                  <h4 className="text-[13px] font-semibold">{product.productName}</h4>
                  {product.description && <p className="mt-1 whitespace-pre-wrap text-[12px] text-[var(--muted)]">{product.description}</p>}
                  <p className="mt-1 text-[11px] text-[var(--muted)]">{product.photos.length} foto(s) de este producto</p>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setSections((prev) => prev.map((section) => section.id === store.id
                    ? { ...section, products: section.products.filter((item) => item.id !== product.id) }
                    : section))}
                  className="text-[12px] text-red-600 disabled:opacity-50"
                >Eliminar producto</button>
              </div>
            ))}
            {store.products.length === 0 && <p className="text-[12px] text-[var(--muted)]">Agrega los productos de esta tienda. Cada uno tendrá sus propias fotos.</p>}
            {activeStoreId === store.id ? (
              <div className="mt-2 flex flex-col gap-3 rounded-[8px] border border-[var(--border)] p-3">
                <h4 className="text-[13px] font-semibold">Agregar producto a {store.establishmentName}</h4>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] font-semibold text-[var(--muted)]">Producto</span>
                  <SearchableCombobox
                    items={[...new Set(productSuggestions)]}
                    getItemId={(product) => product}
                    getItemLabel={(product) => product}
                    inputValue={newProductName}
                    onInputValueChange={setNewProductName}
                    onSelect={() => {}}
                    clearOnSelect={false}
                    emptyMessage="Sin coincidencias. Puedes usar el nombre escrito."
                    placeholder="Escribe o busca un producto"
                    fieldClassName="focus-within:border-foreground"
                  />
                </label>
                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-[var(--muted)]">
                    Fotos de este producto ({newPhotos.length}/{MAX_DYNAMIC_REPORT_PHOTOS})
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handlePhotoSelect}
                      disabled={compressing || newPhotos.length >= MAX_DYNAMIC_REPORT_PHOTOS}
                      className="mt-2 block max-w-full text-[12px] file:mr-3 file:rounded-[6px] file:border-0 file:bg-[#DDE2DD] file:px-3 file:py-1.5 disabled:opacity-50"
                    />
                  </label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {photoPreviewUrls.map((url, i) => (
                      <div key={url} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`Foto ${i + 1} de ${newProductName || "este producto"}`} className="h-20 w-20 rounded-[6px] border border-[var(--border)] object-cover" />
                        <button
                          type="button"
                          onClick={() => removeNewPhoto(i)}
                          disabled={compressing}
                          aria-label={`Eliminar foto ${i + 1}`}
                          className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-red-500 text-[10px] text-white"
                        >x</button>
                      </div>
                    ))}
                  </div>
                  {compressing && <p className="mt-1 text-[11px] text-[var(--muted)]">Comprimiendo imágenes...</p>}
                </div>
                <label className="block">
                  <span className="mb-1.5 block text-[12px] font-semibold text-[var(--muted)]">Observaciones del producto</span>
                  <textarea
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    rows={2}
                    placeholder="Opcional: observaciones de este producto..."
                    className="w-full rounded-[8px] border border-[var(--border)] px-3 py-2 text-[13px] outline-none focus:border-foreground"
                  />
                </label>
                <div className="flex gap-2">
                  <button type="button" onClick={handleAddProduct} disabled={compressing} className="rounded-[8px] bg-foreground px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50">Guardar producto</button>
                  <button type="button" onClick={resetProductDraft} disabled={compressing} className="rounded-[8px] border border-[var(--border)] px-4 py-2 text-[13px] disabled:opacity-50">Cancelar producto</button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveStoreId(store.id)}
                disabled={activeStoreId !== null || showAddStore || loading}
                className="mt-2 self-start rounded-[8px] border border-[var(--border)] px-4 py-2 text-[13px] font-semibold hover:bg-[#F4F7F4] disabled:opacity-50"
              >+ Agregar producto</button>
            )}
          </div>
        </section>
      ))}

      {companyName.trim() && (
        <section className="rounded-[12px] border border-[var(--border)] bg-white p-4">
          {showAddStore ? (
            <div className="flex flex-col gap-3">
              <h3 className="text-[14px] font-semibold">Agregar tienda</h3>
              <label className="block">
                <span className="mb-1.5 block text-[12px] font-semibold text-[var(--muted)]">Establecimiento</span>
                <SearchableCombobox
                  items={establishments}
                  getItemId={(establishment) => establishment.id}
                  getItemLabel={(establishment) => establishment.label}
                  inputValue={newEstablishmentName}
                  onInputValueChange={setNewEstablishmentName}
                  onSelect={() => {}}
                  clearOnSelect={false}
                  loading={establishmentsLoading}
                  emptyMessage="Sin coincidencias. Puedes usar el nombre escrito."
                  placeholder="Escribe o busca un establecimiento"
                  className="w-full max-w-md"
                  fieldClassName="focus-within:border-foreground"
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={handleAddStore} className="rounded-[8px] bg-foreground px-4 py-2 text-[13px] font-semibold text-white">Agregar tienda</button>
                <button type="button" onClick={() => { setShowAddStore(false); setNewEstablishmentName(""); }} className="rounded-[8px] border border-[var(--border)] px-4 py-2 text-[13px]">Cancelar</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowAddStore(true)}
              disabled={activeStoreId !== null || loading}
              className="rounded-[8px] border border-[var(--border)] px-4 py-2 text-[13px] font-semibold hover:bg-[#F4F7F4] disabled:opacity-50"
            >+ Agregar tienda</button>
          )}
        </section>
      )}

      {/* Download button */}
      {sections.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleDownload}
            disabled={loading || compressing}
            className="rounded-[8px] bg-foreground px-6 py-3 text-[14px] font-semibold text-white disabled:opacity-50"
          >
            {loading ? "Generando..." : "Descargar PDF"}
          </button>
        </div>
      )}
    </div>
  );
}
