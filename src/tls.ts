import * as tls from "node:tls";

type CaStoreType = "default" | "system" | "bundled" | "extra";

interface ModernTlsApi {
  getCACertificates?: (type?: CaStoreType) => string[];
  setDefaultCACertificates?: (certs: readonly (string | NodeJS.ArrayBufferView)[]) => void;
}

const TLS_CERT_ERROR_RE =
  /\b(SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?|CERT_HAS_EXPIRED|CERT_UNTRUSTED|ERR_TLS_CERT_ALTNAME_INVALID)\b|self[- ]signed certificate in certificate chain|unable to verify the first certificate/i;

export function supportsSystemCaFlag(): boolean {
  return process.allowedNodeEnvironmentFlags?.has("--use-system-ca") ?? false;
}

export function isSystemCaDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.PFA_NO_SYSTEM_CA?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Merge OS system root CAs into Node's default TLS trust store at runtime (Node >= 22.18 / 24.5).
 * Preserves full certificate chain validation while preventing SELF_SIGNED_CERT_IN_CHAIN behind
 * antivirus HTTPS scanners (e.g. Kaspersky) or corporate proxy root CAs.
 */
export function enableSystemCa(
  env: NodeJS.ProcessEnv = process.env,
  tlsApi: ModernTlsApi = tls as unknown as ModernTlsApi,
): boolean {
  if (isSystemCaDisabled(env)) return false;
  if (process.execArgv.includes("--use-system-ca")) return true;
  if ((env.NODE_OPTIONS || "").split(/\s+/).includes("--use-system-ca")) return true;
  if (typeof tlsApi.getCACertificates !== "function" || typeof tlsApi.setDefaultCACertificates !== "function") {
    return false;
  }
  try {
    const systemCerts = tlsApi.getCACertificates("system");
    if (!Array.isArray(systemCerts) || systemCerts.length === 0) return false;
    const defaultCerts = tlsApi.getCACertificates("default");
    tlsApi.setDefaultCACertificates([...defaultCerts, ...systemCerts]);
    return true;
  } catch {
    return false;
  }
}

export function isTlsCertificateError(text: string | undefined): boolean {
  return !!text && TLS_CERT_ERROR_RE.test(text);
}

export function formatFailureHint(errorText: string | undefined, configPath: string): string {
  if (isTlsCertificateError(errorText)) {
    return (
      "TLS certificate verification failed (often caused by antivirus HTTPS scanning such as Kaspersky, " +
      "or a corporate proxy root CA not trusted by Node's bundled store). " +
      'Re-run "pfa install" on Node >= 22.19/24 to enable --use-system-ca, ' +
      "or set NODE_OPTIONS=--use-system-ca or NODE_EXTRA_CA_CERTS=/path/to/root-ca.pem."
    );
  }
  return 'Run "pfa status" / "pfa setup" or check settings in ' + configPath;
}
