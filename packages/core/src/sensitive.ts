/**
 * Detección de información sensible antes de publicar en internet.
 *
 * - Secretos (claves de API, tokens, llaves privadas): siempre bloquean.
 * - Números de tarjeta válidos (Luhn): siempre bloquean.
 * - Términos bloqueados configurables (p. ej. nombres reales de empresas o clientes):
 *   bloquean. Se comparan sin mayúsculas ni tildes.
 * - Correos y teléfonos: advertencia (pueden ser legítimos, pero conviene revisarlos).
 */

export interface Finding {
  rule: string;
  message: string;
  /** Fragmento enmascarado para que el autor localice el problema sin re-exponer el dato. */
  sample?: string;
}

const SECRET_PATTERNS: Array<{ rule: string; re: RegExp; label: string }> = [
  { rule: "secret.private-key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g, label: "llave privada" },
  { rule: "secret.aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, label: "clave de acceso de AWS" },
  { rule: "secret.github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g, label: "token de GitHub" },
  { rule: "secret.slack-token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, label: "token de Slack" },
  { rule: "secret.google-api-key", re: /\bAIza[0-9A-Za-z\-_]{35}\b/g, label: "clave de API de Google" },
  { rule: "secret.anthropic-key", re: /\bsk-ant-[A-Za-z0-9\-_]{20,}\b/g, label: "clave de API de Anthropic" },
  { rule: "secret.openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/g, label: "clave de API tipo sk-" },
  { rule: "secret.stripe-key", re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}\b/g, label: "clave de Stripe" },
  { rule: "secret.jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, label: "token JWT" },
  {
    rule: "secret.connection-string",
    re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|mssql):\/\/[^\s:@/]+:[^\s@/]+@/gi,
    label: "cadena de conexión con contraseña"
  }
];

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]?){13,19}\b/g;

export function mask(value: string): string {
  if (value.length <= 8) return "*".repeat(value.length);
  return `${value.slice(0, 4)}…${value.slice(-2)}`;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Minúsculas y sin diacríticos, para comparar términos ("Compañía" == "compania"). */
export function normalizeForMatch(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function parseBlockedTerms(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\n]/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 200);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findBlockedTerms(text: string, terms: readonly string[]): Finding[] {
  if (terms.length === 0) return [];
  const haystack = normalizeForMatch(text);
  const out: Finding[] = [];
  for (const term of terms) {
    const needle = normalizeForMatch(term);
    // Coincidencia por palabra completa para evitar falsos positivos dentro de otras palabras.
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}(?![\\p{L}\\p{N}])`, "u");
    if (re.test(haystack)) {
      out.push({
        rule: "content.blocked-term",
        message: `Aparece un término bloqueado ("${mask(term)}"). Reemplázalo por un nombre ficticio o elimínalo antes de publicar.`
      });
    }
  }
  return out;
}

export function findSecrets(text: string): Finding[] {
  const out: Finding[] = [];
  for (const { rule, re, label } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m) {
      out.push({ rule, message: `Parece contener una ${label}. Nunca publiques credenciales.`, sample: mask(m[0]) });
    }
  }
  CARD_CANDIDATE_RE.lastIndex = 0;
  for (const m of text.matchAll(CARD_CANDIDATE_RE)) {
    const digits = m[0].replace(/[ -]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && !/^(\d)\1+$/.test(digits) && luhnValid(digits)) {
      out.push({
        rule: "pii.card-number",
        message: "Parece contener un número de tarjeta de pago válido. Elimínalo o anonimízalo.",
        sample: mask(digits)
      });
      break;
    }
  }
  return out;
}

export function findPersonalDataWarnings(text: string): Finding[] {
  const out: Finding[] = [];
  const emails = new Set<string>();
  for (const m of text.matchAll(EMAIL_RE)) {
    const e = m[0].toLowerCase();
    // Ignora direcciones de ejemplo/documentación.
    if (/@(?:example\.(?:com|org|net)|ejemplo\.com|test\.local)$/.test(e)) continue;
    emails.add(e);
    if (emails.size >= 3) break;
  }
  if (emails.size > 0) {
    out.push({
      rule: "pii.email",
      message: `Contiene ${emails.size === 3 ? "3 o más" : emails.size} dirección(es) de correo. Confirma que pueden ser públicas.`,
      sample: mask([...emails][0] ?? "")
    });
  }
  return out;
}
