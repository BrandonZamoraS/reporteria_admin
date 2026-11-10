import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentUserProfile } from "@/lib/auth/profile";
import { logAuditAction } from "@/lib/audit/log";
import {
  buildDynamicReportPdf,
  type DynamicReportProductInput,
  type DynamicReportSectionInput,
} from "@/lib/reports/dynamic-report-pdf";
import { MAX_DYNAMIC_REPORT_PHOTOS } from "@/lib/reports/dynamic-report-types";
import {
  createDynamicReportFilename,
  resolveDynamicReportName,
} from "@/lib/reports/dynamic-report-layout";

export const runtime = "nodejs";

/* ── Helper: format current date ──────────────────────────── */
function formatNow(): string {
  const now = new Date();
  return now.toLocaleString("es-MX", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/* ── Helper: safe positive integer parse ──────────────────── */
function safeParsePositiveInt(value: FormDataEntryValue | null): number | null {
  if (value === null || typeof value !== "string") return null;
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/* ── Helper: safe string extraction ───────────────────────── */
function safeGetString(value: FormDataEntryValue | null, fallback: string = ""): string {
  if (value === null || typeof value !== "string") return fallback;
  return value;
}

export async function POST(request: NextRequest) {
  /* ── Auth check (admin only) ─────────────────────────── */
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  const profile = await getCurrentUserProfile(user.id);
  if (!profile || profile.role !== "admin") {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  /* ── Parse FormData ──────────────────────────────────── */
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "FormData invalido" }, { status: 400 });
  }

  const companyName = safeGetString(formData.get("companyName"), "Sin empresa");
  const reportName = resolveDynamicReportName(safeGetString(formData.get("reportName"), ""));
  const description = safeGetString(formData.get("description"), "");
  const sectionCount = safeParsePositiveInt(formData.get("sectionCount")) ?? 0;

  if (!companyName.trim()) {
    return NextResponse.json({ error: "Empresa requerida" }, { status: 400 });
  }

  if (sectionCount === 0) {
    return NextResponse.json(
      { error: "Se requiere al menos una tienda" },
      { status: 400 }
    );
  }

  /* ── Parse sections ──────────────────────────────────── */
  const sections: DynamicReportSectionInput[] = [];

  for (let i = 0; i < sectionCount; i++) {
    const establishmentId = safeParsePositiveInt(formData.get(`section.${i}.establishmentId`));
    const establishmentName = safeGetString(
      formData.get(`section.${i}.establishmentName`)
    ).trim();
    const productCount = safeParsePositiveInt(formData.get(`section.${i}.productCount`));

    if (!establishmentName) {
      return NextResponse.json(
        { error: `Nombre requerido para la tienda ${i + 1}` },
        { status: 400 }
      );
    }

    if (!productCount) {
      return NextResponse.json(
        { error: `Se requiere al menos un producto en la tienda ${i + 1}` },
        { status: 400 }
      );
    }

    const products: DynamicReportProductInput[] = [];
    for (let j = 0; j < productCount; j++) {
      const productPrefix = `section.${i}.product.${j}`;
      const productName = safeGetString(formData.get(`${productPrefix}.productName`)).trim();
      const productDescription = safeGetString(formData.get(`${productPrefix}.description`));

      if (!productName) {
        return NextResponse.json(
          { error: `Nombre requerido para el producto ${j + 1} de la tienda ${i + 1}` },
          { status: 400 }
        );
      }

      // Keep each product's photos separate within its store.
      const photoBuffers: Buffer[] = [];
      for (let k = 0; k < MAX_DYNAMIC_REPORT_PHOTOS; k++) {
        const photo = formData.get(`${productPrefix}.photo.${k}`);
        if (photo && photo instanceof File && photo.size > 0) {
          if (!photo.type.startsWith("image/")) {
            continue;
          }
          const arrayBuffer = await photo.arrayBuffer();
          photoBuffers.push(Buffer.from(arrayBuffer));
        }
      }

      products.push({ productName, description: productDescription, photoBuffers });
    }

    sections.push({
      establishmentId,
      establishmentName,
      products,
    });
  }

  /* ── Generate PDF ────────────────────────────────────── */
  try {
    const pdfBuffer = await buildDynamicReportPdf({
      title: reportName,
      companyName,
      description,
      generatedAt: formatNow(),
      sections,
    });

    await logAuditAction(supabase, {
      action: "EXPORT_PDF",
      description: `Exporto PDF: ${reportName} - ${companyName}`,
    });

    return new Response(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${createDynamicReportFilename(reportName)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "No se pudo generar el reporte.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
