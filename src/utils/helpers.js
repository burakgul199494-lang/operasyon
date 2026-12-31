// Sayı Formatlama (Tam sayılarda virgülsüz, oranlarda virgül gösterir)
export const formatNumber = (num) => {
  if (num === undefined || num === null || num === "") return "-";
  const n = parseFloat(num);
  if (isNaN(n)) return "-";
  // Eğer sayı tam sayı ise (Örn: 557) düz yazdır
  if (Number.isInteger(n)) {
    return n.toLocaleString("tr-TR");
  }
  // Eğer sayı suratlı ise (Örn: 94.5) 2 basamak göster (94,50)
  return n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const formatDate = (timestamp) => {
  if (!timestamp) return "";
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  return (
    date.toLocaleDateString("tr-TR") +
    " " +
    date.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
  );
};

export const MONTH_NAMES = [
  "", "Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara",
];

export const METRIC_TYPES = [
  { id: "teslimPerformansi", label: "Teslim Perf. %", color: "blue" },
  { id: "adresAlimOrani", label: "Adres Alım %", color: "blue" },
  { id: "musteriSikayet", label: "Müşteri Şikayet", color: "red" },
  { id: "htfOrani", label: "HTF Oranı %", color: "red" },
  { id: "rotaOrani", label: "Rota Oranı %", color: "indigo" },
  { id: "tvsOrani", label: "TVS Oranı %", color: "indigo" },
  { id: "checkInOrani", label: "Check-in %", color: "indigo" },
  { id: "smsOrani", label: "SMS Oranı %", color: "orange" },
  { id: "eAtfOrani", label: "E-ATF Oranı %", color: "orange" },
  { id: "elektronikIhbar", label: "E-İhbar %", color: "orange" },
  { id: "olcumTartim", label: "Ölçüm Tartım Adedi", color: "red" },
  { id: "kontrolSende", label: "Kontrol Sende %", color: "blue" },
  { id: "gelenKargo", label: "Gelen Kargo (Belge Sayı)", color: "green" },
  { id: "gidenKargo", label: "Giden Kargo (Belge Sayı)", color: "green" },
  { id: "gelenAdet", label: "Gelen Kargo (Kargo Sayı)", color: "emerald" },
  { id: "gidenAdet", label: "Giden Kargo (Kargo Sayı)", color: "emerald" },
];

export const UNITS = [
  "BÖLGE", "ADASAN", "ADATEPE", "ALAÇATI", "ARMUTALAN", "ASTİM", "AYDIN DDN", "AYRANCILAR",
  "BELDİBİ", "BELEN", "ÇAMKÖY", "ÇEŞME", "ÇİNE", "DALAMAN", "DATÇA", "DAVUTLAR", "DİDİM",
  "DOKUZEYLÜL", "EFELER", "EGESER", "FETHİYE", "GÖCEK", "GÖLKÖY", "GÜMÜŞLÜK", "GÜNDOĞAN",
  "GÜVERCİNLİK", "HALİKARNAS", "KALABAK DDN", "KARYA", "KAYMAKKUYU", "KISIKKÖY", "KONACIK",
  "KÖTEKLİ", "KÖYCEĞİZ", "KUŞADASI", "LİKYA", "LİMANTEPE İRT", "LODOS DDN", "MARMARİS İRT",
  "MENDERES", "MİLAS", "MORDOĞAN", "MUMCULAR", "NAZİLLİ", "NYSA", "ORTACA", "ORTAKENT",
  "ÖDEMİŞ", "RÜZGAR", "SARNIÇ", "SELÇUK", "SÖKE", "ŞİRİNYER", "TEPEKÖY", "TINAZTEPE",
  "TİRE", "TORBA DDN", "TORBALI", "TURGUTREİS", "UMURBEY", "URLA", "ÜÇGÖZLER", "YALIKAVAK",
  "YATAĞAN", "YELKEN", "YENİGÜN", "YENİHİSAR", "ZEYBEK",
];

// ================= AKILLI BİRİM EŞLEŞTİRME MOTORU =================

// Karşılaştırma anahtarı üretir (Türkçe karakter, boşluk, alt çizgi, tire, nokta farklarını yok eder)
export const toUnitKey = (name) => {
  if (!name) return "";
  return String(name)
    .normalize("NFC")
    .trim()
    .toLocaleUpperCase("tr-TR")
    .replace(/\u0307/g, "")
    .replace(/[_\-./()]+/g, " ")
    .replace(/İ/g, "I")
    .replace(/Ş/g, "S")
    .replace(/Ğ/g, "G")
    .replace(/Ü/g, "U")
    .replace(/Ö/g, "O")
    .replace(/Ç/g, "C")
    .replace(/\s+/g, "");
};

// Resmi UNITS listesi için hızlı eşleştirme tablosu
const UNITS_BY_KEY = UNITS.reduce((acc, unit) => {
  acc[toUnitKey(unit)] = unit;
  return acc;
}, {});

// Yerleşik sık kullanılan birim varyasyonları
export const DEFAULT_UNIT_ALIASES = {
  AYDIN: "AYDIN DDN",
  AYDINDDN: "AYDIN DDN",
  AYDINMERKEZ: "AYDIN DDN",
  LIMANTEPE: "LİMANTEPE İRT",
  LIMANTEPEIRT: "LİMANTEPE İRT",
  LIMANTEPEIRTIBAT: "LİMANTEPE İRT",
  MARMARIS: "MARMARİS İRT",
  MARMARISIRT: "MARMARİS İRT",
  MARMARISIRTIBAT: "MARMARİS İRT",
  KALABAK: "KALABAK DDN",
  KALABAKDDN: "KALABAK DDN",
  LODOS: "LODOS DDN",
  LODOSDDN: "LODOS DDN",
  TORBA: "TORBA DDN",
  TORBADDN: "TORBA DDN",
  BOLGEMUDURLUGU: "BÖLGE",
};

const GENERIC_SUFFIXES = new Set([
  "SUBESI", "SUBE", "SB",
  "ACENTESI", "ACENTE", "AC",
  "IRTIBAT", "MUDURLUGU", "MD",
]);

/**
 * Verilen birim adını önce kullanıcının öğrettiği sözlükte,
 * sonra yerleşik kurallarda, sonra UNITS listesinde esnek olarak eşleştirir.
 */
export const resolveUnitName = (rawName, customAliases = {}) => {
  if (!rawName || !String(rawName).trim()) return "";

  const cleanDisplay = String(rawName)
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleUpperCase("tr-TR");

  const key = toUnitKey(cleanDisplay);
  if (!key) return "";

  // 1. Kullanıcının panelden öğrettiği özel eşleştirmeler (en yüksek öncelik)
  const customMatch = customAliases?.[key];
  if (customMatch) {
    return typeof customMatch === "string" ? customMatch : customMatch.target;
  }

  // 2. Resmi UNITS listesiyle birebir / Türkçe karakter & ayırıcı esnek eşleşme
  if (UNITS_BY_KEY[key]) {
    return UNITS_BY_KEY[key];
  }

  // 3. Yerleşik varyasyonlar (AYDIN -> AYDIN DDN, LİMANTEPE -> LİMANTEPE İRT vb.)
  if (DEFAULT_UNIT_ALIASES[key]) {
    return DEFAULT_UNIT_ALIASES[key];
  }

  // 4. Sonda "ŞUBE", "ŞB", "ACENTE", "İRTİBAT" gibi ekler varsa temizleyip tekrar dene
  const words = cleanDisplay
    .replace(/\u0307/g, "")
    .replace(/[_\-./()]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (words.length > 1) {
    const trimmedWords = [...words];
    while (trimmedWords.length > 1 && GENERIC_SUFFIXES.has(toUnitKey(trimmedWords[trimmedWords.length - 1]))) {
      trimmedWords.pop();
    }
    const strippedKey = toUnitKey(trimmedWords.join(" "));
    const customStripped = customAliases?.[strippedKey];
    if (customStripped) {
      return typeof customStripped === "string" ? customStripped : customStripped.target;
    }
    if (UNITS_BY_KEY[strippedKey]) {
      return UNITS_BY_KEY[strippedKey];
    }
    if (DEFAULT_UNIT_ALIASES[strippedKey]) {
      return DEFAULT_UNIT_ALIASES[strippedKey];
    }
  }

  // Eşleşme yoksa temizlenmiş halini döndür (AdminPanel bunu tanınmayan olarak yakalar)
  return cleanDisplay;
};

export const isKnownUnit = (rawName, customAliases = {}) => {
  if (!rawName || !String(rawName).trim()) return true;
  const resolved = resolveUnitName(rawName, customAliases);
  return UNITS.includes(resolved);
};
