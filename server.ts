import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  calculateVerificationDigit,
  extractPaymentAndRefs,
  extractTaxesBreakdown,
  lookupCatalogCode,
  normalizeNit,
  parseDianXml,
  parseQrUrl,
  validateNit,
  validateXmlStructure,
  verifyCufeOrCude,
  verifyOfficialSigningCertificates,
  type CufeVerificationInput,
  type NitFormat,
} from "./packages/node/src/index.js";

interface ContractCase {
  nit: string;
  dv: number | null;
  valid: boolean;
  expectedDv: number | null;
  clean: string | null;
  error: string | null;
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const VALID_FORMATS = new Set<NitFormat>([
  "digitsOnly",
  "withDvHyphen",
  "withDvCompact",
  "thousandsFormatted",
]);

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > 262144) {
        reject(new RangeError("Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        if (!raw) {
          resolve({});
          return;
        }
        const parsed = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          reject(new SyntaxError("Expected a JSON object."));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });

    req.on("error", reject);
  });
}

function loadIndexHtml(): string {
  return readFileSync(path.resolve(process.cwd(), "public/index.html"), "utf8");
}

function loadContractCases(): ContractCase[] {
  const raw = readFileSync(path.resolve(process.cwd(), "spec/contracts/nit-cases.json"), "utf8");
  return JSON.parse(raw) as ContractCase[];
}

const server = createServer(async (req, res) => {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    try {
      const html = loadIndexHtml();
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": Buffer.byteLength(html),
      });
      res.end(html);
    } catch {
      sendJson(res, 500, { error: "Unable to load workbench page." });
    }
    return;
  }

  if (method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      package: "@warlockcode/dian-helper",
      version: "0.1.0",
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/contracts") {
    try {
      const cases = loadContractCases();
      const results = cases.map((entry) => {
        const actual = validateNit(entry.nit, entry.dv ?? undefined);
        const passed =
          actual.isValid === entry.valid &&
          (actual.expectedDv ?? null) === entry.expectedDv &&
          (actual.cleanNit ?? null) === entry.clean &&
          (actual.errorCode ?? null) === entry.error;
        return {
          expected: entry,
          actual,
          passed,
        };
      });
      sendJson(res, 200, {
        total: results.length,
        passedCount: results.filter((r) => r.passed).length,
        results,
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Failed to load contract cases.",
      });
    }
    return;
  }

  if (method === "GET" && url.pathname === "/api/sample-xml") {
    const sample = readFileSync(path.resolve(process.cwd(), "spec/fixtures/xml/invoice_standard.xml"), "utf8");
    sendJson(res, 200, { xml: sample });
    return;
  }

  if (method === "POST" && url.pathname === "/api/nit/validate") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.nit !== "string") {
        sendJson(res, 400, { error: "Field 'nit' must be a string." });
        return;
      }
      let dv: number | undefined;
      if (body.dv !== undefined && body.dv !== null && body.dv !== "") {
        if (typeof body.dv !== "number") {
          sendJson(res, 400, { error: "Field 'dv' must be a number when provided." });
          return;
        }
        dv = body.dv;
      }
      sendJson(res, 200, validateNit(body.nit, dv));
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Invalid request payload.",
      });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/nit/calculate-dv") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.nit !== "string") {
        sendJson(res, 400, { error: "Field 'nit' must be a string." });
        return;
      }
      const dv = calculateVerificationDigit(body.nit);
      sendJson(res, 200, { nit: body.nit, dv });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Invalid NIT input.",
      });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/nit/normalize") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.nit !== "string") {
        sendJson(res, 400, { error: "Field 'nit' must be a string." });
        return;
      }
      const format = (body.format ?? "digitsOnly") as NitFormat;
      if (!VALID_FORMATS.has(format)) {
        sendJson(res, 400, { error: "Unknown NIT format." });
        return;
      }
      const normalized = normalizeNit(body.nit, format);
      sendJson(res, 200, { nit: body.nit, format, normalized });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Invalid NIT input.",
      });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/qr/parse") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.qr !== "string") {
        sendJson(res, 400, { error: "Field 'qr' must be a string." });
        return;
      }
      sendJson(res, 200, parseQrUrl(body.qr));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid QR payload." });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/cufe/verify") {
    try {
      const body = await readJsonBody(req);
      const input = body.input as CufeVerificationInput;
      const expectedHash = String(body.expectedHash ?? "");
      sendJson(res, 200, verifyCufeOrCude(input, expectedHash, { debug: true }));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid CUFE payload." });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/xml/parse") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.xml !== "string") {
        sendJson(res, 400, { error: "Field 'xml' must be a string." });
        return;
      }
      const structure = validateXmlStructure(body.xml);
      if (!structure.isValid) {
        sendJson(res, 200, { structure, document: null });
        return;
      }
      const document = parseDianXml(body.xml);
      const taxBreakdown = extractTaxesBreakdown(document);
      const paymentAndRefs = extractPaymentAndRefs(body.xml);
      sendJson(res, 200, { structure, document, taxBreakdown, paymentAndRefs });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid XML payload." });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/catalogs/lookup") {
    try {
      const body = await readJsonBody(req);
      const catalog = String(body.catalog ?? "");
      const code = String(body.code ?? "");
      sendJson(res, 200, lookupCatalogCode(catalog, code));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid catalog request." });
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/security/verify") {
    try {
      const body = await readJsonBody(req);
      if (typeof body.xml !== "string") {
        sendJson(res, 400, { error: "Field 'xml' must be a string." });
        return;
      }
      sendJson(res, 200, verifyOfficialSigningCertificates(body.xml));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid security request." });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`WarDianDLL server listening on http://${HOST}:${PORT}`);
});
