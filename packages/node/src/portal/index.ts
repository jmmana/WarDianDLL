import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DianError, type CaptchaChallenge, type DianDocument, type DianErrorCode } from "../core/index.js";
import { validateNit } from "../nit/index.js";
import { parseDianXml } from "../xml/index.js";

export type RutStatus = "ACTIVO" | "SUSPENDIDO" | "CANCELADO" | "NO INSCRITO";

export interface PortalTransportRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface PortalTransportResponse {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export type PortalTransport = (request: PortalTransportRequest) => Promise<PortalTransportResponse>;

export interface PortalOptions {
  secretKey: string;
  transport: PortalTransport;
  ttlSeconds?: number;
  userAgent?: string;
  maxDownloadBytes?: number;
  now?: () => Date;
}

export interface CufeLookupResult {
  isValid: boolean;
  cufe: string;
  documentStatus: string | null;
  events: Array<{ code: string; name: string; date: string }>;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

export interface RutStatusLookupResult {
  isValid: boolean;
  nit: string;
  status: RutStatus | null;
  businessName: string | null;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

export interface PublicDownloadResult {
  isValid: boolean;
  cufe: string;
  contentType: string | null;
  document: DianDocument | null;
  rawBytes: Uint8Array | null;
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

interface SessionPayload {
  kind: "cufe" | "rut";
  target: string;
  portalSessionId: string;
  expiresAt: string;
  validated: boolean;
}

const DEFAULT_TTL_SECONDS = 300;
const DEFAULT_MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_DOWNLOAD_TYPES = new Set(["application/xml", "text/xml", "application/pdf"]);

function deriveAesKey(secretKey: string): Buffer {
  if (!secretKey || secretKey.trim().length < 8) {
    throw new DianError("invalid_input", "Caller-supplied portal secretKey (min 8 chars) is required.");
  }
  return createHash("sha256").update(secretKey, "utf8").digest();
}

export function encryptSessionToken(payload: SessionPayload, secretKey: string): string {
  const key = deriveAesKey(secretKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function decryptSessionToken(token: string, secretKey: string, now: Date): SessionPayload {
  try {
    const key = deriveAesKey(secretKey);
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) {
      throw new DianError("session_expired", "Malformed or invalid sessionToken.");
    }
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(json) as SessionPayload;
    if (new Date(parsed.expiresAt).getTime() <= now.getTime()) {
      throw new DianError("session_expired", "Portal sessionToken has expired.");
    }
    return parsed;
  } catch (err) {
    if (err instanceof DianError) throw err;
    throw new DianError("session_expired", "Portal sessionToken is invalid or tampered.");
  }
}

function buildHeaders(options: PortalOptions): Record<string, string> {
  return {
    "User-Agent": options.userAgent ?? "WarDianDLL/0.1.0 (+https://github.com/jmmana/WarDianDLL)",
    Accept: "application/json",
  };
}

export async function startCufeLookup(cufe: string, options: PortalOptions): Promise<CaptchaChallenge> {
  const cleanCufe = cufe.trim();
  if (!/^[0-9a-fA-F]{96}$/.test(cleanCufe)) {
    throw new DianError("invalid_input", "CUFE/CUDE must be a 96-char hex SHA-384 string.");
  }
  const now = (options.now ?? (() => new Date()))();
  const ttl = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();

  const res = await options.transport({
    method: "GET",
    url: `https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=${encodeURIComponent(cleanCufe)}`,
    headers: buildHeaders(options),
  });
  if (res.status >= 500 || res.status === 0) {
    throw new DianError("portal_unavailable", "DIAN CUFE portal is currently unavailable.");
  }

  const body = (res.body ?? {}) as Record<string, unknown>;
  const sessionToken = encryptSessionToken(
    {
      kind: "cufe",
      target: cleanCufe.toLowerCase(),
      portalSessionId: String(body.portalSessionId ?? randomBytes(8).toString("hex")),
      expiresAt,
      validated: false,
    },
    options.secretKey,
  );

  return {
    sessionToken,
    captchaRequired: Boolean(body.captchaRequired ?? true),
    imageBase64: typeof body.imageBase64 === "string" ? body.imageBase64 : null,
    mimeType: typeof body.mimeType === "string" ? body.mimeType : "image/png",
    expiresAt,
  };
}

export async function completeCufeLookup(
  sessionToken: string,
  captchaText: string,
  options: PortalOptions,
): Promise<CufeLookupResult> {
  const now = (options.now ?? (() => new Date()))();
  let session: SessionPayload;
  try {
    session = decryptSessionToken(sessionToken, options.secretKey, now);
  } catch (err) {
    const code = err instanceof DianError ? err.code : "session_expired";
    return {
      isValid: false,
      cufe: "",
      documentStatus: null,
      events: [],
      errorCode: code,
      errorMessage: err instanceof Error ? err.message : "Invalid session.",
    };
  }
  if (session.kind !== "cufe") {
    return {
      isValid: false,
      cufe: "",
      documentStatus: null,
      events: [],
      errorCode: "session_expired",
      errorMessage: "Session token is not bound to a CUFE lookup.",
    };
  }

  const res = await options.transport({
    method: "POST",
    url: "https://catalogo-vpfe.dian.gov.co/document/searchqr",
    headers: buildHeaders(options),
    body: {
      documentkey: session.target,
      portalSessionId: session.portalSessionId,
      captchaText,
    },
  });

  if (res.status === 400) {
    return {
      isValid: false,
      cufe: session.target,
      documentStatus: null,
      events: [],
      errorCode: "captcha_rejected",
      errorMessage: "CAPTCHA solution rejected by portal.",
    };
  }
  if (res.status === 404) {
    return {
      isValid: false,
      cufe: session.target,
      documentStatus: null,
      events: [],
      errorCode: "document_not_found",
      errorMessage: "Document not found in DIAN portal.",
    };
  }
  if (res.status >= 500 || res.status < 200) {
    return {
      isValid: false,
      cufe: session.target,
      documentStatus: null,
      events: [],
      errorCode: "portal_unavailable",
      errorMessage: "DIAN portal returned an upstream error.",
    };
  }

  const body = (res.body ?? {}) as Record<string, unknown>;
  if (body.found === false) {
    return {
      isValid: false,
      cufe: session.target,
      documentStatus: null,
      events: [],
      errorCode: "document_not_found",
      errorMessage: "Document not found in DIAN portal.",
    };
  }

  return {
    isValid: true,
    cufe: session.target,
    documentStatus: typeof body.documentStatus === "string" ? body.documentStatus : "Validado",
    events: Array.isArray(body.events)
      ? (body.events as Array<{ code: string; name: string; date: string }>)
      : [],
    errorCode: null,
    errorMessage: null,
  };
}

export async function startRutStatusLookup(nit: string, options: PortalOptions): Promise<CaptchaChallenge> {
  const check = validateNit(nit);
  if (!check.isValid || !check.cleanNit) {
    throw new DianError(check.errorCode ?? "invalid_nit", check.errorMessage ?? "Invalid NIT.");
  }

  const now = (options.now ?? (() => new Date()))();
  const ttl = options.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();

  const res = await options.transport({
    method: "GET",
    url: "https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces",
    headers: buildHeaders(options),
  });
  if (res.status >= 500) {
    throw new DianError("portal_unavailable", "DIAN RUT portal is unavailable.");
  }
  const body = (res.body ?? {}) as Record<string, unknown>;
  const sessionToken = encryptSessionToken(
    {
      kind: "rut",
      target: check.cleanNit,
      portalSessionId: String(body.portalSessionId ?? randomBytes(8).toString("hex")),
      expiresAt,
      validated: false,
    },
    options.secretKey,
  );

  return {
    sessionToken,
    captchaRequired: Boolean(body.captchaRequired ?? true),
    imageBase64: typeof body.imageBase64 === "string" ? body.imageBase64 : null,
    mimeType: typeof body.mimeType === "string" ? body.mimeType : "image/png",
    expiresAt,
  };
}

export async function completeRutStatusLookup(
  sessionToken: string,
  captchaText: string,
  options: PortalOptions,
): Promise<RutStatusLookupResult> {
  const now = (options.now ?? (() => new Date()))();
  let session: SessionPayload;
  try {
    session = decryptSessionToken(sessionToken, options.secretKey, now);
  } catch (err) {
    return {
      isValid: false,
      nit: "",
      status: null,
      businessName: null,
      errorCode: err instanceof DianError ? err.code : "session_expired",
      errorMessage: err instanceof Error ? err.message : "Invalid session.",
    };
  }
  if (session.kind !== "rut") {
    return {
      isValid: false,
      nit: "",
      status: null,
      businessName: null,
      errorCode: "session_expired",
      errorMessage: "Session token is not bound to a RUT lookup.",
    };
  }

  const res = await options.transport({
    method: "POST",
    url: "https://muisca.dian.gov.co/WebRutMuisca/DefConsultaEstadoRUT.faces",
    headers: buildHeaders(options),
    body: {
      nit: session.target,
      portalSessionId: session.portalSessionId,
      captchaText,
    },
  });

  if (res.status === 400) {
    return {
      isValid: false,
      nit: session.target,
      status: null,
      businessName: null,
      errorCode: "captcha_rejected",
      errorMessage: "CAPTCHA rejected by RUT portal.",
    };
  }
  if (res.status >= 500 || res.status < 200) {
    return {
      isValid: false,
      nit: session.target,
      status: null,
      businessName: null,
      errorCode: "portal_unavailable",
      errorMessage: "DIAN RUT portal unavailable.",
    };
  }

  const body = (res.body ?? {}) as Record<string, unknown>;
  const status = (typeof body.status === "string" ? body.status : "NO INSCRITO") as RutStatus;
  return {
    isValid: true,
    nit: session.target,
    status,
    businessName: typeof body.businessName === "string" ? body.businessName : null,
    errorCode: null,
    errorMessage: null,
  };
}

export async function downloadPublicXmlOrPdfByCufe(
  sessionToken: string,
  cufe: string,
  options: PortalOptions,
): Promise<PublicDownloadResult> {
  const cleanCufe = cufe.trim().toLowerCase();
  const now = (options.now ?? (() => new Date()))();
  let session: SessionPayload;
  try {
    session = decryptSessionToken(sessionToken, options.secretKey, now);
  } catch (err) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: null,
      document: null,
      rawBytes: null,
      errorCode: err instanceof DianError ? err.code : "session_expired",
      errorMessage: err instanceof Error ? err.message : "Invalid session.",
    };
  }

  if (session.kind !== "cufe" || session.target !== cleanCufe) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: null,
      document: null,
      rawBytes: null,
      errorCode: "session_expired",
      errorMessage: "Session token is not bound to the requested CUFE.",
    };
  }

  const res = await options.transport({
    method: "GET",
    url: `https://catalogo-vpfe.dian.gov.co/Document/DownloadXml?trackId=${encodeURIComponent(cleanCufe)}`,
    headers: buildHeaders(options),
  });

  if (res.status === 404) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: null,
      document: null,
      rawBytes: null,
      errorCode: "document_not_found",
      errorMessage: "Public document not found.",
    };
  }
  if (res.status >= 500 || res.status < 200) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: null,
      document: null,
      rawBytes: null,
      errorCode: "portal_unavailable",
      errorMessage: "DIAN portal unavailable during download.",
    };
  }

  const rawContentType = (res.headers?.["content-type"] ?? res.headers?.["Content-Type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_DOWNLOAD_TYPES.has(rawContentType)) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: rawContentType || null,
      document: null,
      rawBytes: null,
      errorCode: "portal_unavailable",
      errorMessage: `Unexpected Content-Type from portal: ${rawContentType}`,
    };
  }

  const maxBytes = options.maxDownloadBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;
  const rawBytes =
    res.body instanceof Uint8Array
      ? res.body
      : Buffer.from(typeof res.body === "string" ? res.body : JSON.stringify(res.body), "utf8");

  if (rawBytes.byteLength > maxBytes) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: rawContentType,
      document: null,
      rawBytes: null,
      errorCode: "invalid_xml",
      errorMessage: "Downloaded payload exceeds maxDownloadBytes.",
    };
  }

  if (rawContentType === "application/pdf") {
    return {
      isValid: true,
      cufe: cleanCufe,
      contentType: rawContentType,
      document: null,
      rawBytes,
      errorCode: null,
      errorMessage: null,
    };
  }

  try {
    const xml = Buffer.from(rawBytes).toString("utf8");
    const document = parseDianXml(xml);
    return {
      isValid: true,
      cufe: cleanCufe,
      contentType: rawContentType,
      document,
      rawBytes,
      errorCode: null,
      errorMessage: null,
    };
  } catch (err) {
    return {
      isValid: false,
      cufe: cleanCufe,
      contentType: rawContentType,
      document: null,
      rawBytes: null,
      errorCode: err instanceof DianError ? err.code : "invalid_xml",
      errorMessage: err instanceof Error ? err.message : "Downloaded XML failed validation.",
    };
  }
}
