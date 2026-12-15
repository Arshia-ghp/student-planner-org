const digitMap = new Map<string, string>([
  ...'۰۱۲۳۴۵۶۷۸۹'.split('').map((digit, index) => [digit, String(index)] as const),
  ...'٠١٢٣٤٥٦٧٨٩'.split('').map((digit, index) => [digit, String(index)] as const)
])

function toAsciiDigits(value: string): string {
  return Array.from(value, character => digitMap.get(character) ?? character).join('')
}

/**
 * Normalizes Iranian local mobile input and explicitly international E.164
 * input. Other national-format numbers are rejected rather than guessed.
 */
export function normalizePhoneToE164(input: string): string {
  const compact = toAsciiDigits(input.trim()).replace(/[\s().-]/g, '')

  let normalized: string
  if (/^09\d{9}$/.test(compact)) {
    normalized = `+98${compact.slice(1)}`
  } else if (/^9\d{9}$/.test(compact)) {
    normalized = `+98${compact}`
  } else if (/^0098\d{10}$/.test(compact)) {
    normalized = `+98${compact.slice(4)}`
  } else if (/^98\d{10}$/.test(compact)) {
    normalized = `+${compact}`
  } else if (/^\+[1-9]\d{7,14}$/.test(compact)) {
    normalized = compact
  } else {
    throw new Error('شماره تلفن معتبر نیست. شماره موبایل را با 09 یا کد کشور وارد کن.')
  }

  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error('شماره تلفن باید در قالب بین‌المللی معتبر باشد.')
  }

  return normalized
}
