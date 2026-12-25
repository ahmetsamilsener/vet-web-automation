export const ISTANBUL_DISTRICTS = [
  'Adalar',
  'Arnavutköy',
  'Ataşehir',
  'Avcılar',
  'Bağcılar',
  'Bahçelievler',
  'Bakırköy',
  'Başakşehir',
  'Bayrampaşa',
  'Beşiktaş',
  'Beykoz',
  'Beylikdüzü',
  'Beyoğlu',
  'Büyükçekmece',
  'Çatalca',
  'Çekmeköy',
  'Esenler',
  'Esenyurt',
  'Eyüpsultan',
  'Fatih',
  'Gaziosmanpaşa',
  'Güngören',
  'Kadıköy',
  'Kağıthane',
  'Kartal',
  'Küçükçekmece',
  'Maltepe',
  'Pendik',
  'Sancaktepe',
  'Sarıyer',
  'Silivri',
  'Sultanbeyli',
  'Sultangazi',
  'Şile',
  'Şişli',
  'Tuzla',
  'Ümraniye',
  'Üsküdar',
  'Zeytinburnu'
];

const TR_CHAR_MAP = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  İ: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u'
};

export function slugifyTurkish(input = '') {
  const mapped = String(input)
    .split('')
    .map((ch) => TR_CHAR_MAP[ch] ?? ch)
    .join('');

  return mapped
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'veteriner-klinigi';
}

/**
 * Normalizes Turkish phone numbers into E.164 / WhatsApp-friendly format.
 * Only mobile numbers (5xx) are marked valid for WhatsApp.
 */
export function normalizeTurkishPhone(rawPhone = '') {
  const digits = String(rawPhone).replace(/\D/g, '');
  if (!digits) {
    return { formatted: '', whatsappDigits: '', isMobile: false };
  }

  let local10 = '';
  if (digits.length === 10 && (digits.startsWith('5') || digits.startsWith('2') || digits.startsWith('3') || digits.startsWith('4'))) {
    local10 = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    local10 = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('90')) {
    local10 = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith('090')) {
    local10 = digits.slice(3);
  } else {
    return {
      formatted: rawPhone.trim(),
      whatsappDigits: '',
      isMobile: false
    };
  }

  const isMobile = local10.startsWith('5');
  const formatted = `+90 ${local10.slice(0, 3)} ${local10.slice(3, 6)} ${local10.slice(6, 8)} ${local10.slice(8, 10)}`;
  const whatsappDigits = isMobile ? `90${local10}` : '';

  return { formatted, whatsappDigits, isMobile };
}

export function detectDistrict(address = '', fallbackDistrict = '') {
  const lower = String(address).toLocaleLowerCase('tr-TR');
  for (const district of ISTANBUL_DISTRICTS) {
    if (lower.includes(district.toLocaleLowerCase('tr-TR'))) {
      return district;
    }
  }
  return fallbackDistrict || 'İstanbul';
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
