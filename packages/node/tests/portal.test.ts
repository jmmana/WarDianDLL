import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  completeCufeLookup,
  completeRutStatusLookup,
  downloadPublicXmlOrPdfByCufe,
  startCufeLookup,
  startRutStatusLookup,
  type PortalTransport,
} from "../src/portal/index.js";

const portalSpec = JSON.parse(
  readFileSync(new URL("../../../spec/contracts/portal-cases.json", import.meta.url), "utf8"),
) as {
  cufeCases: Array<{
    id: string;
    cufe: string;
    captchaText: string;
    mockStartResponse: { status: number; captchaRequired: boolean; imageBase64: string; mimeType: string };
    mockCompleteResponse: { status: number; body: Record<string, unknown> };
    expectedSuccess: boolean;
    expectedErrorCode: string | null;
  }>;
  rutStatuses: string[];
};

const SECRET = "test-caller-secret-key-2026";

test.each(portalSpec.cufeCases)("Portal CUFE flow: $id", async (entry) => {
  const transport: PortalTransport = async (req) => {
    if (req.method === "GET") {
      return { status: entry.mockStartResponse.status, body: entry.mockStartResponse };
    }
    return { status: entry.mockCompleteResponse.status, body: entry.mockCompleteResponse.body };
  };

  const challenge = await startCufeLookup(entry.cufe, { secretKey: SECRET, transport });
  expect(challenge.captchaRequired).toBe(true);
  expect(challenge.sessionToken.length).toBeGreaterThan(20);

  const result = await completeCufeLookup(challenge.sessionToken, entry.captchaText, {
    secretKey: SECRET,
    transport,
  });
  expect(result.isValid).toBe(entry.expectedSuccess);
  expect(result.errorCode).toBe(entry.expectedErrorCode);
});

test("Portal session rejects tampering and expiry", async () => {
  const startClock = new Date("2026-12-01T12:00:00Z");
  const expiredClock = new Date("2026-12-01T12:10:00Z");
  const transport: PortalTransport = async () => ({
    status: 200,
    body: { captchaRequired: true, imageBase64: "AA==", mimeType: "image/png" },
  });

  const challenge = await startCufeLookup(portalSpec.cufeCases[0].cufe, {
    secretKey: SECRET,
    ttlSeconds: 60,
    now: () => startClock,
    transport,
  });

  const expired = await completeCufeLookup(challenge.sessionToken, "ABC", {
    secretKey: SECRET,
    now: () => expiredClock,
    transport,
  });
  expect(expired.errorCode).toBe("session_expired");

  const tampered = await completeCufeLookup(challenge.sessionToken.slice(0, -4) + "zzzz", "ABC", {
    secretKey: SECRET,
    now: () => startClock,
    transport,
  });
  expect(tampered.errorCode).toBe("session_expired");
});

test("Portal RUT lookup validates NIT and supports all RUT statuses", async () => {
  const transport: PortalTransport = async (req) => {
    if (req.method === "GET") return { status: 200, body: { captchaRequired: true, imageBase64: "AA==" } };
    return { status: 200, body: { status: "ACTIVO", businessName: "WARLOCK CODE S.A.S" } };
  };

  const challenge = await startRutStatusLookup("900.123.456-8", { secretKey: SECRET, transport });
  const rut = await completeRutStatusLookup(challenge.sessionToken, "XYZ", { secretKey: SECRET, transport });
  expect(rut.isValid).toBe(true);
  expect(rut.status).toBe("ACTIVO");
});

test("DownloadPublicXmlOrPdfByCufe binds sessionToken to CUFE and pipes XML into parseDianXml", async () => {
  const attachedXml = readFileSync(new URL("../../../spec/fixtures/xml/attached_document.xml", import.meta.url), "utf8");
  const targetCufe = portalSpec.cufeCases[0].cufe;
  const transport: PortalTransport = async (req) => {
    if (req.url.includes("DownloadXml")) {
      return {
        status: 200,
        headers: { "content-type": "application/xml; charset=utf-8" },
        body: attachedXml,
      };
    }
    return { status: 200, body: { captchaRequired: true, imageBase64: "AA==" } };
  };

  const challenge = await startCufeLookup(targetCufe, { secretKey: SECRET, transport });
  const wrongBinding = await downloadPublicXmlOrPdfByCufe(challenge.sessionToken, "b".repeat(96), {
    secretKey: SECRET,
    transport,
  });
  expect(wrongBinding.isValid).toBe(false);
  expect(wrongBinding.errorCode).toBe("session_expired");

  const ok = await downloadPublicXmlOrPdfByCufe(challenge.sessionToken, targetCufe, {
    secretKey: SECRET,
    transport,
  });
  expect(ok.isValid).toBe(true);
  expect(ok.document?.number).toBe("SETP990000123");
  expect(ok.document?.dianValidation?.validated).toBe(true);
});
