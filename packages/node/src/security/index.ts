import { X509Certificate, createHash, createVerify } from "node:crypto";
import { DianError, type DianErrorCode } from "../core/index.js";
import { parseXmlTree, UBL_NS, type XmlNode } from "../xml/index.js";

const XMLDSIG_NS = "http://www.w3.org/2000/09/xmldsig#";

const ALLOWED_C14N = new Set([
  "http://www.w3.org/2001/10/xml-exc-c14n#",
  "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
]);

const ALLOWED_TRANSFORMS = new Set([
  "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
  "http://www.w3.org/2001/10/xml-exc-c14n#",
  "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
]);

const DIGEST_ALGORITHMS: Record<string, string> = {
  "http://www.w3.org/2001/04/xmlenc#sha256": "sha256",
  "http://www.w3.org/2001/04/xmldsig-more#sha384": "sha384",
  "http://www.w3.org/2001/04/xmlenc#sha512": "sha512",
};

const SIG_ALGORITHMS: Record<string, string> = {
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": "RSA-SHA256",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384": "RSA-SHA384",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512": "RSA-SHA512",
};

export interface ReferenceCheckResult {
  uri: string;
  digestValid: boolean;
  expectedDigest: string;
  computedDigest: string;
}

export interface SignatureVerificationOptions {
  verifySignatureValue?: boolean;
  referenceDate?: Date;
  trustedCaPems?: readonly string[];
}

export interface SignatureVerificationResult {
  isValid: boolean;
  signerSubject: string | null;
  signerIssuer: string | null;
  serialNumber: string | null;
  thumbprint: string | null;
  validFrom: string | null;
  validTo: string | null;
  chainTrusted: boolean | null;
  referenceResults: ReferenceCheckResult[];
  errorCode: DianErrorCode | null;
  errorMessage: string | null;
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

function escapeText(val: string): string {
  return val.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
}

function serializeC14n(node: XmlNode, skipNode?: XmlNode, parentRenderedNs: Record<string, string> = {}): string {
  if (node === skipNode) return "";

  const nsDecls: Array<[string, string]> = [];
  const attrs: Array<[string, string]> = [];
  const nextRenderedNs = { ...parentRenderedNs };

  for (const [k, v] of Object.entries(node.attributes)) {
    if (k === "xmlns" || k.startsWith("xmlns:")) {
      const prefix = k === "xmlns" ? "" : k.slice(6);
      if (parentRenderedNs[prefix] !== v) {
        nsDecls.push([k, v]);
        nextRenderedNs[prefix] = v;
      }
    } else {
      attrs.push([k, v]);
    }
  }

  // Ensure node's own namespace prefix is declared if not already rendered
  if (node.namespaceUri) {
    const colon = node.rawTag.indexOf(":");
    const ownPrefix = colon === -1 ? "" : node.rawTag.slice(0, colon);
    if (nextRenderedNs[ownPrefix] !== node.namespaceUri) {
      const attrName = ownPrefix === "" ? "xmlns" : `xmlns:${ownPrefix}`;
      nsDecls.push([attrName, node.namespaceUri]);
      nextRenderedNs[ownPrefix] = node.namespaceUri;
    }
  }

  nsDecls.sort((a, b) => a[0].localeCompare(b[0]));
  attrs.sort((a, b) => a[0].localeCompare(b[0]));

  const attrStr = [...nsDecls, ...attrs]
    .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
    .join("");

  const childrenStr = node.children
    .map((c) => serializeC14n(c, skipNode, nextRenderedNs))
    .join("");
  const textStr = node.text ? escapeText(node.text) : "";

  return `<${node.rawTag}${attrStr}>${textStr}${childrenStr}</${node.rawTag}>`;
}

function findDirectSignature(root: XmlNode): XmlNode | null {
  for (const c of root.children) {
    if (c.localName === "Signature" && c.namespaceUri === XMLDSIG_NS) return c;
  }
  return null;
}

function findAnySignature(node: XmlNode): XmlNode | null {
  if (node.localName === "Signature" && node.namespaceUri === XMLDSIG_NS) return node;
  for (const c of node.children) {
    const found = findAnySignature(c);
    if (found) return found;
  }
  return null;
}

function findChild(node: XmlNode | null, localName: string, ns?: string): XmlNode | null {
  if (!node) return null;
  return node.children.find((c) => c.localName === localName && (!ns || c.namespaceUri === ns)) ?? null;
}

function failSig(
  errorCode: DianErrorCode,
  errorMessage: string,
  partial: Partial<SignatureVerificationResult> = {},
): SignatureVerificationResult {
  return {
    isValid: false,
    signerSubject: partial.signerSubject ?? null,
    signerIssuer: partial.signerIssuer ?? null,
    serialNumber: partial.serialNumber ?? null,
    thumbprint: partial.thumbprint ?? null,
    validFrom: partial.validFrom ?? null,
    validTo: partial.validTo ?? null,
    chainTrusted: partial.chainTrusted ?? null,
    referenceResults: partial.referenceResults ?? [],
    errorCode,
    errorMessage,
  };
}

export function verifyOfficialSigningCertificates(
  xmlContent: string,
  options: SignatureVerificationOptions = {},
): SignatureVerificationResult {
  let root: XmlNode;
  try {
    root = parseXmlTree(xmlContent);
  } catch (err) {
    if (err instanceof DianError) return failSig(err.code, err.message);
    return failSig("invalid_xml", "Malformed XML.");
  }

  const directSig = findDirectSignature(root);
  const anySig = directSig ?? findAnySignature(root);
  if (!anySig) {
    return failSig("signature_missing", "No ds:Signature element found.");
  }
  // Anti-wrapping rule: ds:Signature must be a direct child of the signed root document
  if (!directSig) {
    return failSig(
      "signature_invalid",
      "Possible XML signature wrapping detected: ds:Signature is not bound to the document root.",
    );
  }

  const signedInfo = findChild(directSig, "SignedInfo", XMLDSIG_NS);
  const sigValueNode = findChild(directSig, "SignatureValue", XMLDSIG_NS);
  const keyInfo = findChild(directSig, "KeyInfo", XMLDSIG_NS);
  const x509Data = findChild(keyInfo, "X509Data", XMLDSIG_NS);
  const x509CertNode = findChild(x509Data, "X509Certificate", XMLDSIG_NS);

  if (!signedInfo || !sigValueNode || !x509CertNode?.text.trim()) {
    return failSig("signature_invalid", "Incomplete XMLDSig structure.");
  }

  const c14nAlg = findChild(signedInfo, "CanonicalizationMethod", XMLDSIG_NS)?.attributes.Algorithm ?? "";
  const sigAlg = findChild(signedInfo, "SignatureMethod", XMLDSIG_NS)?.attributes.Algorithm ?? "";
  if (!ALLOWED_C14N.has(c14nAlg) || !(sigAlg in SIG_ALGORITHMS)) {
    return failSig("unsupported_algorithm", `Unsupported XMLDSig canonicalization or signature algorithm.`);
  }

  const certBase64 = x509CertNode.text.replace(/\s+/g, "");
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(Buffer.from(certBase64, "base64"));
  } catch {
    return failSig("signature_invalid", "Invalid X.509 certificate encoding.");
  }

  const thumbprint = createHash("sha256").update(cert.raw).digest("hex").toUpperCase();
  const certInfo: Partial<SignatureVerificationResult> = {
    signerSubject: cert.subject,
    signerIssuer: cert.issuer,
    serialNumber: cert.serialNumber,
    thumbprint,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    chainTrusted: null,
  };

  if (options.trustedCaPems && options.trustedCaPems.length > 0) {
    const trusted = options.trustedCaPems.some((pem) => {
      try {
        const ca = new X509Certificate(pem);
        return cert.verify(ca.publicKey);
      } catch {
        return false;
      }
    });
    certInfo.chainTrusted = trusted;
    if (!trusted) {
      return failSig("signature_invalid", "Signer certificate did not chain to supplied CA trust bundle.", certInfo);
    }
  }

  const issueDateText = findChild(root, "IssueDate", UBL_NS.CBC)?.text.trim();
  const checkDate =
    options.referenceDate ??
    (issueDateText && /^\d{4}-\d{2}-\d{2}$/.test(issueDateText)
      ? new Date(`${issueDateText}T12:00:00Z`)
      : new Date());

  if (checkDate < cert.validFromDate || checkDate > cert.validToDate) {
    return failSig(
      "certificate_expired",
      `Signer certificate is not valid on document date ${checkDate.toISOString()}.`,
      certInfo,
    );
  }

  const refs = signedInfo.children.filter((c) => c.localName === "Reference" && c.namespaceUri === XMLDSIG_NS);
  if (refs.length === 0) {
    return failSig("signature_invalid", "SignedInfo does not contain any ds:Reference.", certInfo);
  }

  const referenceResults: ReferenceCheckResult[] = [];
  for (const ref of refs) {
    const uri = ref.attributes.URI ?? "";
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri)) {
      return failSig("signature_invalid", "External reference URIs are prohibited.", certInfo);
    }

    const transformsNode = findChild(ref, "Transforms", XMLDSIG_NS);
    if (transformsNode) {
      for (const tr of transformsNode.children.filter((c) => c.localName === "Transform")) {
        const trAlg = tr.attributes.Algorithm ?? "";
        if (!ALLOWED_TRANSFORMS.has(trAlg)) {
          return failSig("unsupported_algorithm", `Unsupported Reference transform: ${trAlg}`, certInfo);
        }
      }
    }

    const digestAlg = findChild(ref, "DigestMethod", XMLDSIG_NS)?.attributes.Algorithm ?? "";
    const nodeDigestAlg = DIGEST_ALGORITHMS[digestAlg];
    if (!nodeDigestAlg) {
      return failSig("unsupported_algorithm", `Unsupported digest algorithm: ${digestAlg}`, certInfo);
    }

    const expectedDigest = (findChild(ref, "DigestValue", XMLDSIG_NS)?.text ?? "").replace(/\s+/g, "");
    let targetNode: XmlNode | null = null;
    if (uri === "") {
      targetNode = root;
    } else if (uri.startsWith("#")) {
      const targetId = uri.slice(1);
      if (root.attributes.Id === targetId || root.attributes.ID === targetId) {
        targetNode = root;
      }
    }

    if (!targetNode) {
      return failSig("signature_invalid", `Reference URI '${uri}' does not resolve to the document root.`, certInfo);
    }

    const canonicalTarget = serializeC14n(targetNode, directSig);
    const computedDigest = createHash(nodeDigestAlg).update(canonicalTarget, "utf8").digest("base64");
    const digestValid = computedDigest === expectedDigest;
    referenceResults.push({ uri, digestValid, expectedDigest, computedDigest });
    if (!digestValid) {
      return failSig("signature_invalid", `Reference digest mismatch for URI '${uri}'.`, {
        ...certInfo,
        referenceResults,
      });
    }
  }

  if (options.verifySignatureValue ?? true) {
    const canonicalSignedInfo = serializeC14n(signedInfo);
    const verifier = createVerify(SIG_ALGORITHMS[sigAlg]);
    verifier.update(canonicalSignedInfo, "utf8");
    const sigBuf = Buffer.from(sigValueNode.text.replace(/\s+/g, ""), "base64");
    const sigOk = verifier.verify(cert.publicKey, sigBuf);
    if (!sigOk) {
      return failSig("signature_invalid", "SignatureValue cryptographic verification failed.", {
        ...certInfo,
        referenceResults,
      });
    }
  }

  return {
    isValid: true,
    signerSubject: cert.subject,
    signerIssuer: cert.issuer,
    serialNumber: cert.serialNumber,
    thumbprint,
    validFrom: cert.validFrom,
    validTo: cert.validTo,
    chainTrusted: certInfo.chainTrusted ?? null,
    referenceResults,
    errorCode: null,
    errorMessage: null,
  };
}
