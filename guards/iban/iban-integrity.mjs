import { REGISTRY, REGISTRY_VERSION } from './registry.mjs';

// No dynamic validation I/O, no logging, no persistence, no raw IBAN in responses.
const ascii = { n: '[0-9]', a: '[A-Z]', c: '[A-Z0-9]' };
const profiles = Object.freeze(Object.fromEntries(Object.entries(REGISTRY).map(([country, pattern]) => {
  const tokens = [...pattern.matchAll(/([1-9][0-9]?)!([nac])/g)];
  if (tokens.map(x => x[0]).join('') !== pattern) throw new Error('Unsupported registry format');
  const length = 4 + tokens.reduce((n, t) => n + Number(t[1]), 0);
  if (length < 5 || length > 34) throw new Error('Unsupported registry length');
  return [country, Object.freeze({ length, bban: new RegExp('^' + tokens.map(t => ascii[t[2]] + '{' + t[1] + '}').join('') + '$') })];
})));
const scope = 'iban_structure_only';
function result(status, reason, country, length) {
  return { status, reason, valid_structure: status === 'VALID_STRUCTURE' ? true : status === 'INVALID_STRUCTURE' ? false : null,
    ...(country ? { country } : {}), ...(Number.isInteger(length) ? { expected_length: length } : {}),
    registry_version: REGISTRY_VERSION, scope, account_existence: 'not_checked', account_ownership: 'not_checked', execution_authorized: false };
}
// Rotating index avoids constructing the large decimal integer. ASCII only.
function mod97(value) {
  let remainder = 0;
  for (let i = 0, len = value.length; i < len; i++) {
    const code = value.charCodeAt((i + 4) % len);
    remainder = code <= 57 ? (remainder * 10 + code - 48) % 97 : (remainder * 100 + code - 55) % 97;
  }
  return remainder;
}
export function validateIBAN(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 64)
    return result('INVALID_STRUCTURE', 'invalid_input');
  // Accept presentation spaces and ASCII lowercase; never silently drop punctuation,
  // Unicode confusables, controls, line separators or untrusted formatting.
  if (/[^A-Za-z0-9 ]/.test(input)) return result('INVALID_STRUCTURE', 'invalid_character');
  const v = input.replace(/ /g, '').toUpperCase();
  if (v.length < 5 || v.length > 34 || !/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(v))
    return result('INVALID_STRUCTURE', 'invalid_header_or_length');
  const country = v.slice(0, 2);
  if (!Object.hasOwn(profiles, country)) return result('INDETERMINATE', 'unsupported_country', country);
  const profile = profiles[country];
  if (v.length !== profile.length) return result('INVALID_STRUCTURE', 'wrong_country_length', country, profile.length);
  const digits = Number(v.slice(2, 4));
  if (digits < 2 || digits > 98) return result('INVALID_STRUCTURE', 'noncanonical_check_digits', country, profile.length);
  if (!profile.bban.test(v.slice(4))) return result('INVALID_STRUCTURE', 'wrong_country_bban_format', country, profile.length);
  if (mod97(v) !== 1) return result('INVALID_STRUCTURE', 'invalid_checksum', country, profile.length);
  return result('VALID_STRUCTURE', 'national_format_and_mod97_valid', country, profile.length);
}
export function validateIBANRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'iban'))
    return result('INVALID_STRUCTURE', 'invalid_request');
  const desc = Object.getOwnPropertyDescriptor(input, 'iban');
  if (!desc || !Object.hasOwn(desc, 'value')) return result('INVALID_STRUCTURE', 'invalid_request');
  return validateIBAN(desc.value);
}
export const supportedCountries = Object.freeze(Object.keys(profiles));
