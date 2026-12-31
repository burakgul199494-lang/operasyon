import React, { useState, useEffect } from "react";
import {
  Grid, Save, LogOut, Plus, RotateCcw, Layers, RefreshCw,
  ClipboardList, Trash2, AlertTriangle, Users, Gauge, BarChart2,
  CheckCircle2, Package, SatelliteDish, Download, BookOpen, X, Check, Sparkles
} from "lucide-react";
import {
  UNITS, METRIC_TYPES, MONTH_NAMES,
  toUnitKey, resolveUnitName
} from "../utils/helpers";
import { doc, writeBatch, collection, getDocs, getDoc, setDoc } from "firebase/firestore";
import { db, appId } from "../config/firebase";

const ALIAS_STORAGE_KEY = "operasyon_unit_aliases_v1";

// Excel aktarımı için kütüphane yükleyici
const loadXlsxLibrary = () =>
  new Promise((resolve, reject) => {
    if (window.XLSX) return resolve(window.XLSX);
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    script.onload = () => resolve(window.XLSX);
    script.onerror = reject;
    document.head.appendChild(script);
  });

// Firestore doküman ID'sinde "/" karakteri varsa hatayı önler
const makeSafeDocId = (unit, year, month) => {
  const safeUnit = String(unit || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleUpperCase("tr-TR")
    .replace(/\//g, "_");
  return `${safeUnit}-${parseInt(year, 10)}-${parseInt(month, 10)}`;
};

// Firestore 500 işlem sınırına takılmadan toplu silme/yazma yapar
const commitBatchOps = async (ops) => {
  const chunkSize = 400;
  for (let i = 0; i < ops.length; i += chunkSize) {
    const batch = writeBatch(db);
    const chunk = ops.slice(i, i + chunkSize);
    chunk.forEach((op) => {
      if (op.type === "delete") {
        batch.delete(op.ref);
      } else if (op.type === "set") {
        if (op.merge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      }
    });
    await batch.commit();
  }
};

// Seçili yıl/ay için koleksiyondaki TÜM gerçek dokümanları bulur (UNITS dışı ve hatalı kayıtlar dahil)
const getExistingDocsForPeriod = async (collectionName, year, month) => {
  const targetYear = parseInt(year, 10);
  const targetMonth = parseInt(month, 10);
  const colRef = collection(db, "artifacts", appId, "public", "data", collectionName);
  const snapshot = await getDocs(colRef);
  return snapshot.docs.filter((docSnap) => {
    const d = docSnap.data();
    const byFields = Number(d.year) === targetYear && Number(d.month) === targetMonth;
    const byId = docSnap.id.endsWith(`-${targetYear}-${targetMonth}`);
    return byFields || byId;
  });
};

// Boş satır dizisi üretici (her satır bağımsız nesne olur)
const createEmptyRows = (count, template) =>
  Array.from({ length: count }, () => ({ ...template }));

const AdminPanel = ({
  allData = [],
  fleetMonthly = [],
  fleetMonthlyCounts = [],
  quantitiesData = [],
  fleetDailyKms = [],
  onSaveBatch,
  onSaveQuantities,
  onClose,
  availableYears,
  setAvailableYears,
  isSaving,
  isLoadingData
}) => {
  const [activeTab, setActiveTab] = useState("performance");
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedMetric, setSelectedMetric] = useState("teslimPerformansi");

  const [gridData, setGridData] = useState({});
  const [personnelGrid, setPersonnelGrid] = useState([]);
  const [kmsGrid, setKmsGrid] = useState([]);
  const [quantitiesGrid, setQuantitiesGrid] = useState([]);
  const [fleetMonthlyGrid, setFleetMonthlyGrid] = useState([]);
  const [fleetCountsGrid, setFleetCountsGrid] = useState({});
  const [nihaiTeslimGrid, setNihaiTeslimGrid] = useState([]);
  const [atsGrid, setAtsGrid] = useState([]);

  const [pendingChanges, setPendingChanges] = useState(false);
  const [selection, setSelection] = useState({ start: null, end: null, isDragging: false });
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [localSaving, setLocalSaving] = useState(false);

  // ================= ÖĞRETİLEBİLİR BİRİM EŞLEŞTİRME STATE'LERİ =================
  const [customAliases, setCustomAliases] = useState(() => {
    try {
      const cached = localStorage.getItem(ALIAS_STORAGE_KEY);
      return cached ? JSON.parse(cached) : {};
    } catch {
      return {};
    }
  });
  const [showAliasModal, setShowAliasModal] = useState(false);
  const [newAliasRaw, setNewAliasRaw] = useState("");
  const [newAliasTarget, setNewAliasTarget] = useState(UNITS[1] || "AYDIN DDN");
  const [unknownModal, setUnknownModal] = useState({
    open: false,
    units: [],
    selections: {},
    learnPermanently: true
  });

  // Firestore'dan kayıtlı birim eşleştirmelerini yükle
  useEffect(() => {
    const loadAliases = async () => {
      try {
        const aliasDocRef = doc(db, "artifacts", appId, "public", "data", "unit_aliases", "mappings");
        const snap = await getDoc(aliasDocRef);
        if (snap.exists() && snap.data()?.aliases) {
          const loaded = snap.data().aliases;
          setCustomAliases(loaded);
          localStorage.setItem(ALIAS_STORAGE_KEY, JSON.stringify(loaded));
        }
      } catch (err) {
        console.warn("Birim eşleştirmeleri Firestore'dan okunamadı, yerel önbellek kullanılıyor:", err);
      }
    };
    loadAliases();
  }, []);

  const persistCustomAliases = async (nextAliases) => {
    setCustomAliases(nextAliases);
    try {
      localStorage.setItem(ALIAS_STORAGE_KEY, JSON.stringify(nextAliases));
    } catch {
      // ignore storage errors
    }
    try {
      const aliasDocRef = doc(db, "artifacts", appId, "public", "data", "unit_aliases", "mappings");
      await setDoc(aliasDocRef, { aliases: nextAliases, updatedAt: new Date().toISOString() }, { merge: true });
    } catch (err) {
      console.error("Birim eşleştirmeleri Firestore'a kaydedilemedi:", err);
    }
  };

  // Aktif ekrandaki birim adlarını güncel sözlüğe göre hemen düzelt
  const applyAliasesToActiveGrid = (aliasesMap) => {
    const resolveField = (rows, field) => {
      let changed = false;
      const updated = rows.map((row) => {
        if (!row[field] || !String(row[field]).trim()) return row;
        const resolved = resolveUnitName(row[field], aliasesMap);
        if (resolved !== row[field]) {
          changed = true;
          return { ...row, [field]: resolved };
        }
        return row;
      });
      return { updated, changed };
    };

    if (activeTab === "fleetMonthly") {
      setFleetMonthlyGrid((prev) => {
        const { updated, changed } = resolveField(prev, "unit");
        if (changed) setPendingChanges(true);
        return updated;
      });
    } else if (activeTab === "kms") {
      setKmsGrid((prev) => {
        const { updated, changed } = resolveField(prev, "unit");
        if (changed) setPendingChanges(true);
        return updated;
      });
    } else if (activeTab === "personnel") {
      setPersonnelGrid((prev) => {
        const { updated, changed } = resolveField(prev, "unit");
        if (changed) setPendingChanges(true);
        return updated;
      });
    } else if (activeTab === "quantities") {
      setQuantitiesGrid((prev) => {
        const { updated, changed } = resolveField(prev, "birim");
        if (changed) setPendingChanges(true);
        return updated;
      });
    } else if (activeTab === "nihaiTeslim") {
      setNihaiTeslimGrid((prev) => {
        const { updated, changed } = resolveField(prev, "unit");
        if (changed) setPendingChanges(true);
        return updated;
      });
    }
  };

  const handleAddCustomAlias = async (e) => {
    e.preventDefault();
    const rawClean = newAliasRaw.trim();
    const key = toUnitKey(rawClean);
    if (!key) return alert("Lütfen kaynak birim adını yazın (örn: AYDIN_DDN veya LİMANTEPE).");
    if (!newAliasTarget) return alert("Lütfen hedef birimi seçin.");

    const nextAliases = {
      ...customAliases,
      [key]: { raw: rawClean.toLocaleUpperCase("tr-TR"), target: newAliasTarget }
    };
    await persistCustomAliases(nextAliases);
    applyAliasesToActiveGrid(nextAliases);
    setNewAliasRaw("");
  };

  const handleDeleteCustomAlias = async (aliasKey) => {
    const nextAliases = { ...customAliases };
    delete nextAliases[aliasKey];
    await persistCustomAliases(nextAliases);
  };

  const MONTH_INDICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const FLEET_COUNTS_COLUMNS = ["ozmal", "ozMasHar", "kiralik", "destek", "motor", "parcaBasi"];

  const KMS_COLUMNS = [
    { key: "unit", label: "Birim Adı", width: "w-40" },
    { key: "plate", label: "Plaka", width: "w-32" },
    { key: "tarih", label: "Tarih (GG.AA.YYYY)", width: "w-32" },
    { key: "km", label: "KM", width: "w-24" }
  ];

  const ATS_COLUMNS = [
    { key: "plate", label: "ATS Cihazı Olmayan Plaka", width: "w-64" }
  ];

  const FLEET_MONTHLY_COLUMNS = [
    { key: "unit", label: "Birim Adı", width: "w-32" },
    { key: "plate", label: "Plaka", width: "w-24" },
    { key: "owner", label: "Araç Sahibi", width: "w-32" },
    { key: "status", label: "Araç Statü", width: "w-32" },
    { key: "type", label: "Araç Cinsi", width: "w-24" },
    { key: "brand", label: "Marka", width: "w-24" },
    { key: "model", label: "Model", width: "w-24" },
    { key: "year", label: "Model Yılı", width: "w-24" },
    { key: "volume", label: "Hacim", width: "w-24" }
  ];

  const NIHAI_TESLIM_COLUMNS = [
    { key: "unit", label: "Birim Adı", width: "w-48" },
    { key: "score", label: "Nihai Teslim Performansı (%)", width: "w-48" }
  ];

  const PERSONNEL_COLUMNS = [
    { key: "unit", label: "Birim", width: "w-32" },
    { key: "name", label: "Ad Soyad", width: "w-56" },
    { key: "rotaOrani", label: "Rota (%)", width: "w-24" },
    { key: "tvsOrani", label: "TVS (%)", width: "w-24" },
    { key: "checkInOrani", label: "Check-in (%)", width: "w-24" },
    { key: "smsOrani", label: "SMS (%)", width: "w-24" }
  ];

  const QUANTITIES_COLUMNS = [
    { key: "tarih", label: "Tarih (GG.AA.YYYY)", width: "w-32" },
    { key: "name", label: "Personel Adı", width: "w-48" },
    { key: "type", label: "Türü (Personel/Parçabaşı)", width: "w-40" },
    { key: "birim", label: "Birim", width: "w-32" },
    { key: "count", label: "Adet", width: "w-24" }
  ];

  const EXTENDED_METRICS = [
    ...METRIC_TYPES,
    ...(METRIC_TYPES.some((m) => m.id === "teslimDusulen") ? [] : [{ id: "teslimDusulen", label: "Teslim Düşülen" }]),
    ...(METRIC_TYPES.some((m) => m.id === "transferGecikme") ? [] : [{ id: "transferGecikme", label: "Transfer Gecikme" }]),
    ...(METRIC_TYPES.some((m) => m.id === "vmhOrani") ? [] : [{ id: "vmhOrani", label: "VMH Oranı" }])
  ];

  const handleAddYear = () => {
    const nextYear = availableYears[availableYears.length - 1] + 1;
    setAvailableYears([...availableYears, nextYear]);
    setSelectedYear(nextYear);
  };

  const handleClearGrid = () => {
    if (!window.confirm("Ekrandaki hücreler temizlenecek (Kaydet butonuna basana kadar veritabanından silinmez). Onaylıyor musunuz?")) return;

    if (activeTab === "performance") {
      const ng = {};
      UNITS.forEach((u) => {
        ng[u] = {};
        MONTH_INDICES.forEach((m) => (ng[u][m] = ""));
      });
      setGridData(ng);
    } else if (activeTab === "personnel") {
      setPersonnelGrid(createEmptyRows(50, { unit: "", name: "", rotaOrani: "", tvsOrani: "", checkInOrani: "", smsOrani: "" }));
    } else if (activeTab === "quantities") {
      setQuantitiesGrid(createEmptyRows(100, { tarih: "", name: "", type: "", birim: "", count: "" }));
    } else if (activeTab === "fleetCounts") {
      const ng = {};
      UNITS.forEach((u) => {
        ng[u] = { ozmal: "", ozMasHar: "", kiralik: "", destek: "", motor: "", parcaBasi: "" };
      });
      setFleetCountsGrid(ng);
    } else if (activeTab === "fleetMonthly") {
      setFleetMonthlyGrid(createEmptyRows(50, { unit: "", plate: "", owner: "", status: "", type: "", brand: "", model: "", year: "", volume: "" }));
    } else if (activeTab === "kms") {
      setKmsGrid(createEmptyRows(50, { unit: "", plate: "", tarih: "", km: "" }));
    } else if (activeTab === "ats") {
      setAtsGrid(createEmptyRows(30, { plate: "" }));
    } else if (activeTab === "nihaiTeslim") {
      setNihaiTeslimGrid(createEmptyRows(50, { unit: "", score: "" }));
    }
    setPendingChanges(true);
  };

  // ===================== EXCEL AKTARIM FONKSİYONU =====================
  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      const XLSXLib = await loadXlsxLibrary();
      let headers = [];
      let dataRows = [];
      let sheetName = "";
      let fileName = "";

      if (activeTab === "performance") {
        headers = ["Birim", ...MONTH_INDICES.map((m) => MONTH_NAMES[m])];
        dataRows = UNITS.map((unit) => [
          unit,
          ...MONTH_INDICES.map((m) => (gridData[unit]?.[m] !== undefined && gridData[unit]?.[m] !== null ? gridData[unit][m] : ""))
        ]);
        sheetName = "Yük Performans";
        fileName = `Yük_Performans_${selectedMetric}_${selectedYear}.xlsx`;
      } else if (activeTab === "fleetCounts") {
        headers = ["Birim", "Özmal", "Öz.M.H", "Kiralık", "Destek", "Motor", "P.Başı"];
        dataRows = UNITS.map((unit) => [
          unit,
          fleetCountsGrid[unit]?.ozmal || "",
          fleetCountsGrid[unit]?.ozMasHar || "",
          fleetCountsGrid[unit]?.kiralik || "",
          fleetCountsGrid[unit]?.destek || "",
          fleetCountsGrid[unit]?.motor || "",
          fleetCountsGrid[unit]?.parcaBasi || ""
        ]);
        sheetName = "Aylık Araç Adetleri";
        fileName = `Aylık_Araç_Adetleri_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "personnel") {
        headers = PERSONNEL_COLUMNS.map((c) => c.label);
        dataRows = personnelGrid.filter((r) => r.unit || r.name).map((r) => PERSONNEL_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "Personel Performans";
        fileName = `Personel_Performans_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "quantities") {
        headers = QUANTITIES_COLUMNS.map((c) => c.label);
        dataRows = quantitiesGrid.filter((r) => r.name || r.tarih).map((r) => QUANTITIES_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "Personel Adet Girişi";
        fileName = `Personel_Adet_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "fleetMonthly") {
        headers = FLEET_MONTHLY_COLUMNS.map((c) => c.label);
        dataRows = fleetMonthlyGrid.filter((r) => r.plate || r.unit).map((r) => FLEET_MONTHLY_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "Aylık Araç Listesi";
        fileName = `Aylık_Araç_Listesi_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "kms") {
        headers = KMS_COLUMNS.map((c) => c.label);
        dataRows = kmsGrid.filter((r) => r.plate || r.unit).map((r) => KMS_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "Günlük KM";
        fileName = `Günlük_KM_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "ats") {
        headers = ATS_COLUMNS.map((c) => c.label);
        dataRows = atsGrid.filter((r) => r.plate).map((r) => ATS_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "ATS Cihazı Olmayanlar";
        fileName = `ATS_Olmayanlar_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      } else if (activeTab === "nihaiTeslim") {
        headers = NIHAI_TESLIM_COLUMNS.map((c) => c.label);
        dataRows = nihaiTeslimGrid.filter((r) => r.unit || r.score).map((r) => NIHAI_TESLIM_COLUMNS.map((c) => r[c.key] || ""));
        sheetName = "Nihai Teslim Performansı";
        fileName = `Nihai_Teslim_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`;
      }

      const worksheet = XLSXLib.utils.aoa_to_sheet([headers, ...dataRows]);
      const workbook = XLSXLib.utils.book_new();
      XLSXLib.utils.book_append_sheet(workbook, worksheet, sheetName);
      XLSXLib.writeFile(workbook, fileName);
    } catch (error) {
      console.error("Excel dışa aktarma hatası:", error);
      alert("Excel dosyası oluşturulurken bir hata oluştu.");
    } finally {
      setIsExporting(false);
    }
  };
  // ====================================================================

  useEffect(() => {
    if (activeTab !== "performance") return;
    const targetYear = parseInt(selectedYear, 10);
    const newGrid = {};
    UNITS.forEach((unit) => {
      newGrid[unit] = {};
      MONTH_INDICES.forEach((month) => {
        const record = allData.find((d) => d.unit === unit && Number(d.year) === targetYear && Number(d.month) === month);
        newGrid[unit][month] = record && record[selectedMetric] !== null && record[selectedMetric] !== undefined ? record[selectedMetric] : "";
      });
    });
    setGridData(newGrid);
    setPendingChanges(false);
  }, [selectedYear, selectedMetric, allData, activeTab]);

  useEffect(() => {
    if (activeTab !== "personnel") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    let loadedPersonnel = [];
    allData.forEach((record) => {
      if (Number(record.year) === targetYear && Number(record.month) === targetMonth && record.personnel) {
        record.personnel.forEach((p) => {
          loadedPersonnel.push({
            unit: record.unit || "",
            name: p.name || "",
            rotaOrani: p.rotaOrani !== null && p.rotaOrani !== undefined ? p.rotaOrani : "",
            tvsOrani: p.tvsOrani !== null && p.tvsOrani !== undefined ? p.tvsOrani : "",
            checkInOrani: p.checkInOrani !== null && p.checkInOrani !== undefined ? p.checkInOrani : "",
            smsOrani: p.smsOrani !== null && p.smsOrani !== undefined ? p.smsOrani : ""
          });
        });
      }
    });
    loadedPersonnel.sort((a, b) => String(a.unit || "").localeCompare(String(b.unit || ""), "tr-TR"));
    const emptyRow = { unit: "", name: "", rotaOrani: "", tvsOrani: "", checkInOrani: "", smsOrani: "" };
    const fillCount = 50 - loadedPersonnel.length;
    loadedPersonnel = [...loadedPersonnel, ...createEmptyRows(fillCount > 0 ? fillCount : 10, emptyRow)];
    setPersonnelGrid(loadedPersonnel);
    setPendingChanges(false);
  }, [allData, activeTab, selectedYear, selectedMonth]);

  useEffect(() => {
    if (activeTab !== "kms") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    const fetchLiveDailyKms = async () => {
      try {
        const snapshot = await getDocs(collection(db, "artifacts", appId, "public", "data", "fleet_daily_kms"));
        let loadedData = [];
        snapshot.docs.forEach((docSnap) => {
          const docData = docSnap.data();
          if (Number(docData.year) === targetYear && Number(docData.month) === targetMonth && docData.records) {
            docData.records.forEach((r) => {
              loadedData.push({
                unit: docData.unit || "",
                plate: r.plate || "",
                tarih: r.date || "",
                km: r.km !== undefined && r.km !== null ? r.km : ""
              });
            });
          }
        });
        loadedData.sort(
          (a, b) =>
            String(a.unit || "").localeCompare(String(b.unit || ""), "tr-TR") ||
            String(a.tarih || "").localeCompare(String(b.tarih || ""))
        );
        const emptyRow = { unit: "", plate: "", tarih: "", km: "" };
        const fillCount = 100 - loadedData.length;
        loadedData = [...loadedData, ...createEmptyRows(fillCount > 0 ? fillCount : 20, emptyRow)];
        setKmsGrid(loadedData);
        setPendingChanges(false);
      } catch (e) {
        console.error("KM verileri çekilemedi:", e);
      }
    };
    fetchLiveDailyKms();
  }, [activeTab, selectedYear, selectedMonth, refreshTrigger]);

  useEffect(() => {
    if (activeTab !== "ats") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    const fetchAtsRecords = async () => {
      try {
        const snapshot = await getDocs(collection(db, "artifacts", appId, "public", "data", "fleet_ats"));
        let loadedData = [];
        snapshot.docs.forEach((docSnap) => {
          const docData = docSnap.data();
          if (Number(docData.year) === targetYear && Number(docData.month) === targetMonth) {
            loadedData.push({ plate: docData.plate || "" });
          }
        });
        const emptyRow = { plate: "" };
        const fillCount = 30 - loadedData.length;
        loadedData = [...loadedData, ...createEmptyRows(fillCount > 0 ? fillCount : 10, emptyRow)];
        setAtsGrid(loadedData);
        setPendingChanges(false);
      } catch (e) {
        console.error(e);
      }
    };
    fetchAtsRecords();
  }, [activeTab, selectedYear, selectedMonth, refreshTrigger]);

  useEffect(() => {
    if (activeTab !== "fleetCounts") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    const newGrid = {};
    UNITS.forEach((unit) => {
      const record = fleetMonthlyCounts.find(
        (d) => d.unit === unit && Number(d.year) === targetYear && Number(d.month) === targetMonth
      );
      newGrid[unit] = {
        ozmal: record?.ozmal !== undefined ? record.ozmal : "",
        ozMasHar: record?.ozMasHar !== undefined ? record.ozMasHar : "",
        kiralik: record?.kiralik !== undefined ? record.kiralik : "",
        destek: record?.destek !== undefined ? record.destek : "",
        motor: record?.motor !== undefined ? record.motor : "",
        parcaBasi: record?.parcaBasi !== undefined ? record.parcaBasi : ""
      };
    });
    setFleetCountsGrid(newGrid);
    setPendingChanges(false);
  }, [fleetMonthlyCounts, activeTab, selectedYear, selectedMonth]);

  useEffect(() => {
    if (activeTab !== "fleetMonthly") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    let loadedData = [];
    fleetMonthly.forEach((docItem) => {
      if (Number(docItem.year) === targetYear && Number(docItem.month) === targetMonth) {
        if (docItem.records) {
          docItem.records.forEach((v) => {
            loadedData.push({ unit: docItem.unit || "", ...v });
          });
        }
      }
    });
    loadedData.sort((a, b) => String(a.unit || "").localeCompare(String(b.unit || ""), "tr-TR"));
    const emptyRow = { unit: "", plate: "", owner: "", status: "", type: "", brand: "", model: "", year: "", volume: "" };
    const fillCount = 50 - loadedData.length;
    loadedData = [...loadedData, ...createEmptyRows(fillCount > 0 ? fillCount : 10, emptyRow)];
    setFleetMonthlyGrid(loadedData);
    setPendingChanges(false);
  }, [fleetMonthly, activeTab, selectedYear, selectedMonth]);

  useEffect(() => {
    if (activeTab !== "nihaiTeslim") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    let loadedData = [];
    allData.forEach((record) => {
      if (
        Number(record.year) === targetYear &&
        Number(record.month) === targetMonth &&
        record.nihaiTeslim !== undefined &&
        record.nihaiTeslim !== null
      ) {
        loadedData.push({ unit: record.unit || "", score: record.nihaiTeslim });
      }
    });
    loadedData.sort((a, b) => String(a.unit || "").localeCompare(String(b.unit || ""), "tr-TR"));
    const emptyRow = { unit: "", score: "" };
    const fillCount = 50 - loadedData.length;
    loadedData = [...loadedData, ...createEmptyRows(fillCount > 0 ? fillCount : 10, emptyRow)];
    setNihaiTeslimGrid(loadedData);
    setPendingChanges(false);
  }, [allData, activeTab, selectedYear, selectedMonth]);

  useEffect(() => {
    if (activeTab !== "quantities") return;
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);
    let loadedQuantities = [];
    if (quantitiesData && quantitiesData.length > 0) {
      quantitiesData.forEach((docItem) => {
        if (Number(docItem.year) === targetYear && Number(docItem.month) === targetMonth && docItem.records) {
          docItem.records.forEach((r) => {
            loadedQuantities.push({
              tarih: r.date || "",
              name: r.name || "",
              type: r.type || "",
              birim: docItem.unit || "",
              count: r.count !== undefined && r.count !== null ? String(r.count) : ""
            });
          });
        }
      });
    }
    loadedQuantities.sort((a, b) => {
      const unitCmp = String(a.birim || "").localeCompare(String(b.birim || ""), "tr-TR");
      if (unitCmp !== 0) return unitCmp;
      const dateCmp = String(a.tarih || "").localeCompare(String(b.tarih || ""));
      if (dateCmp !== 0) return dateCmp;
      return String(a.name || "").localeCompare(String(b.name || ""), "tr-TR");
    });
    const emptyRow = { tarih: "", name: "", type: "", birim: "", count: "" };
    const fillCount = 100 - loadedQuantities.length;
    loadedQuantities = [...loadedQuantities, ...createEmptyRows(fillCount > 0 ? fillCount : 20, emptyRow)];
    setQuantitiesGrid(loadedQuantities);
    setPendingChanges(false);
  }, [quantitiesData, activeTab, selectedYear, selectedMonth]);

  const handleInputChange = (unit, month, value) => {
    setGridData((prev) => ({ ...prev, [unit]: { ...prev[unit], [month]: value } }));
    setPendingChanges(true);
  };
  const handlePersonnelChange = (rowIndex, colKey, value) => {
    setPersonnelGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };
  const handleKmsChange = (rowIndex, colKey, value) => {
    setKmsGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };
  const handleAtsChange = (rowIndex, colKey, value) => {
    setAtsGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };
  const handleQuantitiesChange = (rowIndex, colKey, value) => {
    setQuantitiesGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };
  const handleFleetCountsChange = (unit, colKey, value) => {
    setFleetCountsGrid((prev) => ({ ...prev, [unit]: { ...prev[unit], [colKey]: value } }));
    setPendingChanges(true);
  };
  const handleFleetMonthlyChange = (rowIndex, colKey, value) => {
    setFleetMonthlyGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };
  const handleNihaiTeslimChange = (rowIndex, colKey, value) => {
    setNihaiTeslimGrid((prev) => {
      const newData = [...prev];
      newData[rowIndex] = { ...newData[rowIndex], [colKey]: value };
      return newData;
    });
    setPendingChanges(true);
  };

  // Elle yazılan birim hücresinden çıkıldığında otomatik eşleştir
  const handleUnitCellBlur = (tab, rowIndex, colKey, value) => {
    if (!value || !String(value).trim()) return;
    const resolved = resolveUnitName(value, customAliases);
    if (resolved !== value) {
      if (tab === "fleetMonthly") handleFleetMonthlyChange(rowIndex, colKey, resolved);
      else if (tab === "kms") handleKmsChange(rowIndex, colKey, resolved);
      else if (tab === "personnel") handlePersonnelChange(rowIndex, colKey, resolved);
      else if (tab === "quantities") handleQuantitiesChange(rowIndex, colKey, resolved);
      else if (tab === "nihaiTeslim") handleNihaiTeslimChange(rowIndex, colKey, resolved);
    }
  };

  const handleMouseDown = (r, c) => {
    setSelection({ start: { r, c }, end: { r, c }, isDragging: true });
  };
  const handleMouseEnter = (r, c) => {
    if (selection.isDragging) setSelection((prev) => ({ ...prev, end: { r, c } }));
  };
  const isCellSelected = (r, c) => {
    if (!selection.start || !selection.end) return false;
    const minR = Math.min(selection.start.r, selection.end.r);
    const maxR = Math.max(selection.start.r, selection.end.r);
    const minC = Math.min(selection.start.c, selection.end.c);
    const maxC = Math.max(selection.start.c, selection.end.c);
    return r >= minR && r <= maxR && c >= minC && c <= maxC;
  };
  const handleFocus = (e, r, c) => {
    e.target.select();
    if (!selection.isDragging) setSelection({ start: { r, c }, end: { r, c }, isDragging: false });
  };

  useEffect(() => {
    const handleWindowMouseUp = () => {
      if (selection.isDragging) setSelection((prev) => ({ ...prev, isDragging: false }));
    };
    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => window.removeEventListener("mouseup", handleWindowMouseUp);
  }, [selection.isDragging]);

  const handlePerformancePaste = (e, startUnitIndex, startMonthIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setGridData((prev) => {
      const newData = { ...prev };
      rows.forEach((row, rowIndex) => {
        const targetUnitIndex = startUnitIndex + rowIndex;
        if (targetUnitIndex >= UNITS.length) return;
        const unitName = UNITS[targetUnitIndex];
        const cells = row.split("\t");
        if (!newData[unitName]) newData[unitName] = {};
        else newData[unitName] = { ...newData[unitName] };
        cells.forEach((cellValue, cellIndex) => {
          const targetMonthArrIndex = startMonthIndex + cellIndex;
          if (targetMonthArrIndex >= MONTH_INDICES.length) return;
          const month = MONTH_INDICES[targetMonthArrIndex];
          newData[unitName][month] = cellValue.trim().replace(",", ".");
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleFleetCountsPaste = (e, startUnitIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setFleetCountsGrid((prev) => {
      const newData = { ...prev };
      rows.forEach((row, rowIndex) => {
        const targetUnitIndex = startUnitIndex + rowIndex;
        if (targetUnitIndex >= UNITS.length) return;
        const unitName = UNITS[targetUnitIndex];
        const cells = row.split("\t");
        if (!newData[unitName]) {
          newData[unitName] = { ozmal: "", ozMasHar: "", kiralik: "", destek: "", motor: "", parcaBasi: "" };
        } else {
          newData[unitName] = { ...newData[unitName] };
        }
        cells.forEach((cellValue, cellIndex) => {
          const targetColIndex = startColIndex + cellIndex;
          if (targetColIndex >= FLEET_COUNTS_COLUMNS.length) return;
          newData[unitName][FLEET_COUNTS_COLUMNS[targetColIndex]] = cellValue.trim().replace(",", ".");
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handlePersonnelPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setPersonnelGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) newData.push({ unit: "", name: "", rotaOrani: "", tvsOrani: "", checkInOrani: "", smsOrani: "" });
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < PERSONNEL_COLUMNS.length) {
            const colKey = PERSONNEL_COLUMNS[targetColIndex].key;
            let val = cellValue.trim();
            if (colKey === "unit") val = resolveUnitName(val, customAliases);
            else if (colKey !== "name") val = val.replace(",", ".");
            newData[targetRowIndex] = { ...newData[targetRowIndex], [colKey]: val };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleKmsPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setKmsGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) newData.push({ unit: "", plate: "", tarih: "", km: "" });
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < KMS_COLUMNS.length) {
            const colKey = KMS_COLUMNS[targetColIndex].key;
            let val = cellValue.trim();
            if (colKey === "unit") val = resolveUnitName(val, customAliases);
            newData[targetRowIndex] = { ...newData[targetRowIndex], [colKey]: val };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleAtsPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setAtsGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) newData.push({ plate: "" });
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < ATS_COLUMNS.length) {
            newData[targetRowIndex] = {
              ...newData[targetRowIndex],
              [ATS_COLUMNS[targetColIndex].key]: cellValue.trim().toLocaleUpperCase("tr-TR")
            };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleQuantitiesPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setQuantitiesGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) newData.push({ tarih: "", name: "", type: "", birim: "", count: "" });
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < QUANTITIES_COLUMNS.length) {
            const colKey = QUANTITIES_COLUMNS[targetColIndex].key;
            let val = cellValue.trim();
            if (colKey === "birim") val = resolveUnitName(val, customAliases);
            newData[targetRowIndex] = { ...newData[targetRowIndex], [colKey]: val };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleFleetMonthlyPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setFleetMonthlyGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) {
          newData.push({ unit: "", plate: "", owner: "", status: "", type: "", brand: "", model: "", year: "", volume: "" });
        }
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < FLEET_MONTHLY_COLUMNS.length) {
            const colKey = FLEET_MONTHLY_COLUMNS[targetColIndex].key;
            let val = cellValue.trim();
            if (colKey === "unit") val = resolveUnitName(val, customAliases);
            newData[targetRowIndex] = { ...newData[targetRowIndex], [colKey]: val };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleNihaiTeslimPaste = (e, startRowIndex, startColIndex) => {
    e.preventDefault();
    const rows = e.clipboardData.getData("text").split(/\r\n|\n|\r/).filter((row) => row.trim() !== "");
    setNihaiTeslimGrid((prev) => {
      const newData = [...prev];
      rows.forEach((row, rIndex) => {
        const targetRowIndex = startRowIndex + rIndex;
        while (!newData[targetRowIndex]) newData.push({ unit: "", score: "" });
        row.split("\t").forEach((cellValue, cIndex) => {
          const targetColIndex = startColIndex + cIndex;
          if (targetColIndex < NIHAI_TESLIM_COLUMNS.length) {
            const colKey = NIHAI_TESLIM_COLUMNS[targetColIndex].key;
            let val = cellValue.trim();
            if (colKey === "unit") val = resolveUnitName(val, customAliases);
            else if (targetColIndex === 1) val = val.replace(",", ".");
            newData[targetRowIndex] = { ...newData[targetRowIndex], [colKey]: val };
          }
        });
      });
      return newData;
    });
    setPendingChanges(true);
  };

  const handleKeyDown = (e, rIndex, cIndex) => {
    if (e.key === "Delete") {
      e.preventDefault();
      if (selection.start && selection.end) {
        const minR = Math.min(selection.start.r, selection.end.r);
        const maxR = Math.max(selection.start.r, selection.end.r);
        const minC = Math.min(selection.start.c, selection.end.c);
        const maxC = Math.max(selection.start.c, selection.end.c);

        if (activeTab === "performance") {
          setGridData((prev) => {
            const d = { ...prev };
            for (let r = minR; r <= maxR; r++) {
              const u = UNITS[r];
              if (d[u]) {
                d[u] = { ...d[u] };
                for (let c = minC; c <= maxC; c++) d[u][MONTH_INDICES[c]] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "fleetCounts") {
          setFleetCountsGrid((prev) => {
            const d = { ...prev };
            for (let r = minR; r <= maxR; r++) {
              const u = UNITS[r];
              if (d[u]) {
                d[u] = { ...d[u] };
                for (let c = minC; c <= maxC; c++) d[u][FLEET_COUNTS_COLUMNS[c]] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "personnel") {
          setPersonnelGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][PERSONNEL_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "kms") {
          setKmsGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][KMS_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "ats") {
          setAtsGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][ATS_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "quantities") {
          setQuantitiesGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][QUANTITIES_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "fleetMonthly") {
          setFleetMonthlyGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][FLEET_MONTHLY_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        } else if (activeTab === "nihaiTeslim") {
          setNihaiTeslimGrid((prev) => {
            const d = [...prev];
            for (let r = minR; r <= maxR; r++) {
              if (d[r]) {
                d[r] = { ...d[r] };
                for (let c = minC; c <= maxC; c++) d[r][NIHAI_TESLIM_COLUMNS[c].key] = "";
              }
            }
            return d;
          });
        }

        setPendingChanges(true);
      }
      return;
    }

    let maxCols = 12;
    let maxRows = UNITS.length;
    if (activeTab === "fleetCounts") maxCols = 6;
    if (activeTab === "personnel") { maxCols = 6; maxRows = personnelGrid.length; }
    if (activeTab === "kms") { maxCols = 4; maxRows = kmsGrid.length; }
    if (activeTab === "ats") { maxCols = 1; maxRows = atsGrid.length; }
    if (activeTab === "quantities") { maxCols = 5; maxRows = quantitiesGrid.length; }
    if (activeTab === "fleetMonthly") { maxCols = 9; maxRows = fleetMonthlyGrid.length; }
    if (activeTab === "nihaiTeslim") { maxCols = 2; maxRows = nihaiTeslimGrid.length; }

    let nextR = rIndex;
    let nextC = cIndex;
    let move = false;
    if (e.key === "ArrowRight") { move = true; if (cIndex < maxCols - 1) nextC++; }
    else if (e.key === "ArrowLeft") { move = true; if (cIndex > 0) nextC--; }
    else if (e.key === "ArrowDown") { move = true; if (rIndex < maxRows - 1) nextR++; }
    else if (e.key === "ArrowUp") { move = true; if (rIndex > 0) nextR--; }

    if (move) {
      e.preventDefault();
      let colId;
      if (activeTab === "performance") colId = MONTH_INDICES[nextC];
      else if (activeTab === "fleetCounts") colId = FLEET_COUNTS_COLUMNS[nextC];
      else if (activeTab === "personnel") colId = PERSONNEL_COLUMNS[nextC].key;
      else if (activeTab === "kms") colId = KMS_COLUMNS[nextC].key;
      else if (activeTab === "ats") colId = ATS_COLUMNS[nextC].key;
      else if (activeTab === "quantities") colId = QUANTITIES_COLUMNS[nextC].key;
      else if (activeTab === "fleetMonthly") colId = FLEET_MONTHLY_COLUMNS[nextC].key;
      else if (activeTab === "nihaiTeslim") colId = NIHAI_TESLIM_COLUMNS[nextC].key;

      const nextElement = document.getElementById(`cell-${activeTab}-${nextR}-${colId}`);
      if (nextElement) {
        nextElement.focus();
        nextElement.select();
        setSelection({ start: { r: nextR, c: nextC }, end: { r: nextR, c: nextC }, isDragging: false });
      }
    }
  };

  // Tanınmayan birimleri tespit edip etkileşimli öğretme penceresini açar
  const checkUnknownUnitsOrPrompt = (resolvedUnitList, allowUnknown) => {
    if (allowUnknown) return false;
    const unknowns = [...new Set(resolvedUnitList.filter((u) => u && !UNITS.includes(u)))];
    if (unknowns.length === 0) return false;

    const initialSelections = {};
    unknowns.forEach((u) => {
      initialSelections[u] = "";
    });
    setUnknownModal({
      open: true,
      units: unknowns,
      selections: initialSelections,
      learnPermanently: true
    });
    return true;
  };

  const executeSave = async (aliasesToUse = customAliases, allowUnknown = false) => {
    const targetYear = parseInt(selectedYear, 10);
    const targetMonth = parseInt(selectedMonth, 10);

    setLocalSaving(true);
    try {
      if (activeTab === "performance") {
        let recordsToUpdate = [];
        UNITS.forEach((unit) => {
          const unitRow = gridData[unit] || {};
          MONTH_INDICES.forEach((month) => {
            const rawVal = unitRow[month];
            const cleanStr = rawVal !== undefined && rawVal !== null ? String(rawVal).trim().replace(",", ".") : "";
            const origRec = allData.find((d) => d.unit === unit && Number(d.year) === targetYear && Number(d.month) === month);
            const origVal = origRec ? origRec[selectedMetric] : null;
            let finalVal = null;
            if (cleanStr !== "") {
              const p = parseFloat(cleanStr);
              const isCount =
                selectedMetric.includes("Kargo") ||
                selectedMetric.includes("Adet") ||
                selectedMetric.includes("Sikayet") ||
                selectedMetric === "teslimDusulen" ||
                selectedMetric === "transferGecikme";
              if (!Number.isNaN(p)) {
                finalVal = isCount ? Math.round(p) : Number(p.toFixed(2));
              } else return;
            }
            if ((origVal !== null && finalVal === null) || origVal !== finalVal) {
              if (!((origVal === null || origVal === undefined) && finalVal === null)) {
                recordsToUpdate.push({
                  id: makeSafeDocId(unit, targetYear, month),
                  unit,
                  year: targetYear,
                  month,
                  [selectedMetric]: finalVal
                });
              }
            }
          });
        });
        if (recordsToUpdate.length === 0) return alert("Değişiklik yok.");
        await onSaveBatch(recordsToUpdate);
        setPendingChanges(false);
        alert("Performans verileri kaydedildi.");

      } else if (activeTab === "fleetCounts") {
        const ops = [];
        UNITS.forEach((unit) => {
          const row = fleetCountsGrid[unit] || {};
          const original =
            fleetMonthlyCounts.find(
              (d) => d.unit === unit && Number(d.year) === targetYear && Number(d.month) === targetMonth
            ) || {};
          if (
            row.ozmal != original.ozmal ||
            row.ozMasHar != original.ozMasHar ||
            row.kiralik != original.kiralik ||
            row.destek != original.destek ||
            row.motor != original.motor ||
            row.parcaBasi != original.parcaBasi
          ) {
            const docId = makeSafeDocId(unit, targetYear, targetMonth);
            ops.push({
              type: "set",
              merge: true,
              ref: doc(db, "artifacts", appId, "public", "data", "fleet_monthly_counts", docId),
              data: {
                unit,
                year: targetYear,
                month: targetMonth,
                ozmal: row.ozmal !== null && row.ozmal !== undefined ? row.ozmal : "",
                ozMasHar: row.ozMasHar !== null && row.ozMasHar !== undefined ? row.ozMasHar : "",
                kiralik: row.kiralik !== null && row.kiralik !== undefined ? row.kiralik : "",
                destek: row.destek !== null && row.destek !== undefined ? row.destek : "",
                motor: row.motor !== null && row.motor !== undefined ? row.motor : "",
                parcaBasi: row.parcaBasi !== null && row.parcaBasi !== undefined ? row.parcaBasi : ""
              }
            });
          }
        });
        if (ops.length === 0) return alert("Değişiklik yapmadınız.");
        await commitBatchOps(ops);
        setPendingChanges(false);
        alert(`${ops.length} birimin aylık filo adetleri güncellendi.`);

      } else if (activeTab === "fleetMonthly") {
        const validRows = fleetMonthlyGrid.filter(
          (row) => row.plate && String(row.plate).trim() !== "" && row.unit && String(row.unit).trim() !== ""
        );
        const existingDocs = await getExistingDocsForPeriod("fleet_monthly", targetYear, targetMonth);

        if (validRows.length === 0) {
          if (existingDocs.length === 0) return alert("Bu dönem için silinecek araç kaydı yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} dönemine ait TÜM Araç Listesi (${existingDocs.length} birim kaydı) tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const deleteOps = existingDocs.map((docSnap) => ({ type: "delete", ref: docSnap.ref }));
          await commitBatchOps(deleteOps);
          setPendingChanges(false);
          alert("Araç Listesi (tüm eski ve eşleşmeyen kayıtlar dahil) tamamen silindi.");
          return;
        }

        const grouped = {};
        validRows.forEach((r) => {
          const unit = resolveUnitName(r.unit, aliasesToUse);
          const docId = makeSafeDocId(unit, targetYear, targetMonth);
          if (!grouped[docId]) grouped[docId] = { unit, year: targetYear, month: targetMonth, records: [] };
          grouped[docId].records.push({
            plate: String(r.plate).trim().toLocaleUpperCase("tr-TR"),
            owner: r.owner || "",
            status: r.status || "",
            type: r.type || "",
            brand: r.brand || "",
            model: r.model || "",
            year: r.year || "",
            volume: r.volume || ""
          });
        });

        if (checkUnknownUnitsOrPrompt(Object.values(grouped).map((g) => g.unit), allowUnknown)) return;

        if (
          !window.confirm(
            `${validRows.length} adet aylık araç bilgisi (${Object.keys(grouped).length} birim) kaydedilecek. Bu aya ait önceki tüm kayıtlar silinip sadece bu liste geçerli olacak. Onaylıyor musunuz?`
          )
        )
          return;

        const newDocIds = new Set(Object.keys(grouped));
        const ops = [];
        existingDocs.forEach((docSnap) => {
          if (!newDocIds.has(docSnap.id)) {
            ops.push({ type: "delete", ref: docSnap.ref });
          }
        });
        Object.keys(grouped).forEach((docId) => {
          ops.push({
            type: "set",
            merge: false,
            ref: doc(db, "artifacts", appId, "public", "data", "fleet_monthly", docId),
            data: grouped[docId]
          });
        });

        await commitBatchOps(ops);
        setPendingChanges(false);
        alert(`${MONTH_NAMES[targetMonth]} ${targetYear} için Aylık Filo Listesi güncellendi.`);

      } else if (activeTab === "nihaiTeslim") {
        const validRows = nihaiTeslimGrid.filter((r) => r.unit && String(r.unit).trim() !== "" && r.score !== "");
        const existingMonthDocs = allData.filter(
          (d) =>
            Number(d.year) === targetYear &&
            Number(d.month) === targetMonth &&
            d.nihaiTeslim !== undefined &&
            d.nihaiTeslim !== null
        );

        if (validRows.length === 0) {
          if (existingMonthDocs.length === 0) return alert("Değişiklik yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} Nihai Teslim Performansları tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const recordsToUpdate = existingMonthDocs.map((d) => ({
            id: d.id,
            unit: d.unit,
            year: targetYear,
            month: targetMonth,
            nihaiTeslim: null
          }));
          await onSaveBatch(recordsToUpdate);
          setPendingChanges(false);
          alert("Nihai Teslim verileri tamamen silindi.");
          return;
        }

        const newMap = {};
        validRows.forEach((r) => {
          const unit = resolveUnitName(r.unit, aliasesToUse);
          let val = String(r.score).replace(/%/g, "").replace(/\s/g, "").replace(/,/g, ".");
          val = parseFloat(val);
          if (!isNaN(val)) {
            const docId = makeSafeDocId(unit, targetYear, targetMonth);
            newMap[docId] = {
              id: docId,
              unit,
              year: targetYear,
              month: targetMonth,
              nihaiTeslim: Number(val.toFixed(2))
            };
          }
        });

        if (checkUnknownUnitsOrPrompt(Object.values(newMap).map((g) => g.unit), allowUnknown)) return;

        const recordsToUpdate = [...Object.values(newMap)];
        existingMonthDocs.forEach((d) => {
          if (!newMap[d.id]) {
            recordsToUpdate.push({
              id: d.id,
              unit: d.unit,
              year: targetYear,
              month: targetMonth,
              nihaiTeslim: null
            });
          }
        });

        await onSaveBatch(recordsToUpdate);
        setPendingChanges(false);
        alert(`${MONTH_NAMES[targetMonth]} ${targetYear} için Nihai Teslim Performansları güncellendi.`);

      } else if (activeTab === "personnel") {
        const validRows = personnelGrid.filter(
          (r) => r.unit && String(r.unit).trim() !== "" && r.name && String(r.name).trim() !== ""
        );
        const existingMonthDocs = allData.filter(
          (d) =>
            Number(d.year) === targetYear &&
            Number(d.month) === targetMonth &&
            d.personnel &&
            d.personnel.length > 0
        );

        if (validRows.length === 0) {
          if (existingMonthDocs.length === 0) return alert("Değişiklik yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} Personel Performansları tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const recordsToUpdate = existingMonthDocs.map((d) => ({
            id: d.id,
            unit: d.unit,
            year: targetYear,
            month: targetMonth,
            personnel: []
          }));
          await onSaveBatch(recordsToUpdate);
          setPendingChanges(false);
          alert("Personel verileri tamamen silindi.");
          return;
        }

        const groupedByDocId = {};
        validRows.forEach((r) => {
          const unitName = resolveUnitName(r.unit, aliasesToUse);
          const docId = makeSafeDocId(unitName, targetYear, targetMonth);
          if (!groupedByDocId[docId]) {
            groupedByDocId[docId] = { id: docId, unit: unitName, year: targetYear, month: targetMonth, personnel: [] };
          }
          groupedByDocId[docId].personnel.push({
            name: r.name.trim(),
            rotaOrani: r.rotaOrani !== "" && r.rotaOrani !== null && r.rotaOrani !== undefined ? parseFloat(String(r.rotaOrani).replace(",", ".")) : null,
            tvsOrani: r.tvsOrani !== "" && r.tvsOrani !== null && r.tvsOrani !== undefined ? parseFloat(String(r.tvsOrani).replace(",", ".")) : null,
            checkInOrani: r.checkInOrani !== "" && r.checkInOrani !== null && r.checkInOrani !== undefined ? parseFloat(String(r.checkInOrani).replace(",", ".")) : null,
            smsOrani: r.smsOrani !== "" && r.smsOrani !== null && r.smsOrani !== undefined ? parseFloat(String(r.smsOrani).replace(",", ".")) : null
          });
        });

        if (checkUnknownUnitsOrPrompt(Object.values(groupedByDocId).map((g) => g.unit), allowUnknown)) return;

        const recordsToUpdate = [...Object.values(groupedByDocId)];
        existingMonthDocs.forEach((d) => {
          if (!groupedByDocId[d.id]) {
            recordsToUpdate.push({
              id: d.id,
              unit: d.unit,
              year: targetYear,
              month: targetMonth,
              personnel: []
            });
          }
        });

        await onSaveBatch(recordsToUpdate);
        setPendingChanges(false);
        alert("Personel verileri başarıyla kaydedildi!");

      } else if (activeTab === "kms") {
        const validRows = kmsGrid.filter((r) => r.unit && r.plate && r.tarih && r.km !== "");
        const existingDocs = await getExistingDocsForPeriod("fleet_daily_kms", targetYear, targetMonth);

        if (validRows.length === 0) {
          if (existingDocs.length === 0) return alert("Bu dönem için silinecek KM verisi yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} Günlük KM verileri (${existingDocs.length} birim kaydı) tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const deleteOps = existingDocs.map((docSnap) => ({ type: "delete", ref: docSnap.ref }));
          await commitBatchOps(deleteOps);
          setPendingChanges(false);
          setRefreshTrigger((prev) => prev + 1);
          alert("Günlük KM verileri tamamen silindi.");
          return;
        }

        const grouped = {};
        validRows.forEach((r) => {
          const parts = String(r.tarih).split(/[./-]/);
          if (parts.length > 0) {
            const day = parseInt(parts[0], 10);
            const unit = resolveUnitName(r.unit, aliasesToUse);
            const docId = makeSafeDocId(unit, targetYear, targetMonth);
            if (!grouped[docId]) grouped[docId] = { unit, year: targetYear, month: targetMonth, records: [] };
            grouped[docId].records.push({
              plate: String(r.plate).trim().toLocaleUpperCase("tr-TR"),
              date: r.tarih,
              day,
              km: String(r.km).replace(/\s/g, "").replace(",", ".")
            });
          }
        });

        if (checkUnknownUnitsOrPrompt(Object.values(grouped).map((g) => g.unit), allowUnknown)) return;

        if (
          !window.confirm(
            `${validRows.length} adet günlük KM verisi kaydedilecek. Bu aya ait önceki tüm kayıtlar silinip sadece bu liste geçerli olacak. Onaylıyor musunuz?`
          )
        )
          return;

        const newDocIds = new Set(Object.keys(grouped));
        const ops = [];
        existingDocs.forEach((docSnap) => {
          if (!newDocIds.has(docSnap.id)) {
            ops.push({ type: "delete", ref: docSnap.ref });
          }
        });
        Object.keys(grouped).forEach((docId) => {
          ops.push({
            type: "set",
            merge: false,
            ref: doc(db, "artifacts", appId, "public", "data", "fleet_daily_kms", docId),
            data: grouped[docId]
          });
        });

        await commitBatchOps(ops);
        setPendingChanges(false);
        setRefreshTrigger((prev) => prev + 1);
        alert(`${MONTH_NAMES[targetMonth]} ${targetYear} için Günlük KM verileri güncellendi.`);

      } else if (activeTab === "ats") {
        const validRows = atsGrid.filter((r) => r.plate && String(r.plate).trim() !== "");
        const existingDocs = await getExistingDocsForPeriod("fleet_ats", targetYear, targetMonth);

        if (validRows.length === 0) {
          if (existingDocs.length === 0) return alert("Bu dönem için silinecek ATS kaydı yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} dönemi ATS verileri tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const deleteOps = existingDocs.map((docSnap) => ({ type: "delete", ref: docSnap.ref }));
          await commitBatchOps(deleteOps);
          setPendingChanges(false);
          setRefreshTrigger((prev) => prev + 1);
          alert("ATS verileri tamamen silindi.");
          return;
        }

        if (
          !window.confirm(
            `${validRows.length} adet ATS'si olmayan plaka kaydedilecek. Önceki kayıtlar silinip bu liste geçerli olacak. Onaylıyor musunuz?`
          )
        )
          return;

        const newDocsMap = {};
        validRows.forEach((r) => {
          const plateClean = String(r.plate).trim().toLocaleUpperCase("tr-TR");
          const docId = `${plateClean.replace(/\//g, "_")}-${targetYear}-${targetMonth}`;
          newDocsMap[docId] = { plate: plateClean, year: targetYear, month: targetMonth };
        });

        const ops = [];
        existingDocs.forEach((docSnap) => {
          if (!newDocsMap[docSnap.id]) {
            ops.push({ type: "delete", ref: docSnap.ref });
          }
        });
        Object.keys(newDocsMap).forEach((docId) => {
          ops.push({
            type: "set",
            merge: false,
            ref: doc(db, "artifacts", appId, "public", "data", "fleet_ats", docId),
            data: newDocsMap[docId]
          });
        });

        await commitBatchOps(ops);
        setPendingChanges(false);
        setRefreshTrigger((prev) => prev + 1);
        alert("ATS Cihazı Olmayanlar başarıyla kaydedildi.");

      } else if (activeTab === "quantities") {
        const validRows = quantitiesGrid.filter((r) => r.tarih && r.birim && r.name && r.count !== "");
        const existingDocs = await getExistingDocsForPeriod("personnel_quantities", targetYear, targetMonth);

        if (validRows.length === 0) {
          if (existingDocs.length === 0) return alert("Bu dönem için silinecek Personel Adet verisi yok.");
          if (
            !window.confirm(
              `Ekran boş. Kaydederseniz ${MONTH_NAMES[targetMonth]} ${targetYear} Personel Adet verileri tamamen SİLİNECEK. Onaylıyor musunuz?`
            )
          )
            return;
          const deleteOps = existingDocs.map((docSnap) => ({ type: "delete", ref: docSnap.ref }));
          await commitBatchOps(deleteOps);
          setPendingChanges(false);
          alert("Personel Adet verileri tamamen silindi.");
          return;
        }

        const grouped = {};
        validRows.forEach((r) => {
          const parts = String(r.tarih).split(/[./-]/);
          if (parts.length > 0) {
            const day = parseInt(parts[0], 10);
            const unit = resolveUnitName(r.birim, aliasesToUse);
            const docId = makeSafeDocId(unit, targetYear, targetMonth);
            if (!grouped[docId]) grouped[docId] = { unit, year: targetYear, month: targetMonth, records: [] };
            grouped[docId].records.push({
              date: r.tarih,
              day,
              name: r.name.trim(),
              type: (r.type || "").trim(),
              count: parseInt(String(r.count).replace(/\D/g, ""), 10) || 0
            });
          }
        });

        if (checkUnknownUnitsOrPrompt(Object.values(grouped).map((g) => g.unit), allowUnknown)) return;

        const newDocIds = new Set(Object.keys(grouped));
        const ops = [];
        existingDocs.forEach((docSnap) => {
          if (!newDocIds.has(docSnap.id)) {
            ops.push({ type: "delete", ref: docSnap.ref });
          }
        });
        Object.keys(grouped).forEach((docId) => {
          ops.push({
            type: "set",
            merge: false,
            ref: doc(db, "artifacts", appId, "public", "data", "personnel_quantities", docId),
            data: grouped[docId]
          });
        });

        await commitBatchOps(ops);
        setPendingChanges(false);
        alert(`${MONTH_NAMES[targetMonth]} ${targetYear} için Personel Adetleri güncellendi.`);
      }
    } catch (e) {
      console.error("Kaydetme hatası:", e);
      alert("Hata oluştu: " + e.message);
    } finally {
      setLocalSaving(false);
    }
  };

  const handleSave = () => executeSave(customAliases, false);

  // Tanınmayan birim penceresinden "Eşleştir ve Kaydet" dendiğinde
  const handleConfirmUnknownUnits = async () => {
    const newlyMapped = {};
    Object.entries(unknownModal.selections).forEach(([rawUnit, targetUnit]) => {
      if (targetUnit) {
        const key = toUnitKey(rawUnit);
        if (key) {
          newlyMapped[key] = { raw: rawUnit, target: targetUnit };
        }
      }
    });

    const effectiveAliases = { ...customAliases, ...newlyMapped };
    if (unknownModal.learnPermanently && Object.keys(newlyMapped).length > 0) {
      await persistCustomAliases(effectiveAliases);
    }
    applyAliasesToActiveGrid(effectiveAliases);
    setUnknownModal({ open: false, units: [], selections: {}, learnPermanently: true });
    await executeSave(effectiveAliases, true);
  };

  const handleSaveWithoutMapping = async () => {
    setUnknownModal({ open: false, units: [], selections: {}, learnPermanently: true });
    await executeSave(customAliases, true);
  };

  // Hücre birim adı tanınıyor mu kontrolü (görsel uyarı için)
  const isUnrecognizedUnitCell = (val) => {
    if (!val || !String(val).trim()) return false;
    return !UNITS.includes(resolveUnitName(val, customAliases));
  };

  if (isLoadingData) {
    return (
      <div className="fixed inset-0 bg-white z-50 flex flex-col items-center justify-center">
        <RefreshCw className="animate-spin text-blue-600 mb-4" size={48} />
        <p className="text-slate-600 font-bold">Yükleniyor...</p>
      </div>
    );
  }

  const customAliasEntries = Object.entries(customAliases).sort((a, b) =>
    String(a[1]?.raw || a[0]).localeCompare(String(b[1]?.raw || b[0]), "tr-TR")
  );

  return (
    <div className="fixed inset-0 bg-white z-50 flex flex-col">
      <div className="bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between shadow-md gap-2">
        <div className="flex items-center gap-3">
          <Grid className="text-blue-400" size={24} />
          <div>
            <h2 className="text-lg font-bold">Veri Giriş Paneli</h2>
            {pendingChanges && (
              <span className="text-xs bg-yellow-500 text-black px-2 py-0.5 rounded font-bold">
                Kaydedilmemiş Değişiklikler Var
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <button
            onClick={() => setShowAliasModal(true)}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-sm font-bold shadow-lg transition-colors flex items-center gap-2"
            title="Farklı yazılan birim adlarını sisteme öğretin"
          >
            <BookOpen size={16} /> Birim Eşleştir (Eğit)
            {customAliasEntries.length > 0 && (
              <span className="bg-white/20 px-1.5 py-0.5 rounded text-xs">{customAliasEntries.length}</span>
            )}
          </button>
          <button
            onClick={handleExportExcel}
            className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-sm font-bold shadow-lg transition-colors flex items-center gap-2"
            disabled={isExporting}
          >
            {isExporting ? <RefreshCw className="animate-spin" size={16} /> : <Download size={16} />} Excel'e Aktar
          </button>
          <button
            onClick={handleSave}
            className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg text-sm font-bold shadow-lg transition-colors flex items-center gap-2"
            disabled={isSaving || localSaving}
          >
            {isSaving || localSaving ? <RefreshCw className="animate-spin" size={16} /> : <Save size={16} />} Kaydet
          </button>
          <button
            onClick={onClose}
            className="bg-slate-700 hover:bg-slate-600 text-white px-4 py-2 rounded-lg text-sm transition-colors flex items-center gap-2"
          >
            <LogOut size={16} /> Çıkış
          </button>
        </div>
      </div>

      <div className="bg-slate-100 border-b border-slate-200">
        <div className="flex overflow-x-auto no-scrollbar">
          <button onClick={() => setActiveTab("performance")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "performance" ? "bg-white text-blue-600 border-b-2 border-blue-600" : "text-slate-500 hover:bg-slate-200"}`}><Layers size={16} /> Yük Performans</button>
          <button onClick={() => setActiveTab("personnel")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "personnel" ? "bg-white text-purple-600 border-b-2 border-purple-600" : "text-slate-500 hover:bg-slate-200"}`}><Users size={16} /> Personel Performans</button>
          <button onClick={() => setActiveTab("quantities")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "quantities" ? "bg-white text-pink-600 border-b-2 border-pink-600" : "text-slate-500 hover:bg-slate-200"}`}><BarChart2 size={16} /> Personel Adet Girişi</button>
          <button onClick={() => setActiveTab("fleetCounts")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "fleetCounts" ? "bg-white text-orange-600 border-b-2 border-orange-600" : "text-slate-500 hover:bg-slate-200"}`}><Package size={16} /> Aylık Araç Adetleri</button>
          <button onClick={() => setActiveTab("fleetMonthly")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "fleetMonthly" ? "bg-white text-emerald-600 border-b-2 border-emerald-600" : "text-slate-500 hover:bg-slate-200"}`}><ClipboardList size={16} /> Aylık Araç Listesi</button>
          <button onClick={() => setActiveTab("kms")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "kms" ? "bg-white text-red-600 border-b-2 border-red-600" : "text-slate-500 hover:bg-slate-200"}`}><Gauge size={16} /> Araç KM Girişi (Günlük)</button>
          <button onClick={() => setActiveTab("ats")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "ats" ? "bg-white text-teal-600 border-b-2 border-teal-600" : "text-slate-500 hover:bg-slate-200"}`}><SatelliteDish size={16} /> ATS Cihazı Olmayanlar</button>
          <button onClick={() => setActiveTab("nihaiTeslim")} className={`flex-shrink-0 px-4 py-3 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${activeTab === "nihaiTeslim" ? "bg-white text-amber-600 border-b-2 border-amber-600" : "text-slate-500 hover:bg-slate-200"}`}><CheckCircle2 size={16} /> Nihai Teslim Performansı</button>
        </div>

        {activeTab === "performance" && (
          <>
            <div className="p-3 flex gap-3 items-center justify-between border-b border-slate-200 bg-white">
              <div className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-md border border-slate-300 shadow-sm">
                <span className="text-xs font-bold text-slate-500 uppercase">Yıl:</span>
                <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))} className="bg-transparent font-bold text-slate-800 outline-none">
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
                <button onClick={handleAddYear} className="ml-2 bg-blue-100 hover:bg-blue-200 text-blue-700 px-2 py-0.5 rounded text-xs font-bold flex items-center gap-1 transition-colors">
                  <Plus size={12} /> Ekle
                </button>
              </div>
              <button onClick={handleClearGrid} className="flex items-center gap-1 px-3 py-1.5 bg-white text-orange-600 rounded border border-orange-200 text-xs font-bold hover:bg-orange-50 transition-colors">
                <RotateCcw size={14} /> Ekranı Temizle
              </button>
            </div>
            <div className="px-2 py-2 flex gap-2 overflow-x-auto no-scrollbar bg-slate-50 border-b border-slate-200">
              {EXTENDED_METRICS.map((metric) => (
                <button
                  key={metric.id}
                  onClick={() => setSelectedMetric(metric.id)}
                  className={`flex-shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                    selectedMetric === metric.id
                      ? "bg-slate-800 text-white shadow-md transform scale-105"
                      : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200"
                  }`}
                >
                  <Layers size={14} /> {metric.label}
                </button>
              ))}
            </div>
          </>
        )}

        {["personnel", "quantities", "fleetCounts", "fleetMonthly", "nihaiTeslim", "kms", "ats"].includes(activeTab) && (
          <div
            className={`p-3 border-b flex items-center gap-4 flex-wrap ${
              activeTab === "fleetCounts"
                ? "bg-orange-50 border-orange-100"
                : activeTab === "fleetMonthly"
                ? "bg-emerald-50 border-emerald-100"
                : activeTab === "nihaiTeslim"
                ? "bg-amber-50 border-amber-100"
                : activeTab === "kms"
                ? "bg-red-50 border-red-100"
                : activeTab === "quantities"
                ? "bg-pink-50 border-pink-100"
                : activeTab === "ats"
                ? "bg-teal-50 border-teal-100"
                : "bg-slate-50"
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-600">YIL:</span>
              <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))} className="bg-white border rounded px-2 py-1 text-sm font-bold outline-none">
                {availableYears.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-600">AY:</span>
              <select value={selectedMonth} onChange={(e) => setSelectedMonth(Number(e.target.value))} className="bg-white border rounded px-2 py-1 text-sm font-bold outline-none">
                {MONTH_NAMES.map((m, i) => i !== 0 && <option key={i} value={i}>{m}</option>)}
              </select>
            </div>

            {activeTab === "personnel" && <span className="text-xs text-purple-800 font-medium">(Birim | Ad Soyad | Rota | TVS | Check-in | SMS) sütunlarını kopyalayıp yapıştırın.</span>}
            {activeTab === "quantities" && <span className="text-xs text-pink-800 font-medium">(Tarih | Personel Adı | Türü | Birim | Adet) sütunlarını kopyalayıp yapıştırın.</span>}
            {activeTab === "fleetCounts" && <span className="text-xs text-orange-800 font-medium">(Özmal | Öz.Mas.Har | Kiralık | Destek | Motor | P.Başı) kopyalayın.</span>}
            {activeTab === "fleetMonthly" && <span className="text-xs text-emerald-800 font-medium">(Birim Adı | Plaka | Araç Sahibi | Araç Statü | Araç Cinsi | Marka | Model | Model Yılı | Hacim)</span>}
            {activeTab === "nihaiTeslim" && <span className="text-xs text-amber-800 font-medium">(Birim Adı | Nihai Teslim Performansı)</span>}
            {activeTab === "kms" && <span className="text-xs text-red-800 font-medium">(Birim Adı | Plaka | Tarih | KM)</span>}
            {activeTab === "ats" && <span className="text-xs text-teal-800 font-medium">Sadece Plaka kopyalayın. (Bu araçlar analiz ekranında "ATS YOK" olarak görünür).</span>}

            <div className="ml-auto flex gap-2">
              {["personnel", "quantities", "fleetMonthly", "nihaiTeslim", "kms"].includes(activeTab) && (
                <button
                  onClick={() => applyAliasesToActiveGrid(customAliases)}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white text-indigo-600 rounded border border-indigo-200 text-xs font-bold hover:bg-indigo-50 transition-colors"
                  title="Ekrandaki tüm birim adlarını sözlüğe göre otomatik düzelt"
                >
                  <Sparkles size={14} /> Birimleri Düzelt
                </button>
              )}
              <button onClick={handleClearGrid} className="flex items-center gap-1 px-3 py-1.5 bg-white text-orange-600 rounded border border-orange-200 text-xs font-bold hover:bg-orange-50 transition-colors">
                <RotateCcw size={14} /> Ekranı Temizle
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto bg-slate-50 select-none relative">
        <table className="w-full border-collapse text-sm bg-white">
          <thead className="bg-slate-200 sticky top-0 z-10 shadow-sm">
            <tr>
              {(activeTab === "performance" || activeTab === "fleetCounts") && (
                <th className="p-3 text-left font-bold text-slate-700 border-r border-slate-300 w-48 sticky left-0 bg-slate-200 z-20">
                  Birim ({UNITS.length})
                </th>
              )}
              {activeTab === "performance" &&
                MONTH_INDICES.map((month) => (
                  <th key={month} className="p-2 w-24 text-center font-bold text-slate-700 border-r border-slate-300 bg-slate-100">
                    {MONTH_NAMES[month]}
                  </th>
                ))}
              {activeTab === "fleetCounts" && (
                <>
                  <th className="p-2 w-24 text-center font-bold text-blue-700 border-r bg-blue-50">Özmal</th>
                  <th className="p-2 w-24 text-center font-bold text-cyan-700 border-r bg-cyan-50">Öz.M.H</th>
                  <th className="p-2 w-24 text-center font-bold text-indigo-700 border-r bg-indigo-50">Kiralık</th>
                  <th className="p-2 w-24 text-center font-bold text-rose-700 border-r bg-rose-50">Destek</th>
                  <th className="p-2 w-24 text-center font-bold text-orange-700 border-r bg-orange-50">Motor</th>
                  <th className="p-2 w-24 text-center font-bold text-purple-700 border-r bg-purple-50">P.Başı</th>
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "fleetMonthly" && (
                <>
                  {FLEET_MONTHLY_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-2 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "nihaiTeslim" && (
                <>
                  {NIHAI_TESLIM_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-3 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "personnel" && (
                <>
                  {PERSONNEL_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-3 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "quantities" && (
                <>
                  {QUANTITIES_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-3 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "kms" && (
                <>
                  {KMS_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-3 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
              {activeTab === "ats" && (
                <>
                  {ATS_COLUMNS.map((col) => (
                    <th key={col.key} className={`p-3 text-left font-bold text-slate-700 border-r border-slate-300 bg-slate-100 ${col.width}`}>
                      {col.label}
                    </th>
                  ))}
                  <th className="bg-slate-50 border-none"></th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {(activeTab === "performance" || activeTab === "fleetCounts") &&
              UNITS.map((unit, unitIndex) => {
                return (
                  <tr key={unit} className="border-b border-slate-200 hover:bg-blue-50 transition-colors group">
                    <td className="p-3 font-semibold text-slate-800 border-r border-slate-200 sticky left-0 bg-white group-hover:bg-blue-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">
                      {unit}
                    </td>
                    {activeTab === "performance"
                      ? MONTH_INDICES.map((month, colIndex) => {
                          const isSelected = isCellSelected(unitIndex, colIndex);
                          const val = gridData[unit]?.[month] !== undefined && gridData[unit]?.[month] !== null ? gridData[unit]?.[month] : "";
                          return (
                            <td key={month} className="p-0 border-r border-slate-100 relative">
                              <input
                                id={`cell-performance-${unitIndex}-${month}`}
                                type="text"
                                className={`w-full h-full p-2 text-center outline-none focus:z-10 relative transition-all text-slate-700 font-mono cursor-default ${
                                  isSelected ? "bg-blue-200 ring-1 ring-blue-400" : "bg-transparent focus:ring-2 focus:ring-blue-500 focus:bg-white"
                                }`}
                                placeholder="-"
                                value={val}
                                onChange={(e) => handleInputChange(unit, month, e.target.value)}
                                onPaste={(e) => handlePerformancePaste(e, unitIndex, colIndex)}
                                onKeyDown={(e) => handleKeyDown(e, unitIndex, colIndex)}
                                onFocus={(e) => handleFocus(e, unitIndex, colIndex)}
                                onMouseDown={() => handleMouseDown(unitIndex, colIndex)}
                                onMouseEnter={() => handleMouseEnter(unitIndex, colIndex)}
                                autoComplete="off"
                              />
                            </td>
                          );
                        })
                      : FLEET_COUNTS_COLUMNS.map((colKey, colIndex) => {
                          const isSelected = isCellSelected(unitIndex, colIndex);
                          const val = fleetCountsGrid[unit]?.[colKey] !== undefined && fleetCountsGrid[unit]?.[colKey] !== null ? fleetCountsGrid[unit]?.[colKey] : "";
                          return (
                            <td key={colKey} className="p-0 border-r border-slate-100 relative">
                              <input
                                id={`cell-fleetCounts-${unitIndex}-${colKey}`}
                                type="text"
                                className={`w-full h-full p-2 text-center outline-none focus:z-10 relative transition-all text-slate-700 font-mono cursor-default ${
                                  isSelected ? "bg-orange-200 ring-1 ring-orange-400" : "bg-transparent focus:ring-2 focus:ring-orange-500 focus:bg-white"
                                }`}
                                placeholder="-"
                                value={val}
                                onChange={(e) => handleFleetCountsChange(unit, colKey, e.target.value)}
                                onPaste={(e) => handleFleetCountsPaste(e, unitIndex, colIndex)}
                                onKeyDown={(e) => handleKeyDown(e, unitIndex, colIndex)}
                                onFocus={(e) => handleFocus(e, unitIndex, colIndex)}
                                onMouseDown={() => handleMouseDown(unitIndex, colIndex)}
                                onMouseEnter={() => handleMouseEnter(unitIndex, colIndex)}
                                autoComplete="off"
                              />
                            </td>
                          );
                        })}
                  </tr>
                );
              })}

            {activeTab === "fleetMonthly" &&
              fleetMonthlyGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-emerald-50 transition-colors">
                  {FLEET_MONTHLY_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] || "";
                    const isUnknown = col.key === "unit" && isUnrecognizedUnitCell(val);
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-fleetMonthly-${rIndex}-${col.key}`}
                          type="text"
                          title={isUnknown ? "Tanınmayan birim adı. Kaydet dediğinizde sisteme öğretebilirsiniz." : ""}
                          className={`w-full h-full p-2 text-left outline-none focus:z-10 relative transition-all font-mono text-xs cursor-default ${
                            isSelected
                              ? "bg-emerald-200 ring-1 ring-emerald-400 text-slate-800"
                              : isUnknown
                              ? "bg-amber-100 text-amber-900 font-bold focus:ring-2 focus:ring-amber-500"
                              : "bg-transparent text-slate-700 focus:ring-2 focus:ring-emerald-500 focus:bg-white"
                          }`}
                          value={val}
                          onChange={(e) => handleFleetMonthlyChange(rIndex, col.key, e.target.value)}
                          onBlur={(e) => col.key === "unit" && handleUnitCellBlur("fleetMonthly", rIndex, col.key, e.target.value)}
                          onPaste={(e) => handleFleetMonthlyPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}

            {activeTab === "nihaiTeslim" &&
              nihaiTeslimGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-amber-50 transition-colors">
                  {NIHAI_TESLIM_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] || "";
                    const isUnknown = col.key === "unit" && isUnrecognizedUnitCell(val);
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-nihaiTeslim-${rIndex}-${col.key}`}
                          type="text"
                          title={isUnknown ? "Tanınmayan birim adı. Kaydet dediğinizde sisteme öğretebilirsiniz." : ""}
                          className={`w-full h-full p-3 text-left outline-none focus:z-10 relative transition-all font-mono text-sm cursor-default ${
                            isSelected
                              ? "bg-amber-200 ring-1 ring-amber-400 text-slate-800"
                              : isUnknown
                              ? "bg-amber-100 text-amber-900 font-bold focus:ring-2 focus:ring-amber-500"
                              : "bg-transparent text-slate-700 focus:ring-2 focus:ring-amber-500 focus:bg-white"
                          }`}
                          value={val}
                          placeholder={col.label}
                          onChange={(e) => handleNihaiTeslimChange(rIndex, col.key, e.target.value)}
                          onBlur={(e) => col.key === "unit" && handleUnitCellBlur("nihaiTeslim", rIndex, col.key, e.target.value)}
                          onPaste={(e) => handleNihaiTeslimPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}

            {activeTab === "personnel" &&
              personnelGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-purple-50 transition-colors">
                  {PERSONNEL_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] !== undefined && row[col.key] !== null ? row[col.key] : "";
                    const isUnknown = col.key === "unit" && isUnrecognizedUnitCell(val);
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-personnel-${rIndex}-${col.key}`}
                          type="text"
                          title={isUnknown ? "Tanınmayan birim adı. Kaydet dediğinizde sisteme öğretebilirsiniz." : ""}
                          className={`w-full h-full p-2 ${
                            col.key === "name" || col.key === "unit" ? "text-left font-semibold" : "text-center"
                          } outline-none focus:z-10 relative transition-all font-mono text-sm cursor-default ${
                            isSelected
                              ? "bg-purple-200 ring-1 ring-purple-400 text-slate-800"
                              : isUnknown
                              ? "bg-amber-100 text-amber-900 font-bold focus:ring-2 focus:ring-amber-500"
                              : "bg-transparent text-slate-700 focus:ring-2 focus:ring-purple-500 focus:bg-white"
                          }`}
                          placeholder={col.key === "name" ? "Personel Adı" : col.key === "unit" ? "Birim" : "-"}
                          value={val}
                          onChange={(e) => handlePersonnelChange(rIndex, col.key, e.target.value)}
                          onBlur={(e) => col.key === "unit" && handleUnitCellBlur("personnel", rIndex, col.key, e.target.value)}
                          onPaste={(e) => handlePersonnelPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}

            {activeTab === "quantities" &&
              quantitiesGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-pink-50 transition-colors">
                  {QUANTITIES_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] !== undefined && row[col.key] !== null ? row[col.key] : "";
                    const isUnknown = col.key === "birim" && isUnrecognizedUnitCell(val);
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-quantities-${rIndex}-${col.key}`}
                          type="text"
                          title={isUnknown ? "Tanınmayan birim adı. Kaydet dediğinizde sisteme öğretebilirsiniz." : ""}
                          className={`w-full h-full p-2 text-left outline-none focus:z-10 relative transition-all font-mono text-sm cursor-default ${
                            isSelected
                              ? "bg-pink-200 ring-1 ring-pink-400 text-slate-800"
                              : isUnknown
                              ? "bg-amber-100 text-amber-900 font-bold focus:ring-2 focus:ring-amber-500"
                              : "bg-transparent text-slate-700 focus:ring-2 focus:ring-pink-500 focus:bg-white"
                          }`}
                          placeholder={col.label}
                          value={val}
                          onChange={(e) => handleQuantitiesChange(rIndex, col.key, e.target.value)}
                          onBlur={(e) => col.key === "birim" && handleUnitCellBlur("quantities", rIndex, col.key, e.target.value)}
                          onPaste={(e) => handleQuantitiesPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}

            {activeTab === "kms" &&
              kmsGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-red-50 transition-colors">
                  {KMS_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] !== undefined && row[col.key] !== null ? row[col.key] : "";
                    const isUnknown = col.key === "unit" && isUnrecognizedUnitCell(val);
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-kms-${rIndex}-${col.key}`}
                          type="text"
                          title={isUnknown ? "Tanınmayan birim adı. Kaydet dediğinizde sisteme öğretebilirsiniz." : ""}
                          className={`w-full h-full p-3 text-left outline-none focus:z-10 relative transition-all font-mono font-bold cursor-default ${
                            isSelected
                              ? "bg-red-200 ring-1 ring-red-400 text-slate-800"
                              : isUnknown
                              ? "bg-amber-100 text-amber-900 focus:ring-2 focus:ring-amber-500"
                              : "bg-transparent text-slate-700 focus:ring-2 focus:ring-red-500 focus:bg-white"
                          }`}
                          placeholder={col.label}
                          value={val}
                          onChange={(e) => handleKmsChange(rIndex, col.key, e.target.value)}
                          onBlur={(e) => col.key === "unit" && handleUnitCellBlur("kms", rIndex, col.key, e.target.value)}
                          onPaste={(e) => handleKmsPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}

            {activeTab === "ats" &&
              atsGrid.map((row, rIndex) => (
                <tr key={rIndex} className="border-b border-slate-200 hover:bg-teal-50 transition-colors">
                  {ATS_COLUMNS.map((col, cIndex) => {
                    const isSelected = isCellSelected(rIndex, cIndex);
                    const val = row[col.key] !== undefined && row[col.key] !== null ? row[col.key] : "";
                    return (
                      <td key={col.key} className="p-0 border-r border-slate-100 relative">
                        <input
                          id={`cell-ats-${rIndex}-${col.key}`}
                          type="text"
                          className={`w-full h-full p-3 text-left outline-none focus:z-10 relative transition-all text-slate-700 font-mono font-bold uppercase cursor-default ${
                            isSelected ? "bg-teal-200 ring-1 ring-teal-400" : "bg-transparent focus:ring-2 focus:ring-teal-500 focus:bg-white"
                          }`}
                          placeholder="Örn: 35GA123"
                          value={val}
                          onChange={(e) => handleAtsChange(rIndex, col.key, e.target.value)}
                          onPaste={(e) => handleAtsPaste(e, rIndex, cIndex)}
                          onKeyDown={(e) => handleKeyDown(e, rIndex, cIndex)}
                          onFocus={(e) => handleFocus(e, rIndex, cIndex)}
                          onMouseDown={() => handleMouseDown(rIndex, cIndex)}
                          onMouseEnter={() => handleMouseEnter(rIndex, cIndex)}
                          autoComplete="off"
                        />
                      </td>
                    );
                  })}
                  <td></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {/* ================= BİRİM EŞLEŞTİRME (EĞİTME) MODALI ================= */}
      {showAliasModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BookOpen className="text-indigo-400" size={20} />
                <div>
                  <h3 className="font-bold text-base">Birim Adı Eşleştirme (Admin Eğitimi)</h3>
                  <p className="text-xs text-slate-300">Farklı yazılan birim adlarını resmi birimlere kalıcı olarak bağlayın.</p>
                </div>
              </div>
              <button onClick={() => setShowAliasModal(false)} className="p-1.5 hover:bg-white/10 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              <form onSubmit={handleAddCustomAlias} className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-4 space-y-3">
                <div className="text-xs font-bold text-indigo-900 uppercase tracking-wider">Yeni Kural Öğret</div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={newAliasRaw}
                    onChange={(e) => setNewAliasRaw(e.target.value)}
                    placeholder="Kaynak yazım (Örn: AYDIN_DDN, LİMANTEPE ŞB)"
                    className="sm:col-span-5 px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800"
                  />
                  <div className="sm:col-span-1 text-center font-bold text-slate-400">→</div>
                  <select
                    value={newAliasTarget}
                    onChange={(e) => setNewAliasTarget(e.target.value)}
                    className="sm:col-span-4 px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="sm:col-span-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-2 px-3 rounded-lg text-sm flex items-center justify-center gap-1 transition-colors"
                  >
                    <Plus size={16} /> Ekle
                  </button>
                </div>
              </form>

              <div>
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Öğretilen Özel Eşleştirmeler ({customAliasEntries.length})
                </h4>
                {customAliasEntries.length === 0 ? (
                  <div className="text-sm text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl p-4 text-center">
                    Henüz özel kural eklenmedi. Yukarıdan ekleyebilir veya tanınmayan bir veri kaydettiğinizde otomatik öğretebilirsiniz.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {customAliasEntries.map(([key, item]) => (
                      <div key={key} className="px-4 py-2.5 flex items-center justify-between hover:bg-slate-50 text-sm">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                            {typeof item === "string" ? key : item.raw}
                          </span>
                          <span className="text-slate-400 font-bold">→</span>
                          <span className="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            {typeof item === "string" ? item : item.target}
                          </span>
                        </div>
                        <button
                          onClick={() => handleDeleteCustomAlias(key)}
                          className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 p-1.5 rounded-lg transition-colors"
                          title="Kuralı Sil"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
                <div className="text-xs font-bold text-emerald-900 uppercase tracking-wider mb-1.5">
                  Otomatik Tanınan Yerleşik Kurallar
                </div>
                <p className="text-xs text-emerald-800 leading-relaxed">
                  <strong>AYDIN / AYDIN_DDN / AYDIN DDN</strong> → AYDIN DDN &nbsp;•&nbsp;
                  <strong>LİMANTEPE / LİMANTEPE_İRT / LİMANTEPE İRT</strong> → LİMANTEPE İRT &nbsp;•&nbsp;
                  <strong>MARMARİS</strong> → MARMARİS İRT &nbsp;•&nbsp;
                  <strong>KALABAK</strong> → KALABAK DDN &nbsp;•&nbsp;
                  <strong>LODOS</strong> → LODOS DDN &nbsp;•&nbsp;
                  <strong>TORBA</strong> → TORBA DDN &nbsp;•&nbsp;
                  <strong>DOKUZ EYLÜL</strong> → DOKUZEYLÜL &nbsp;•&nbsp;
                  ayrıca tüm Türkçe karakter (i/İ, ş/s, ö/o...), alt çizgi (_) ve sonundaki ŞUBE/ŞB/ACENTE ekleri otomatik düzeltilir.
                </p>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                onClick={() => setShowAliasModal(false)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-sm font-bold transition-colors"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= TANINMAYAN BİRİMLERİ EŞLEŞTİRME MODALI ================= */}
      {unknownModal.open && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden border border-amber-200">
            <div className="bg-amber-500 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle size={22} />
                <div>
                  <h3 className="font-bold text-base">Tanınmayan Birim Adları Bulundu</h3>
                  <p className="text-xs text-amber-50">Hangi resmi birime ait olduklarını seçin, sistem bir daha sormasın.</p>
                </div>
              </div>
              <button
                onClick={() => setUnknownModal({ open: false, units: [], selections: {}, learnPermanently: true })}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {unknownModal.units.map((u) => (
                <div key={u} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-amber-50/60 border border-amber-200 rounded-xl">
                  <span className="font-mono font-bold text-sm text-amber-950">{u}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400 font-bold hidden sm:inline">→</span>
                    <select
                      value={unknownModal.selections[u] || ""}
                      onChange={(e) =>
                        setUnknownModal((prev) => ({
                          ...prev,
                          selections: { ...prev.selections, [u]: e.target.value }
                        }))
                      }
                      className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-amber-500 min-w-[200px]"
                    >
                      <option value="">-- Resmi Birim Seçin --</option>
                      {UNITS.map((officialUnit) => (
                        <option key={officialUnit} value={officialUnit}>
                          {officialUnit}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}

              <label className="flex items-center gap-2.5 pt-2 text-sm text-slate-700 font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={unknownModal.learnPermanently}
                  onChange={(e) =>
                    setUnknownModal((prev) => ({ ...prev, learnPermanently: e.target.checked }))
                  }
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                Bu eşleştirmeleri kalıcı olarak öğren (sonraki yüklemelerde otomatik düzelt)
              </label>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-end gap-2">
              <button
                onClick={() => setUnknownModal({ open: false, units: [], selections: {}, learnPermanently: true })}
                className="px-4 py-2 text-slate-600 hover:bg-slate-200 rounded-lg text-sm font-semibold transition-colors"
              >
                İptal
              </button>
              <button
                onClick={handleSaveWithoutMapping}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg text-sm font-semibold transition-colors"
              >
                Eşleştirmeden Kaydet
              </button>
              <button
                onClick={handleConfirmUnknownUnits}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors"
              >
                <Check size={16} /> Eşleştir ve Kaydet
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPanel;
