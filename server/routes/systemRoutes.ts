import type { Express } from "express";
import {
  FatalAiError,
  checkGeminiConnection,
  getCandidateModels,
  recognizeInvoiceWithGemini,
} from "../../invoiceAi";
import { authConfig } from "../../server-auth";
import { reloadDiskCollections } from "../supabaseStore";
import { extractPdfLines, parseDigitalInvoiceLines } from "../localInvoiceParser";
import { normalizeAiInvoice, validateInvoice } from "../../src/utils/invoiceAiValidation";

/** AI-free reading of a digital (text-layer) PDF. Returns null if it is not a readable digital invoice. */
async function tryLocalPdfRead(fileBase64?: string, mimeType?: string) {
  if (!fileBase64 || mimeType !== "application/pdf") return null;
  try {
    const parsed = parseDigitalInvoiceLines(await extractPdfLines(fileBase64));
    if (!parsed) return null;
    const norm = normalizeAiInvoice(parsed.raw);
    const check = validateInvoice(norm.invoice, norm.issues);
    const warnings = check.issues.filter((i) => i.level !== "info").map((i) => i.message);
    warnings.unshift(
      "AI was unavailable, so this PDF was read directly from its text. Please check the rows against the invoice before saving.",
    );
    return { data: norm.invoice, warnings };
  } catch (e) {
    console.warn("[invoice-local] fallback failed:", (e as any)?.message || e);
    return null;
  }
}

export function registerSystemRoutes(
  app: Express,
  resolveAuth: (req: any) => Promise<any>,
) {
  // Health check endpoint
  app.get("/api/health", async (req, res) => {
    // Anonymous callers only learn that the server is up; configuration details need a valid sign-in.
    const who = await resolveAuth(req).catch(() => null);
    if (!who) return res.json({ status: "ok" });
    res.json({
      status: "ok",
      hasGeminiKey: !!process.env.GEMINI_API_KEY,
      aiModels: getCandidateModels(),
      timestamp: new Date().toISOString(),
    });
  });

  // Admin-only: sends one tiny request to Gemini through the same route invoice reads use.
  app.post("/api/ai/check", async (req, res) => {
    const who = await resolveAuth(req).catch(() => null);
    if (!who || who.r !== "admin") {
      return res.status(403).json({ error: "Only the owner/admin can run this check." });
    }
    const result = await checkGeminiConnection((process.env.GEMINI_API_KEY || "").trim());
    return res.json({ ...result, localPdfFallback: true });
  });

  app.post("/api/admin/reload-disk", async (req, res) => {
    if (authConfig().required) {
      const who = (req as any).authUser || (await resolveAuth(req).catch(() => null));
      if (!who) {
        return res
          .status(401)
          .json({ ok: false, error: "Sign in required.", code: "AUTH_REQUIRED" });
      }
      if (who.r === "salesman") {
        return res.status(403).json({
          ok: false,
          error: "Only the administrator can do this.",
          code: "ADMIN_ONLY",
        });
      }
    }

    try {
      const collections = reloadDiskCollections();
      res.json({ ok: true, keys: Object.keys(collections) });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });

  // AI Invoice Recognition Endpoint (Image, PDF, or text/CSV/Excel content).
  app.post("/api/recognize-invoice", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, textContent } = req.body || {};

      if (!fileBase64 && !textContent) {
        return res.status(400).json({
          error: "Please provide fileBase64 or textContent of the invoice.",
        });
      }

      const apiKey = (process.env.GEMINI_API_KEY || "").trim();
      if (!apiKey) {
        const local = await tryLocalPdfRead(fileBase64, mimeType);
        if (local) {
          return res.json({ success: true, data: local.data, warnings: local.warnings, repaired: false, rawModel: "local-pdf-text" });
        }
        return res.status(503).json({
          error:
            "GEMINI_API_KEY is not configured on the server. Please add your GEMINI_API_KEY in the environment settings.",
          fallbackAvailable: true,
        });
      }

      const result = await recognizeInvoiceWithGemini({
        apiKey,
        fileBase64,
        mimeType,
        fileName,
        textContent,
      });

      return res.json({
        success: true,
        data: result.data,
        warnings: result.warnings,
        repaired: result.repaired,
        rawModel: result.model,
      });
    } catch (error: any) {
      console.error("Invoice recognition error:", error);
      // Gemini unreachable / blocked / busy: a digital PDF can still be read without AI.
      const local = await tryLocalPdfRead(req.body?.fileBase64, req.body?.mimeType);
      if (local) {
        return res.json({ success: true, data: local.data, warnings: local.warnings, repaired: false, rawModel: "local-pdf-text" });
      }
      const status = error instanceof FatalAiError ? error.status : 500;
      const isTemporary =
        status === 503 ||
        status === 429 ||
        /high demand|busy|unavailable|quota|temporar/i.test(
          error?.message || "",
        );
      return res.status(isTemporary ? 503 : status).json({
        error: error?.message || "Failed to process invoice with AI",
        isTemporary,
        fallbackAvailable: true,
      });
    }
  });
}
