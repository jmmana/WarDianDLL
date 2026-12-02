#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash, createSign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const outDir = path.resolve(process.cwd(), "spec/fixtures/signed");
mkdirSync(outDir, { recursive: true });

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "wardian-ca-"));

function runOpenSsl(args) {
  return execFileSync("openssl", args, { cwd: tmpDir, stdio: ["ignore", "pipe", "pipe"] });
}

function makeCert(name, startDate, endDate, caKey, caCert) {
  const keyPath = path.join(tmpDir, `${name}.key`);
  const csrPath = path.join(tmpDir, `${name}.csr`);
  const crtPath = path.join(tmpDir, `${name}.crt`);
  const confPath = path.join(tmpDir, `${name}.cnf`);
  writeFileSync(
    confPath,
    `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=WarlockCode Throwaway Signer (${name})\nO=WarlockCode Test\nC=CO\n`
  );
  runOpenSsl(["genrsa", "-out", keyPath, "2048"]);
  runOpenSsl(["req", "-new", "-key", keyPath, "-out", csrPath, "-config", confPath]);
  if (caKey && caCert) {
    runOpenSsl([
      "ca",
      "-batch",
      "-notext",
      "-keyfile",
      caKey,
      "-cert",
      caCert,
      "-in",
      csrPath,
      "-out",
      crtPath,
      "-startdate",
      startDate,
      "-enddate",
      endDate,
      "-md",
      "sha256",
      "-config",
      path.join(tmpDir, "ca.cnf"),
    ]);
  } else {
    runOpenSsl([
      "x509",
      "-req",
      "-in",
      csrPath,
      "-signkey",
      keyPath,
      "-out",
      crtPath,
      "-days",
      "3650",
    ]);
  }
  const pem = readFileSync(crtPath, "utf8");
  const base64 = pem
    .replace(/-----BEGIN CERTIFICATE-----/g, "")
    .replace(/-----END CERTIFICATE-----/g, "")
    .replace(/\s+/g, "");
  const keyPem = readFileSync(keyPath, "utf8");
  return { base64, keyPem };
}

try {
  // Set up throwaway CA database in /tmp (never committed to Git)
  writeFileSync(path.join(tmpDir, "index.txt"), "");
  writeFileSync(path.join(tmpDir, "serial"), "1000\n");
  mkdirSync(path.join(tmpDir, "newcerts"), { recursive: true });
  writeFileSync(
    path.join(tmpDir, "ca.cnf"),
    `[ca]
default_ca = CA_default
[CA_default]
dir = ${tmpDir}
database = ${tmpDir}/index.txt
new_certs_dir = ${tmpDir}/newcerts
serial = ${tmpDir}/serial
default_md = sha256
policy = policy_anything
[policy_anything]
countryName = optional
organizationName = optional
commonName = supplied
`
  );
  const caKeyPath = path.join(tmpDir, "ca.key");
  const caCertPath = path.join(tmpDir, "ca.crt");
  runOpenSsl(["genrsa", "-out", caKeyPath, "2048"]);
  runOpenSsl([
    "req",
    "-x509",
    "-new",
    "-nodes",
    "-key",
    caKeyPath,
    "-sha256",
    "-days",
    "3650",
    "-subj",
    "/C=CO/O=WarlockCode Throwaway CA/CN=WarlockCode Throwaway Test CA",
    "-out",
    caCertPath,
  ]);

  // Invoice issueDate is 2026-12-01
  const validSigner = makeCert("valid", "20260101000000Z", "20280101000000Z", caKeyPath, caCertPath);
  const expiredSigner = makeCert("expired", "20240101000000Z", "20250101000000Z", caKeyPath, caCertPath);
  const futureSigner = makeCert("future", "20270101000000Z", "20280101000000Z", caKeyPath, caCertPath);

  const invoiceCore = `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>SETP990000123</cbc:ID><cbc:UUID schemeID="1" schemeName="CUFE-SHA384">1471ac6716a46207c3ab642533dfd0a5792ab8918e66a8a5fe8bbc965e266c00caef16671c832ddf7ea41b9b46657fa0</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cbc:IssueTime>14:35:10-05:00</cbc:IssueTime><cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID schemeID="7">900123456</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID schemeID="2">800987654</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty><cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="COP">1190000.00</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:LineExtensionAmount currencyID="COP">1000000.00</cbc:LineExtensionAmount></cac:InvoiceLine></Invoice>`;

  function buildSignedXml(signer, opts = {}) {
    const docToDigest = opts.digestTarget ?? invoiceCore;
    const digestB64 = opts.digestOverride ?? createHash("sha256").update(docToDigest, "utf8").digest("base64");
    const refUri = opts.refUri ?? "";
    const sigAlg = opts.sigAlg ?? "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
    const digestAlg = opts.digestAlg ?? "http://www.w3.org/2001/04/xmlenc#sha256";

    const signedInfo = `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="${sigAlg}"></ds:SignatureMethod><ds:Reference URI="${refUri}"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:Transform></ds:Transforms><ds:DigestMethod Algorithm="${digestAlg}"></ds:DigestMethod><ds:DigestValue>${digestB64}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;

    const sign = createSign("RSA-SHA256");
    sign.update(signedInfo, "utf8");
    const sigValue = sign.sign(signer.keyPem, "base64");

    const signatureBlock = `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="xmldsig-test">${signedInfo}<ds:SignatureValue>${sigValue}</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${signer.base64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>`;

    if (opts.wrappingAttack) {
      // Malicious wrapping: signed invoice moved inside <ext:Wrapper> while fake outer root carries tampered total
      return `<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>SETP990000123</cbc:ID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="COP">9999999.00</cbc:PayableAmount></cac:LegalMonetaryTotal><ext:Wrapper xmlns:ext="urn:example:wrap">${invoiceCore}${signatureBlock}</ext:Wrapper></Invoice>\n`;
    }

    const body = opts.tamperContent
      ? invoiceCore.replace("1190000.00", "2190000.00")
      : invoiceCore;
    return `<?xml version="1.0" encoding="UTF-8"?>\n${body.replace("</Invoice>", `${signatureBlock}</Invoice>`)}\n`;
  }

  writeFileSync(path.join(outDir, "valid_signed.xml"), buildSignedXml(validSigner));
  writeFileSync(
    path.join(outDir, "tampered_digest.xml"),
    buildSignedXml(validSigner, { digestOverride: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" })
  );
  writeFileSync(
    path.join(outDir, "tampered_content.xml"),
    buildSignedXml(validSigner, { tamperContent: true })
  );
  writeFileSync(path.join(outDir, "expired_cert.xml"), buildSignedXml(expiredSigner));
  writeFileSync(path.join(outDir, "not_yet_valid_cert.xml"), buildSignedXml(futureSigner));
  writeFileSync(path.join(outDir, "missing_signature.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n${invoiceCore}\n`);
  writeFileSync(
    path.join(outDir, "wrong_ref_uri.xml"),
    buildSignedXml(validSigner, { refUri: "#non-existent-id" })
  );
  writeFileSync(
    path.join(outDir, "unsupported_algorithm.xml"),
    buildSignedXml(validSigner, { sigAlg: "http://www.w3.org/2000/09/xmldsig#rsa-sha1" })
  );
  writeFileSync(
    path.join(outDir, "wrapping_attack.xml"),
    buildSignedXml(validSigner, { wrappingAttack: true })
  );

  const cases = [
    { id: "valid_signed", file: "valid_signed.xml", isValid: true, errorCode: null },
    { id: "tampered_digest", file: "tampered_digest.xml", isValid: false, errorCode: "signature_invalid" },
    { id: "tampered_content", file: "tampered_content.xml", isValid: false, errorCode: "signature_invalid" },
    { id: "expired_cert", file: "expired_cert.xml", isValid: false, errorCode: "certificate_expired" },
    { id: "not_yet_valid_cert", file: "not_yet_valid_cert.xml", isValid: false, errorCode: "certificate_expired" },
    { id: "missing_signature", file: "missing_signature.xml", isValid: false, errorCode: "signature_missing" },
    { id: "wrong_ref_uri", file: "wrong_ref_uri.xml", isValid: false, errorCode: "signature_invalid" },
    { id: "unsupported_algorithm", file: "unsupported_algorithm.xml", isValid: false, errorCode: "unsupported_algorithm" },
    { id: "wrapping_attack", file: "wrapping_attack.xml", isValid: false, errorCode: "signature_invalid" },
  ];

  writeFileSync(
    path.resolve(process.cwd(), "spec/contracts/signature-cases.json"),
    JSON.stringify(cases, null, 2) + "\n"
  );
  console.log("Generated signed XML fixtures and spec/contracts/signature-cases.json without storing private keys.");
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
