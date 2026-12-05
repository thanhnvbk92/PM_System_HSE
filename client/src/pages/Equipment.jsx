import React, { useEffect, useState, useMemo, useRef } from 'react';
import axios from 'axios';
import { Plus, Search, Warehouse, MapPin, Monitor, Printer, Camera, Download, Upload, X, Check, Zap, Maximize, Wrench, History, Filter, ShieldCheck } from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import Papa from 'papaparse';
import { useLanguage } from '../context/LanguageContext';

const Equipment = () => {
    const { t, lang } = useLanguage();
    const [items, setItems] = useState([]);
    const [showModal, setShowModal] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [columnFilters, setColumnFilters] = useState({
        category: '',
        owner_company: '',
        status: '',
        line_name: '',
        is_at_hse: ''
    });
    const [loading, setLoading] = useState(true);
    const [visibleCount, setVisibleCount] = useState(60);

    // Scanner State
    const [scanning, setScanning] = useState(false);
    const [qrScanner, setQrScanner] = useState(null);
    const [cameraCapabilities, setCameraCapabilities] = useState(null);
    const [zoomValue, setZoomValue] = useState(1);
    const [isTorchOn, setIsTorchOn] = useState(false);
    const captureInputRef = useRef(null);

    // Form State
    const [newEq, setNewEq] = useState({
        code: '', name: '', part_no: '', serial_no: '',
        category: '', category_id: '', owner_company: 'LGE', status: 'OK', jig_id: '',
        is_bulk: false, current_quantity: 1.0, unit: 'ea', min_stock: 0.0,
        is_calibrated: false, expiry_date: '', last_calibration: '', image_url: ''
    });

    // Maintenance State
    const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
    const [maintenanceLogs, setMaintenanceLogs] = useState([]);
    const [newMaintenance, setNewMaintenance] = useState({
        equipment_id: null,
        type: 'Damage',
        date: new Date().toISOString().split('T')[0],
        reported_by: '',
        technician: '',
        description: '',
        result_status: 'NG'
    });
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    const [selectedItemHistory, setSelectedItemHistory] = useState(null);
    const [combinedHistory, setCombinedHistory] = useState([]);

    // Location selection state
    const [lines, setLines] = useState([]);
    const [stations, setStations] = useState([]);
    const [jigs, setJigs] = useState([]);
    const [selectedLine, setSelectedLine] = useState('');
    const [selectedStation, setSelectedStation] = useState('');
    const [categories, setCategories] = useState([]);

    const filteredItems = useMemo(() => {
        return items.filter(item => {
            const s = searchTerm.toLowerCase().trim();
            const matchesSearch = !s ||
                item.code?.toLowerCase().includes(s) ||
                item.name?.toLowerCase().includes(s) ||
                item.part_no?.toLowerCase().includes(s) ||
                item.serial_no?.toLowerCase().includes(s);

            const matchesCategory = !columnFilters.category || (item.category === columnFilters.category || item.category_name === columnFilters.category);
            const matchesOwner = !columnFilters.owner_company || item.owner_company === columnFilters.owner_company;
            const matchesStatus = !columnFilters.status || item.status === columnFilters.status;
            const matchesLine = !columnFilters.line_name || (item.line_name === columnFilters.line_name || item.location_name === columnFilters.line_name);
            const matchesHSE = !columnFilters.is_at_hse || String(item.is_at_hse) === columnFilters.is_at_hse;

            return matchesSearch && matchesCategory && matchesOwner && matchesStatus && matchesLine && matchesHSE;
        });
    }, [items, searchTerm, columnFilters]);

    useEffect(() => {
        setVisibleCount(60);
    }, [searchTerm, columnFilters]);

    const resetFilters = () => {
        setSearchTerm('');
        setColumnFilters({ category: '', owner_company: '', status: '', line_name: '', is_at_hse: '' });
    };

    const formatDateForInput = (dateStr) => {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const fetchItems = async () => {
        setLoading(true);
        try {
            const res = await axios.get(`/api/equipment`);
            setItems(res.data);
        } catch (e) {
            console.error("Error fetching items:", e);
        } finally {
            setLoading(false);
        }
    };

    const fetchCategories = async () => {
        try {
            const res = await axios.get(`/api/categories`);
            setCategories(res.data);
        } catch (e) {
            console.error("Error fetching categories:", e);
        }
    };

    const fetchLines = async () => {
        try {
            const res = await axios.get(`/api/locations/lines`);
            setLines(res.data);
        } catch (e) {
            console.error("Error fetching lines:", e);
        }
    };

    useEffect(() => {
        fetchItems();
        fetchLines();
        fetchCategories();
    }, []);

    // Handle Location Cascading
    useEffect(() => {
        if (selectedLine) {
            axios.get(`/api/locations/stations/${selectedLine}`)
                .then(res => setStations(res.data));
            // Only clear station/jig if the line actually changed and it's not the one currently in newEq
            if (newEq.line_id !== selectedLine) {
                setStations([]); setJigs([]); setSelectedStation(``);
            }
        } else {
            setStations([]); setJigs([]); setSelectedStation(``);
        }
    }, [selectedLine]);

    useEffect(() => {
        if (newEq.last_calibration) {
            const calDate = new Date(newEq.last_calibration);
            if (!isNaN(calDate.getTime())) {
                const nextDate = new Date(calDate);
                nextDate.setFullYear(calDate.getFullYear() + 1);
                setNewEq(prev => ({ ...prev, expiry_date: nextDate.toISOString().split('T')[0] }));
            }
        }
    }, [newEq.last_calibration]);

    useEffect(() => {
        if (selectedStation) {
            axios.get(`/api/locations/jigs/${selectedStation}`)
                .then(res => setJigs(res.data));
            // Only clear jig if the station actually changed and it's not the one currently in newEq
            if (newEq.station_id !== selectedStation) {
                setJigs([]);
            }
        } else {
            setJigs([]);
        }
    }, [selectedStation]);

    // Maintenance & History Handlers
    const handleHistoryClick = async (item) => {
        setSelectedItemHistory(item);
        try {
            // Fetch calibrations
            const calRes = await axios.get(`/api/calibrations/${item.id}`);
            const calibrations = calRes.data.map(c => ({
                ...c,
                displayType: 'Calibration',
                date: c.calibration_date
            }));

            // Fetch maintenance logs
            const mainRes = await axios.get(`/api/maintenance/${item.id}`);
            const maintenance = mainRes.data.map(m => ({
                ...m,
                displayType: 'Maintenance',
                date: m.date
            }));

            // Combine and sort by date descending
            const combined = [...calibrations, ...maintenance].sort((a, b) => new Date(b.date) - new Date(a.date));
            setCombinedHistory(combined);
            setShowHistoryModal(true);
        } catch (e) {
            console.error("Error fetching history:", e);
            alert("Lá»—i khi táº£i lá»‹ch sá»­ thiáº¿t bá»‹");
        }
    };

    const handleMaintenanceClick = (item) => {
        setNewMaintenance({
            equipment_id: item.id,
            type: 'Damage',
            date: new Date().toISOString().split('T')[0],
            reported_by: '',
            technician: '',
            description: '',
            result_status: item.status === 'OK' ? 'NG' : 'OK'
        });
        setShowMaintenanceModal(true);
    };

    const handleSaveMaintenance = async () => {
        try {
            await axios.post(`/api/maintenance`, newMaintenance);
            alert("LÆ°u lá»‹ch sá»­ báº£o trÃ¬ thÃ nh cÃ´ng!");
            setShowMaintenanceModal(false);
            fetchItems(); // Refresh inventory to update status
        } catch (e) {
            console.error("Error saving maintenance:", e);
            alert("Lá»—i khi lÆ°u báº£o trÃ¬");
        }
    };

    const handleAdd = async (e) => {
        e.preventDefault();
        try {
            let res;
            if (newEq.id) {
                res = await axios.put(`/api/equipment/${newEq.id}`, newEq);
                alert(lang === 'vi' ? "Cáº­p nháº­t thiáº¿t bá»‹ thÃ nh cÃ´ng!" : "Equipment updated successfully!");
            } else {
                res = await axios.post(`/api/equipment`, newEq);
                if (window.confirm(lang === 'vi' ? `ThÃªm má»›i thÃ nh cÃ´ng! Báº¡n cÃ³ muá»‘n IN TEM NHÃƒN cho thiáº¿t bá»‹ nÃ y ngay khÃ´ng?` : "Added successfully! Do you want to PRINT LABEL for this equipment now?")) {
                    const printData = { ...newEq, code: res.data.code };
                    handlePrintLabel(printData);
                }
            }
            setShowModal(false);
            fetchItems();
            resetNewEq();
            sessionStorage.removeItem('equipment_form_draft');
        } catch (err) {
            if (err.response && err.response.status === 409) {
                const existing = err.response.data.existing;
                const msg = lang === 'vi'
                    ? `Cáº¢NH BÃO: Thiáº¿t bá»‹ vá»›i PN: ${existing.part_no} vÃ  SN: ${existing.serial_no} ÄÃƒ Tá»’N Táº I!\n\nMÃ£ thiáº¿t bá»‹: ${existing.code}\nTÃªn: ${existing.name}\nTráº¡ng thÃ¡i: ${existing.status}\n\nVui lÃ²ng kiá»ƒm tra láº¡i Ä‘á»ƒ trÃ¡nh nháº­p trÃ¹ng.`
                    : `WARNING: Equipment with PN: ${existing.part_no} and SN: ${existing.serial_no} ALREADY EXISTS!\n\nCode: ${existing.code}\nName: ${existing.name}\nStatus: ${existing.status}\n\nPlease check to avoid duplicates.`;
                alert(msg);
            } else {
                alert(lang === 'vi' ? "Lá»—i khi lÆ°u thiáº¿t bá»‹" : "Error saving equipment");
            }
        }
    };

    const handleEdit = (item) => {
        setNewEq({
            ...item,
            is_bulk: item.is_bulk === 1 || item.is_bulk === true,
            is_calibrated: item.is_calibrated === 1 || item.is_calibrated === true,
            last_calibration: formatDateForInput(item.last_calibration),
            expiry_date: formatDateForInput(item.expiry_date)
        });
        setSelectedLine(item.line_id || '');
        setSelectedStation(item.station_id || '');
        setShowModal(true);
    };

    const resetNewEq = () => {
        setNewEq({
            code: '', name: '', part_no: '', serial_no: '', category: '', category_id: '', owner_company: 'LGE', status: 'OK', jig_id: '', is_calibrated: false, expiry_date: '', last_calibration: '', image_url: '', is_bulk: false, current_quantity: 1, unit: 'ea', min_stock: 0
        });
        setSelectedLine('');
        setSelectedStation('');
        sessionStorage.removeItem('equipment_form_draft');
    };

    // Form State Persistence (Fix for Mobile Reload)
    useEffect(() => {
        const savedData = sessionStorage.getItem('equipment_form_draft');
        if (savedData) {
            try {
                const { newEq: sEq, showModal: sShow, selectedLine: sLine, selectedStation: sStation } = JSON.parse(savedData);
                setNewEq(sEq);
                setShowModal(sShow);
                setSelectedLine(sLine);
                setSelectedStation(sStation);
            } catch (e) { console.error("Error restoring form draft:", e); }
        }
    }, []);

    useEffect(() => {
        if (showModal) {
            sessionStorage.setItem('equipment_form_draft', JSON.stringify({ newEq, showModal, selectedLine, selectedStation }));
        } else {
            sessionStorage.removeItem('equipment_form_draft');
        }
    }, [newEq, showModal, selectedLine, selectedStation]);

    const handleImageUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const formData = new FormData();
        formData.append('image', file);

        try {
            const res = await axios.post(`/api/upload`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            setNewEq({ ...newEq, image_url: res.data.url });
        } catch (err) {
            alert(t('error_upload_image'));
        }
    };


    // Scanner Logic
    const barcodeFormats = [
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.DATA_MATRIX,
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.CODE_39,
        Html5QrcodeSupportedFormats.CODE_93,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
        Html5QrcodeSupportedFormats.ITF,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.UPC_E,
    ];

    const detectBarcodeFromImage = async (file) => {
        if (!('BarcodeDetector' in window)) return null;

        try {
            const detector = new window.BarcodeDetector({
                formats: ['qr_code', 'data_matrix', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'itf', 'upc_a', 'upc_e']
            });
            const bitmap = await createImageBitmap(file);
            try {
                const barcodes = await detector.detect(bitmap);
                return barcodes?.[0]?.rawValue || null;
            } finally {
                bitmap.close?.();
            }
        } catch (err) {
            console.warn("Native barcode detect skipped:", err);
            return null;
        }
    };

    const scanCapturedImage = async (file, onDecoded) => {
        if (!file) return;
        const tempId = `equipment-capture-reader-${Date.now()}`;
        const tempEl = document.createElement('div');
        tempEl.id = tempId;
        tempEl.style.display = 'none';
        document.body.appendChild(tempEl);

        const scanner = new Html5Qrcode(tempId, {
            formatsToSupport: barcodeFormats,
            experimentalFeatures: { useBarCodeDetectorIfSupported: true }
        });
        try {
            const decodedText = await detectBarcodeFromImage(file) || await scanner.scanFile(file, false);
            onDecoded(decodedText.trim());
        } catch (err) {
            console.error("Image scan error:", err);
            alert("Camera Error: " + (err.message || err));
        } finally {
            try { await scanner.clear(); } catch { }
            tempEl.remove();
        }
    };

    const handleCapturedScan = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        await scanCapturedImage(file, setSearchTerm);
    };

    const handleCameraButtonClick = () => {
        if (scanning) {
            setScanning(false);
            return;
        }

        if (window.isSecureContext) {
            setScanning(true);
        } else {
            captureInputRef.current?.click();
        }
    };

    useEffect(() => {
        if (scanning) {
            const html5QrCode = new Html5Qrcode("search-reader");
            setQrScanner(html5QrCode);

            const config = {
                fps: 20,
                qrbox: { width: 280, height: 280 },
                formatsToSupport: barcodeFormats,
                experimentalFeatures: { useBarCodeDetectorIfSupported: true }
            };

            const startScanner = async () => {
                try {
                    await html5QrCode.start(
                        { facingMode: "environment" },
                        config,
                        (decodedText) => {
                            setScanning(false);
                            html5QrCode.stop();
                            setSearchTerm(decodedText);
                        },
                        (errorMessage) => { }
                    );
                    const capabilities = html5QrCode.getRunningTrackCapabilities();
                    setCameraCapabilities(capabilities);
                    if (capabilities.zoom) setZoomValue(capabilities.zoom.min);
                } catch (err) {
                    console.error("Scanner Error:", err);
                    alert("Camera Error: " + (err.message || err));
                    setScanning(false);
                }
            };
            startScanner();
            return () => {
                if (html5QrCode.isScanning) html5QrCode.stop().catch(e => console.error(e));
            };
        } else {
            setQrScanner(null);
            setCameraCapabilities(null);
            setIsTorchOn(false);
        }
    }, [scanning]);

    const handleZoomChange = async (e) => {
        const val = parseFloat(e.target.value);
        setZoomValue(val);
        if (qrScanner && qrScanner.isScanning) {
            try {
                await qrScanner.applyVideoConstraints({ advanced: [{ zoom: val }] });
            } catch (err) { console.error("Zoom apply error:", err); }
        }
    };

    const toggleTorch = async () => {
        const newState = !isTorchOn;
        setIsTorchOn(newState);
        if (qrScanner && qrScanner.isScanning) {
            try {
                await qrScanner.applyVideoConstraints({ advanced: [{ torch: newState }] });
            } catch (err) { console.error("Torch apply error:", err); }
        }
    };

    const handleExportCSV = () => {
        if (!items || items.length === 0) {
            alert(t('no_data_export'));
            return;
        }

        const csvData = items.map(item => ({
            'MÃ£ Thiáº¿t Bá»‹': item.code,
            'TÃªn Thiáº¿t Bá»‹': item.name,
            'Part No': item.part_no || '',
            'Serial No': item.serial_no || '',
            'Loáº¡i (Danh má»¥c)': item.category || '',
            'Model/Kiá»ƒu dÃ¡ng': item.asset_type || '',
            'ÄÆ¡n vá»‹ sá»Ÿ há»¯u': item.owner_company || '',
            'Tráº¡ng ThÃ¡i': item.status || 'OK',
            'Táº¡i Kho (HSE)': item.is_at_hse ? 'CÃ³' : 'KhÃ´ng',
            'Vá»‹ trÃ­ láº¯p Ä‘áº·t': item.line_name || 'Há»‡ thá»‘ng chung',
            'Tráº¡m/MÃ¡y': item.station_name || '',
            'Jig': item.jig_name || '',
            'YÃªu cáº§u Hiá»‡u chuáº©n': item.is_calibrated ? 'CÃ³' : 'KhÃ´ng',
            'NgÃ y hiá»‡u chuáº©n gáº§n nháº¥t': item.last_calibration ? new Date(item.last_calibration).toLocaleDateString('vi-VN') : '',
            'NgÃ y háº¿t háº¡n': item.expiry_date ? new Date(item.expiry_date).toLocaleDateString('vi-VN') : ''
        }));

        const csv = Papa.unparse(csvData);
        const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");

        const now = new Date();
        const dateStr = now.getFullYear() +
            String(now.getMonth() + 1).padStart(2, '0') +
            String(now.getDate()).padStart(2, '0');

        link.href = url;
        link.setAttribute("download", `DS_ThietBi_${dateStr}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
    };

    const normalizeCsvValue = (value) => String(value || '').trim().toLowerCase();

    const pickCsvValue = (row, keys) => {
        for (const key of keys) {
            if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
                return String(row[key]).trim();
            }
        }
        return '';
    };

    const makeLocationKey = (lineName, stationName, jigName) => [
        normalizeCsvValue(lineName),
        normalizeCsvValue(stationName),
        normalizeCsvValue(jigName)
    ].join('|');

    const resolveJigIdFromCsv = (row, jigMaps) => {
        const jigId = pickCsvValue(row, ['Jig ID', 'jig_id']);
        if (jigId && jigMaps.byId.has(jigId)) return jigId;

        const lineName = pickCsvValue(row, ['Vá»‹ trÃ­ láº¯p Ä‘áº·t', 'Line', 'Line Name']);
        const stationName = pickCsvValue(row, ['Tráº¡m/MÃ¡y', 'Station', 'Station Name']);
        const jigName = pickCsvValue(row, ['Jig', 'Jig Name']);

        if (!jigName) {
            if (stationName) {
                const stationUnsignedKey = makeLocationKey(lineName, stationName, 'UnsignedJig');
                if (jigMaps.byFullName.has(stationUnsignedKey)) return jigMaps.byFullName.get(stationUnsignedKey);

                const stationOnlyUnsignedKey = makeLocationKey('', stationName, 'UnsignedJig');
                if (jigMaps.byStationAndJig.has(stationOnlyUnsignedKey)) return jigMaps.byStationAndJig.get(stationOnlyUnsignedKey);
            }

            if (lineName) {
                const lineUnsignedKey = makeLocationKey(lineName, 'UnsignedStation', 'UnsignedJig');
                if (jigMaps.byFullName.has(lineUnsignedKey)) return jigMaps.byFullName.get(lineUnsignedKey);
            }

            return '';
        }

        const fullKey = makeLocationKey(lineName, stationName, jigName);
        if (jigMaps.byFullName.has(fullKey)) return jigMaps.byFullName.get(fullKey);

        const stationJigKey = makeLocationKey('', stationName, jigName);
        if (jigMaps.byStationAndJig.has(stationJigKey)) return jigMaps.byStationAndJig.get(stationJigKey);

        const matches = jigMaps.byJigName.get(normalizeCsvValue(jigName)) || [];
        return matches.length === 1 ? matches[0] : '';
    };

    const handleImportCSV = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            complete: async function (results) {
                const data = results.data;
                const fields = results.meta.fields || [];

                const required = ['MÃ£ Thiáº¿t Bá»‹', 'TÃªn Thiáº¿t Bá»‹'];
                const missing = required.filter(f => !fields.includes(f));
                if (missing.length > 0) {
                    alert(t('csv_header_error').replace('{headers}', missing.join(', ')));
                    return;
                }

                if (data.length === 0) {
                    alert(t('csv_empty_error'));
                    return;
                }

                if (!window.confirm(t('confirm_import').replace('{count}', data.length))) return;

                const [equipmentRes, jigsRes, categoriesRes] = await Promise.all([
                    axios.get(`/api/equipment`),
                    axios.get(`/api/locations/jigs`),
                    axios.get(`/api/categories`).catch(() => ({ data: [] }))
                ]);

                const equipmentByCode = new Map(equipmentRes.data.map(item => [normalizeCsvValue(item.code), item]));
                const categoryByName = new Map(categoriesRes.data.map(c => [normalizeCsvValue(c.name), c]));
                const jigMaps = {
                    byId: new Set(jigsRes.data.map(j => String(j.id))),
                    byFullName: new Map(),
                    byStationAndJig: new Map(),
                    byJigName: new Map()
                };

                jigsRes.data.forEach(jig => {
                    const id = String(jig.id);
                    jigMaps.byFullName.set(makeLocationKey(jig.line_name, jig.station_name, jig.name), id);
                    jigMaps.byStationAndJig.set(makeLocationKey('', jig.station_name, jig.name), id);
                    const jigName = normalizeCsvValue(jig.name);
                    const existing = jigMaps.byJigName.get(jigName) || [];
                    existing.push(id);
                    jigMaps.byJigName.set(jigName, existing);
                });

                let successCount = 0;
                let failCount = 0;
                let duplicateCount = 0;
                let updatedCount = 0;
                let createdCount = 0;
                let unresolvedLocationCount = 0;

                for (let row of data) {
                    try {
                        const parseDate = (d) => {
                            if (!d) return null;
                            if (d.includes('/')) {
                                const parts = d.split('/');
                                return `${parts[2]}-${parts[1]}-${parts[0]}`;
                            }
                            return d;
                        };

                        const code = pickCsvValue(row, ['MÃ£ Thiáº¿t Bá»‹', 'Code']);
                        const existingItem = equipmentByCode.get(normalizeCsvValue(code));
                        const categoryName = pickCsvValue(row, ['Loáº¡i (Danh má»¥c)', 'Category']);
                        const categoryMatch = categoryByName.get(normalizeCsvValue(categoryName));
                        const calibrationRequired = pickCsvValue(row, ['YÃªu cáº§u Hiá»‡u chuáº©n', 'Calibration Required']);
                        const csvLineName = pickCsvValue(row, ['Vá»‹ trÃ­ láº¯p Ä‘áº·t', 'Line', 'Line Name']);
                        const csvStationName = pickCsvValue(row, ['Tráº¡m/MÃ¡y', 'Station', 'Station Name']);
                        const csvJigName = pickCsvValue(row, ['Jig', 'Jig Name']);
                        const resolvedJigId = resolveJigIdFromCsv(row, jigMaps);
                        if ((csvLineName || csvStationName || csvJigName) && !resolvedJigId) unresolvedLocationCount++;

                        const newRow = {
                            ...(existingItem || {}),
                            code,
                            name: pickCsvValue(row, ['TÃªn Thiáº¿t Bá»‹', 'Name']) || existingItem?.name || 'No Name',
                            part_no: pickCsvValue(row, ['Part No']) || existingItem?.part_no || '',
                            serial_no: pickCsvValue(row, ['Serial No', 'Serial Number']) || existingItem?.serial_no || '',
                            category: categoryName || existingItem?.category || '',
                            category_id: categoryMatch?.id || existingItem?.category_id || '',
                            asset_type: pickCsvValue(row, ['Model/Kiá»ƒu dÃ¡ng', 'Model']) || existingItem?.asset_type || '',
                            owner_company: pickCsvValue(row, ['ÄÆ¡n vá»‹ sá»Ÿ há»¯u', 'Owner']) || existingItem?.owner_company || '',
                            status: pickCsvValue(row, ['Tráº¡ng ThÃ¡i', 'Status']) || existingItem?.status || 'OK',
                            is_calibrated: calibrationRequired
                                ? ['cã³', 'true', 'yes', '1'].includes(normalizeCsvValue(calibrationRequired))
                                : !!existingItem?.is_calibrated,
                            last_calibration: parseDate(pickCsvValue(row, ['NgÃ y hiá»‡u chuáº©n gáº§n nháº¥t', 'Last Calibration'])) || existingItem?.last_calibration || null,
                            expiry_date: parseDate(pickCsvValue(row, ['NgÃ y háº¿t háº¡n', 'Expiry Date'])) || existingItem?.expiry_date || null,
                            jig_id: resolvedJigId || existingItem?.jig_id || ''
                        };

                        if (!newRow.code) {
                            failCount++;
                            continue;
                        }

                        if (existingItem) {
                            await axios.put(`/api/equipment/${existingItem.id}`, newRow);
                            updatedCount++;
                        } else {
                            await axios.post(`/api/equipment`, newRow);
                            createdCount++;
                        }
                        successCount++;
                    } catch (err) {
                        if (err.response && err.response.status === 409) {
                            duplicateCount++;
                        } else {
                            failCount++;
                        }
                    }
                }

                let finalMsg = t('import_complete').replace('{success}', successCount).replace('{fail}', failCount);
                finalMsg += `\n- Updated: ${updatedCount}`;
                finalMsg += `\n- Created: ${createdCount}`;
                if (unresolvedLocationCount > 0) {
                    finalMsg += `\n- Location không map được: ${unresolvedLocationCount}`;
                }
                if (duplicateCount > 0) {
                    finalMsg += `\n- Bá»‹ trÃ¹ng láº·p: ${duplicateCount} (Ä‘Ã£ bá» qua)`;
                }
                alert(finalMsg);
                fetchItems();
                e.target.value = null;
            },
            error: function (err) {
                alert(t('csv_read_error') + err.message);
            }
        });
    };

    const handlePrintLabel = (item) => {
        const printWindow = window.open('', '_blank', 'width=500,height=400');
        printWindow.document.write(`
            <html>
                <head>
                    <title>In Tem QR - ${item.code}</title>
                    <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
                    <style>
                        body { margin: 0; padding: 20px; display: flex; flex-direction: column; align-items: center; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }
                        .label-container { 
                            border: 1px solid #333; 
                            padding: 10px; 
                            width: 380px; 
                            height: 140px;
                            display: flex; 
                            align-items: center; 
                            justify-content: space-between;
                            border-radius: 4px;
                            background: white;
                        }
                        .text-info { 
                            flex: 1; 
                            display: flex; 
                            flex-direction: column; 
                            gap: 4px; 
                            padding-right: 10px;
                        }
                        .qr-box { 
                            width: 120px; 
                            height: 120px; 
                            display: flex; 
                            align-items: center; 
                            justify-content: center;
                        }
                        .title { font-weight: 800; font-size: 16px; color: #000; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
                        .sub-info { font-size: 11px; color: #444; }
                        .code-main { font-weight: bold; font-size: 14px; margin: 4px 0; border-bottom: 1px solid #ddd; padding-bottom: 2px; }
                        @media print {
                            .no-print { display: none; }
                            .label-container { border: 1px solid #000; }
                            body { padding: 0; }
                        }
                    </style>
                </head>
                <body>
                    <div class="no-print" style="margin-bottom: 20px; display:flex; gap: 10px;">
                        <button onclick="window.print()" style="padding: 8px 16px; background: #2563eb; color: white; border: none; border-radius: 4px; cursor: pointer;">${t('print_label_thermal')}</button>
                        <button onclick="window.close()" style="padding: 8px 16px; cursor: pointer;">${t('close')}</button>
                    </div>
                    
                    <div class="label-container">
                        <div class="qr-box" id="qrcode"></div>
                        <div class="text-info" style="padding-right: 0; padding-left: 10px;">
                            <div class="title">${item.name}</div>
                            <div class="sub-info" style="font-weight: 800; color: #2563eb; text-transform: uppercase;">${item.category || 'THIáº¾T Bá»Š'} | ${item.owner_company || ''}</div>
                            <div class="code-main">${item.code}</div>
                            <div class="sub-info"><strong>P/N:</strong> ${item.part_no || '---'}</div>
                            <div class="sub-info"><strong>S/N:</strong> ${item.serial_no || '---'}</div>
                        </div>
                    </div>

                    <script>
                        new QRCode(document.getElementById("qrcode"), {
                            text: "${item.code}",
                            width: 110,
                            height: 110,
                            colorDark : "#000000",
                            colorLight : "#ffffff",
                            correctLevel : QRCode.CorrectLevel.H
                        });
                        // setTimeout(() => window.print(), 500);
                    </script>
                </body>
            </html>
        `);
        printWindow.document.close();
    };

    return (
        <div>
            <div className="top-bar">
                <h1 className="page-title">{t('equipment')}</h1>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button className="btn" onClick={handleExportCSV}>
                        <Download size={18} style={{ marginRight: '0.25rem' }} /> {t('export_csv')}
                    </button>
                    <label className="btn" style={{ cursor: 'pointer' }}>
                        <Upload size={18} style={{ marginRight: '0.25rem' }} /> {t('import_csv')}
                        <input type="file" accept=".csv" style={{ display: 'none' }} onChange={handleImportCSV} />
                    </label>
                    <button className="btn btn-primary" onClick={() => { resetNewEq(); setShowModal(true); }}>
                        <Plus size={18} /> {t('add')}
                    </button>
                </div>
            </div>

            <div className="glass-card search-container">
                <div className="search-header">
                    <div className="search-main">
                        <div className="search-input-wrapper">
                            <Search size={22} className="search-icon" />
                            <input
                                type="text"
                                placeholder={t('search_placeholder') || 'TÃ¬m kiáº¿m theo tÃªn, mÃ£, serial...'}
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                className="search-input"
                            />
                            <button
                                className={`scan-btn ${scanning ? 'active' : ''}`}
                                onClick={handleCameraButtonClick}
                                title="QuÃ©t mÃ£ QR/Barcode"
                            >
                                <Camera size={24} />
                            </button>
                            <input
                                ref={captureInputRef}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                style={{ display: 'none' }}
                                onChange={handleCapturedScan}
                            />
                        </div>

                        <div className="search-stats">
                            <div className="stats-item">
                                <span className="stats-label">{t('results')}:</span>
                                <span className="stats-value">{filteredItems.length}</span>
                                <span className="stats-total">/ {items.length}</span>
                            </div>
                        </div>
                    </div>

                    <div className="filter-dashboard">
                        <div className="filter-grid">
                            <div className="filter-group">
                                <label><Filter size={14} /> {t('category_label')}</label>
                                <select
                                    value={columnFilters.category}
                                    onChange={e => setColumnFilters({ ...columnFilters, category: e.target.value })}
                                    className="filter-select"
                                >
                                    <option value="">-- {t('all') || 'Táº¥t cáº£'} --</option>
                                    {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                                </select>
                            </div>
                            <div className="filter-group">
                                <label><Warehouse size={14} /> {t('owner_label')}</label>
                                <select
                                    value={columnFilters.owner_company}
                                    onChange={e => setColumnFilters({ ...columnFilters, owner_company: e.target.value })}
                                    className="filter-select"
                                >
                                    <option value="">-- {t('all')} --</option>
                                    {[...new Set(items.map(i => i.owner_company))].filter(Boolean).map(c => <option key={c} value={c}>{c}</option>)}
                                </select>
                            </div>
                            <div className="filter-group">
                                <label><Monitor size={14} /> {t('status')}</label>
                                <select
                                    value={columnFilters.status}
                                    onChange={e => setColumnFilters({ ...columnFilters, status: e.target.value })}
                                    className="filter-select"
                                >
                                    <option value="">-- {t('all')} --</option>
                                    <option value="OK">OK</option>
                                    <option value="NG">NG</option>
                                </select>
                            </div>
                            <div className="filter-group">
                                <label><MapPin size={14} /> {t('location')}</label>
                                <select
                                    value={columnFilters.is_at_hse}
                                    onChange={e => setColumnFilters({ ...columnFilters, is_at_hse: e.target.value })}
                                    className="filter-select"
                                >
                                    <option value="">-- {t('all')} --</option>
                                    <option value="1">{t('at_hse')}</option>
                                    <option value="0">{t('outside')}</option>
                                </select>
                            </div>
                            <div className="filter-group">
                                <label><History size={14} /> Chuyá»n/Line</label>
                                <select
                                    value={columnFilters.line_name}
                                    onChange={e => setColumnFilters({ ...columnFilters, line_name: e.target.value })}
                                    className="filter-select"
                                >
                                    <option value="">-- {t('all')} --</option>
                                    {[...new Set(items.map(i => i.line_name))].filter(Boolean).map(l => <option key={l} value={l}>{l}</option>)}
                                </select>
                            </div>
                        </div>
                        {(searchTerm || Object.values(columnFilters).some(v => v !== '')) && (
                            <button className="clear-btn" onClick={resetFilters} style={{ alignSelf: 'flex-end', height: '42px' }}>
                                <X size={16} /> {t('clear_filters')}
                            </button>
                        )}
                    </div>

                    {scanning && (
                        <div className="scanner-viewfinder">
                            <div id="search-reader" style={{ width: '100%', minHeight: '320px', background: '#000' }}></div>
                            <div className="scanner-controls">
                                {cameraCapabilities?.zoom && (
                                    <div className="control-row zoom-control">
                                        <Maximize size={18} color="white" />
                                        <input
                                            type="range"
                                            min={cameraCapabilities.zoom.min}
                                            max={cameraCapabilities.zoom.max}
                                            step={0.1}
                                            value={zoomValue}
                                            onChange={handleZoomChange}
                                        />
                                        <span className="zoom-text">{zoomValue.toFixed(1)}x</span>
                                    </div>
                                )}
                                <button className={`torch-btn ${isTorchOn ? 'on' : ''}`} onClick={toggleTorch}>
                                    <Zap size={24} />
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <table>
                    <thead>
                        <tr>
                            <th>{t('image')}</th>
                            <th>{t('eq_code')} / Part No</th>
                            <th>{t('eq_name')}</th>
                            <th>{t('category')} / {t('owner')}</th>
                            <th>{t('quantity')}</th>
                            <th>{t('status')}</th>
                            <th>{t('real_location')}</th>
                            <th>{t('location')}</th>
                            <th>{t('calibrations')}</th>
                            <th>{t('actions')}</th>
                        </tr>
                        <tr style={{ background: '#f8fafc' }}>
                            <th colSpan="10"></th>
                        </tr>
                    </thead>
                    <tbody>
                        {Array.isArray(filteredItems) && filteredItems.length > 0 ? (
                            filteredItems.slice(0, visibleCount).map(item => (
                                <tr key={item.id}>
                                    <td>
                                        <div style={{ width: '48px', height: '48px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                                            {item.image_url ? <img src={item.image_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Monitor size={20} color="#94a3b8" />}
                                        </div>
                                    </td>
                                    <td>
                                        <div style={{ fontWeight: '700', fontSize: '1.1rem' }}>{item.code}</div>
                                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>P/N: {item.part_no || 'N/A'}</div>
                                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>S/N: {item.serial_no || 'N/A'}</div>
                                    </td>
                                    <td>
                                        <div style={{ fontWeight: '600', color: '#1e293b' }}>{item.name}</div>
                                    </td>
                                    <td>
                                        <div style={{ fontSize: '0.85rem', fontWeight: '600', color: '#2563eb' }}>{item.category_name || item.category || '---'}</div>
                                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Owner: <span style={{ color: '#059669', fontWeight: 'bold' }}>{item.owner_company || ''}</span></div>
                                    </td>
                                    <td>
                                        <div style={{ fontWeight: 'bold', fontSize: '1rem', color: '#334155', textAlign: 'center' }}>
                                            {item.is_bulk ? (Number(item.current_quantity) || 0) : 1}
                                            <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#64748b', marginLeft: '4px' }}>{item.unit || 'ea'}</span>
                                        </div>
                                    </td>
                                    <td>
                                        <span className={`badge`} style={{ background: item.status === 'OK' ? '#dcfce7' : '#fee2e2', color: item.status === 'OK' ? '#166534' : '#991b1b' }}>
                                            {item.status || 'OK'}
                                        </span>
                                    </td>
                                    <td>
                                        {item.is_at_hse ? (
                                            <span style={{ color: '#059669', fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <Warehouse size={14} /> {t('at_hse')}
                                            </span>
                                        ) : (
                                            <span style={{ color: '#d97706', fontSize: '0.85rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <Warehouse size={14} /> {t('outside')}
                                            </span>
                                        )}
                                    </td>
                                    <td>
                                        <div style={{ fontSize: '0.85rem' }}>
                                            <Warehouse size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} /> {item.line_name || t('general_system')}
                                        </div>
                                        {item.station_name && (
                                            <div style={{ fontSize: '0.85rem' }}>
                                                <MapPin size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} /> {item.station_name} {item.jig_name ? `> ${item.jig_name}` : ''}
                                            </div>
                                        )}
                                    </td>
                                    <td>
                                        {!item.is_bulk ? (
                                            item.is_calibrated ? (
                                                <div style={{ fontSize: '0.75rem' }}>
                                                    <div style={{ color: '#059669', fontWeight: 'bold' }}>âœ“ {t('calibrations')}</div>
                                                    <div style={{ color: '#dc2626' }}>Exp: {item.expiry_date ? new Date(item.expiry_date).toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-US') : 'N/A'}</div>
                                                </div>
                                            ) : <div style={{ color: '#94a3b8', fontSize: '0.75rem' }}>{t('not_required')}</div>
                                        ) : (
                                            <div style={{ color: '#94a3b8', fontSize: '0.75rem' }}>---</div>
                                        )}
                                    </td>
                                    <td>
                                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                            <button className="btn" onClick={() => handleEdit(item)} title={t('edit')} style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem' }}>{t('edit')}</button>
                                            <button className="btn" onClick={() => handleHistoryClick(item)} title="Xem lá»‹ch sá»­" style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem', color: '#6366f1' }}>
                                                <History size={16} />
                                            </button>
                                            <button className="btn" onClick={() => handleMaintenanceClick(item)} title="Báº£o trÃ¬/Sá»­a chá»¯a" style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem', color: '#d97706' }}>
                                                <Wrench size={16} />
                                            </button>
                                            <button className="btn" title="Print Label" onClick={() => handlePrintLabel(item)} style={{ fontSize: '0.8rem', padding: '0.25rem 0.5rem', color: '#2563eb' }}>
                                                <Printer size={16} />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr><td colSpan="10" style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>{loading ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                                    <div className="spinner"></div>
                                    <span>{t('loading_data') || 'Äang táº£i dá»¯ liá»‡u...'}</span>
                                </div>
                            ) : t('no_equipment_found')}</td></tr>
                        )}
                    </tbody>
                </table>
                {filteredItems.length > visibleCount && (
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: '2rem', paddingBottom: '1rem' }}>
                        <button
                            className="btn btn-primary"
                            onClick={() => setVisibleCount(prev => prev + 50)}
                            style={{ padding: '0.75rem 3rem', background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)', boxShadow: '0 4px 12px rgba(99, 102, 241, 0.3)' }}
                        >
                            {t('load_more') || 'Xem thÃªm'} ({filteredItems.length - visibleCount})
                        </button>
                    </div>
                )}
            </div>

            {showModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '800px', position: 'relative', paddingTop: '3rem' }}>
                        <button
                            className="btn"
                            onClick={() => setShowModal(false)}
                            style={{ position: 'absolute', top: '1rem', right: '1rem', padding: '0.25rem', color: '#64748b', border: 'none', background: 'transparent' }}
                        >
                            <X size={24} />
                        </button>
                        <h2>{newEq.id ? t('edit') : t('add')} / {t('equipment')}</h2>

                        <div style={{ background: '#f8fafc', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: 'bold' }}>
                                <input type="checkbox" checked={newEq.is_bulk} onChange={e => setNewEq({ ...newEq, is_bulk: e.target.checked })} style={{ width: '18px', height: '18px' }} />
                                {lang === 'vi' ? 'Váº­t tÆ° sá»‘ lÆ°á»£ng lá»›n (Bulk items)' : 'Bulk Items (Quantity based)'}
                            </label>
                        </div>

                        <form onSubmit={handleAdd} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>{t('eq_code')} / Barcode (Code)</label>
                                <input type="text" placeholder={t('eq_code_placeholder')} value={newEq.code} onChange={e => setNewEq({ ...newEq, code: e.target.value })} className="input-field" style={{ background: '#f1f5f9', fontWeight: 'bold' }} />
                            </div>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>{t('eq_name')}</label>
                                <input type="text" required placeholder={t('eq_name_placeholder')} value={newEq.name} onChange={e => setNewEq({ ...newEq, name: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>{t('part_no')}</label>
                                <input type="text" placeholder={t('part_no')} value={newEq.part_no} onChange={e => setNewEq({ ...newEq, part_no: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>{t('serial_no')}</label>
                                <input type="text" placeholder={t('serial_no')} value={newEq.serial_no} onChange={e => setNewEq({ ...newEq, serial_no: e.target.value })} className="input-field" />
                            </div>

                            <div className="form-group">
                                <label>{t('category_label')}</label>
                                <select
                                    className="input-field"
                                    value={newEq.category_id}
                                    onChange={e => {
                                        const selectedId = e.target.value;
                                        const selectedName = categories.find(c => c.id == selectedId)?.name || '';
                                        setNewEq({ ...newEq, category_id: selectedId, category: selectedName });
                                    }}
                                >
                                    <option value="">-- {t('select_category') || 'Chá»n loáº¡i'} --</option>
                                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                            </div>
                            <div className="form-group">
                                <label>TÃ¬nh tráº¡ng thiáº¿t bá»‹ (OK/NG)</label>
                                <select value={newEq.status} onChange={e => setNewEq({ ...newEq, status: e.target.value })} className="input-field">
                                    <option value="OK">OK (Hoáº¡t Ä‘á»™ng tá»‘t)</option>
                                    <option value="NG">NG (Lá»—i / Äang sá»­a)</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>{t('owner_label')}</label>
                                <input type="text" list="owners" value={newEq.owner_company} onChange={e => setNewEq({ ...newEq, owner_company: e.target.value })} className="input-field" />
                                <datalist id="owners">
                                    <option value="HSE" />
                                    <option value="HPC" />
                                    <option value="Äá»‘i TÃ¡c" />
                                </datalist>
                            </div>
                            {newEq.is_bulk && (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', gridColumn: 'span 2' }}>
                                    <div className="form-group">
                                        <label>{t('initial_quantity')} *</label>
                                        <input type="number" step="0.0001" value={newEq.current_quantity} onChange={e => setNewEq({ ...newEq, current_quantity: parseFloat(e.target.value) || 0 })} className="input-field" />
                                    </div>
                                    <div className="form-group">
                                        <label>{t('unit')}</label>
                                        <input type="text" list="units" value={newEq.unit} onChange={e => setNewEq({ ...newEq, unit: e.target.value })} className="input-field" placeholder="ea, kg, m..." />
                                        <datalist id="units">
                                            <option value="ea" />
                                            <option value="kg" />
                                            <option value="g" />
                                            <option value="m" />
                                            <option value="set" />
                                            <option value="box" />
                                        </datalist>
                                    </div>
                                    <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                        <label>{lang === 'vi' ? 'Má»©c tá»“n kho tá»‘i thiá»ƒu (Cáº£nh bÃ¡o)' : 'Min Stock (Warning)'}</label>
                                        <input type="number" step="0.0001" value={newEq.min_stock} onChange={e => setNewEq({ ...newEq, min_stock: parseFloat(e.target.value) || 0 })} className="input-field" style={{ borderColor: '#fca5a5' }} />
                                    </div>
                                </div>
                            )}

                            {!newEq.is_bulk && (
                                <div className="form-group">
                                    <label>{t('unit')}</label>
                                    <input type="text" list="units" value={newEq.unit} onChange={e => setNewEq({ ...newEq, unit: e.target.value })} className="input-field" />
                                </div>
                            )}

                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>{t('installation_location')}</label>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem' }}>
                                    <select value={selectedLine} onChange={e => setSelectedLine(e.target.value)} className="input-field">
                                        <option value="">{t('select_line')}</option>
                                        {lines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                                    </select>
                                    <select value={selectedStation} onChange={e => setSelectedStation(e.target.value)} className="input-field" disabled={!selectedLine}>
                                        <option value="">{t('select_station')}</option>
                                        {stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                    <select value={newEq.jig_id} onChange={e => setNewEq({ ...newEq, jig_id: e.target.value })} className="input-field" disabled={!selectedStation}>
                                        <option value="">{t('select_jig')}</option>
                                        {jigs.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
                                    </select>
                                </div>
                                <small style={{ color: '#64748b', fontSize: '0.75rem', marginTop: '0.25rem' }}>
                                    {t('location_note')}
                                </small>
                            </div>

                            <div className="form-group">
                                <label>{t('current_status')}</label>
                                <select value={newEq.status} onChange={e => setNewEq({ ...newEq, status: e.target.value })} className="input-field" style={{ fontWeight: 'bold', color: newEq.status === 'OK' ? '#059669' : '#dc2626' }}>
                                    <option value="OK">OK (Sáºµn sÃ ng / Tá»‘t)</option>
                                    <option value="NG">NG (Lá»—i / Cáº§n sá»­a)</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>{t('illustration_image')}</label>
                                <input type="file" onChange={handleImageUpload} className="input-field" style={{ fontSize: '0.8rem' }} />
                            </div>

                            {!newEq.is_bulk && (
                                <>
                                    <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '1rem', gridColumn: 'span 2' }}>
                                        <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <input type="checkbox" checked={newEq.is_calibrated} onChange={e => setNewEq({ ...newEq, is_calibrated: e.target.checked })} />
                                            {t('calibration_required')}
                                        </label>
                                    </div>

                                    {newEq.is_calibrated && (
                                        <div style={{
                                            gridColumn: 'span 2',
                                            display: 'grid',
                                            gridTemplateColumns: '1fr 1fr',
                                            gap: '1rem',
                                            background: '#f0fdf4',
                                            padding: '1.25rem',
                                            borderRadius: '12px',
                                            border: '1px solid #bbf7d0',
                                            marginTop: '0.5rem'
                                        }}>
                                            <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                                <ShieldCheck size={20} color="#16a34a" />
                                                <span style={{ fontWeight: '800', color: '#166534', fontSize: '0.9rem', textTransform: 'uppercase' }}>{t('calibration_info') || 'ThÃ´ng tin Hiá»‡u chuáº©n'}</span>
                                            </div>
                                            <div className="form-group">
                                                <label style={{ color: '#166534', fontWeight: '700' }}>{t('last_calibration_date')}</label>
                                                <input type="date" value={newEq.last_calibration} onChange={e => setNewEq({ ...newEq, last_calibration: e.target.value })} className="input-field" style={{ border: '1px solid #86efac' }} />
                                            </div>
                                            <div className="form-group">
                                                <label style={{ color: '#166534', fontWeight: '700' }}>{t('expiry_date_label')}</label>
                                                <input type="date" value={newEq.expiry_date} onChange={e => setNewEq({ ...newEq, expiry_date: e.target.value })} className="input-field" style={{ border: '1px solid #86efac', fontWeight: 'bold', color: '#166534' }} />
                                            </div>
                                            <div style={{ gridColumn: 'span 2', fontSize: '0.75rem', color: '#15803d', fontStyle: 'italic', marginTop: '0.25rem' }}>
                                                * {t('auto_calculation_note') || 'NgÃ y háº¿t háº¡n tá»± Ä‘á»™ng Ä‘Æ°á»£c tÃ­nh lÃ  +1 nÄƒm tá»« ngÃ y hiá»‡u chuáº©n.'}
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}

                            <div style={{ gridColumn: 'span 2', display: 'flex', gap: '1rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                                <button type="button" className="btn" onClick={() => setShowModal(false)}>{t('cancel')}</button>
                                <button type="submit" className="btn btn-primary" style={{ background: '#2563eb', padding: '0.75rem 2rem' }}>{t('save')}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {showMaintenanceModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '600px', position: 'relative', paddingTop: '3rem' }}>
                        <button className="btn" onClick={() => setShowMaintenanceModal(false)} style={{ position: 'absolute', top: '1rem', right: '1rem', border: 'none', background: 'transparent' }}><X size={24} /></button>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Wrench size={24} color="#d97706" /> BÃ¡o há»ng / Ghi nháº­n sá»­a chá»¯a
                        </h2>
                        <div style={{ marginBottom: '1rem', fontSize: '0.9rem', color: '#64748b' }}>
                            Thiáº¿t bá»‹: <strong>{items.find(i => i.id === newMaintenance.equipment_id)?.name}</strong> ({items.find(i => i.id === newMaintenance.equipment_id)?.code})
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                            <div className="form-group">
                                <label>Loáº¡i báº£o trÃ¬</label>
                                <select value={newMaintenance.type} onChange={e => setNewMaintenance({ ...newMaintenance, type: e.target.value })} className="input-field">
                                    <option value="Damage">Damage (BÃ¡o há»ng)</option>
                                    <option value="Repair">Repair (Sá»­a chá»¯a)</option>
                                    <option value="Maintenance">Maintenance (Báº£o dÆ°á»¡ng Ä‘á»‹nh ká»³)</option>
                                    <option value="Inspection">Inspection (Kiá»ƒm tra)</option>
                                </select>
                            </div>
                            <div className="form-group">
                                <label>NgÃ y thá»±c hiá»‡n</label>
                                <input type="date" value={newMaintenance.date} onChange={e => setNewMaintenance({ ...newMaintenance, date: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>NgÆ°á»i bÃ¡o cÃ¡o</label>
                                <input type="text" placeholder="TÃªn ngÆ°á»i bÃ¡o cÃ¡o" value={newMaintenance.reported_by} onChange={e => setNewMaintenance({ ...newMaintenance, reported_by: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>Ká»¹ thuáº­t viÃªn thá»±c hiá»‡n</label>
                                <input type="text" placeholder="TÃªn ngÆ°á»i sá»­a/kiá»ƒm tra" value={newMaintenance.technician} onChange={e => setNewMaintenance({ ...newMaintenance, technician: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>MÃ´ táº£ tÃ¬nh tráº¡ng / Ná»™i dung sá»­a chá»¯a</label>
                                <textarea rows="3" placeholder="Chi tiáº¿t lá»—i hoáº·c ná»™i dung Ä‘Ã£ xá»­ lÃ½..." value={newMaintenance.description} onChange={e => setNewMaintenance({ ...newMaintenance, description: e.target.value })} className="input-field" style={{ resize: 'vertical' }}></textarea>
                            </div>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>Tráº¡ng thÃ¡i thiáº¿t bá»‹ sau xá»­ lÃ½</label>
                                <div style={{ display: 'flex', gap: '2rem', marginTop: '0.5rem' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                        <input type="radio" name="res_status" checked={newMaintenance.result_status === 'OK'} onChange={() => setNewMaintenance({ ...newMaintenance, result_status: 'OK' })} /> OK (Hoáº¡t Ä‘á»™ng tá»‘t)
                                    </label>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                        <input type="radio" name="res_status" checked={newMaintenance.result_status === 'NG'} onChange={() => setNewMaintenance({ ...newMaintenance, result_status: 'NG' })} /> NG (Váº«n há»ng / Cáº§n xá»­ lÃ½ tiáº¿p)
                                    </label>
                                </div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '2rem' }}>
                            <button className="btn" onClick={() => setShowMaintenanceModal(false)}>Há»§y</button>
                            <button className="btn btn-primary" onClick={handleSaveMaintenance} style={{ background: '#d97706' }}>LÆ°u lá»‹ch sá»­</button>
                        </div>
                    </div>
                </div>
            )}

            {showHistoryModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '900px', maxHeight: '90vh', overflowY: 'auto', position: 'relative', paddingTop: '3rem' }}>
                        <button className="btn" onClick={() => setShowHistoryModal(false)} style={{ position: 'absolute', top: '1rem', right: '1rem', border: 'none', background: 'transparent' }}><X size={24} /></button>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <History size={24} color="#6366f1" /> Lá»‹ch sá»­ thiáº¿t bá»‹: {selectedItemHistory?.code}
                        </h2>
                        <div style={{ marginBottom: '1.5rem', color: '#64748b' }}>{selectedItemHistory?.name}</div>

                        {combinedHistory.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: '#94a3b8' }}>ChÆ°a cÃ³ dá»¯ liá»‡u lá»‹ch sá»­ (Hiá»‡u chuáº©n/Báº£o trÃ¬)</div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                {combinedHistory.map((log, index) => (
                                    <div key={index} style={{ padding: '1rem', borderRadius: '12px', background: '#f8fafc', borderLeft: `6px solid ${log.displayType === 'Calibration' ? '#10b981' : (log.type === 'Damage' ? '#ef4444' : '#f59e0b')}` }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                            <span style={{ fontWeight: '800', fontSize: '0.8rem', textTransform: 'uppercase', color: log.displayType === 'Calibration' ? '#059669' : '#d97706' }}>
                                                {log.displayType === 'Calibration' ? 'HIá»†U CHUáº¨N' : `Báº¢O TRÃŒ: ${log.type}`}
                                            </span>
                                            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>{new Date(log.date).toLocaleDateString('vi-VN')}</span>
                                        </div>
                                        <div style={{ fontSize: '1rem', fontWeight: 'bold', marginBottom: '0.25rem' }}>
                                            {log.displayType === 'Calibration' ? `Káº¿t quáº£: ${log.result || 'N/A'}` : log.description}
                                        </div>
                                        <div style={{ display: 'flex', gap: '1.5rem', fontSize: '0.85rem', color: '#64748b' }}>
                                            {log.displayType === 'Calibration' ? (
                                                <>
                                                    <span>ÄÆ¡n vá»‹: {log.agency || '---'}</span>
                                                    <span>Sá»‘ chá»©ng chá»‰: {log.certificate_no || '---'}</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span>NgÆ°á»i bÃ¡o cÃ¡o: {log.reported_by || '---'}</span>
                                                    <span>Ká»¹ thuáº­t: {log.technician || '---'}</span>
                                                    <span>Káº¿t quáº£: <strong style={{ color: log.result_status === 'OK' ? '#059669' : '#dc2626' }}>{log.result_status}</strong></span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '2rem' }}>
                            <button className="btn btn-primary" onClick={() => setShowHistoryModal(false)}>ÄÃ³ng</button>
                        </div>
                    </div>
                </div>
            )}

            <style>{`
                .form-group { display: flex; flex-direction: column; gap: 0.25rem; }
                .form-group label { font-size: 0.85rem; font-weight: 600; color: #475569; }
                .input-field { padding: 0.625rem; border-radius: 8px; border: 1px solid #cbd5e1; font-family: inherit; font-size: 0.95rem; }
                .input-field:focus { outline: none; border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2); }
                
                /* New Search & Scanner UI */
                .search-container { padding: 1.5rem; margin-bottom: 2rem; border: none; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); }
                .search-header { display: flex; flex-direction: column; gap: 1.5rem; }
                .search-main { display: flex; align-items: center; gap: 1.5rem; width: 100%; }
                .search-input-wrapper { flex: 1; position: relative; display: flex; align-items: center; background: #fff; border-radius: 12px; border: 2px solid #e2e8f0; transition: all 0.2s ease; box-shadow: inset 0 2px 4px 0 rgba(0,0,0,0.03); }
                .search-input-wrapper:focus-within { border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.1); }
                .search-icon { position: absolute; left: 16px; color: #94a3b8; pointer-events: none; }
                .search-input { width: 100%; padding: 1rem 1rem 1rem 3.5rem; border: none; background: transparent; font-size: 1.1rem; font-weight: 500; font-family: inherit; color: #1e293b; }
                .search-input::placeholder { color: #94a3b8; }
                .search-input:focus { outline: none; }
                
                .scan-btn { padding: 0.75rem 1.25rem; background: #f1f5f9; border: none; border-left: 2px solid #e2e8f0; color: #475569; cursor: pointer; transition: all 0.2s; display: flex; alignItems: center; justifyContent: center; }
                .scan-btn:hover { background: #e2e8f0; color: #1e293b; }
                .scan-btn.active { background: #6366f1; color: #fff; border-color: #6366f1; }
                
                .search-stats { display: flex; align-items: center; gap: 1rem; border-left: 2px solid #e2e8f0; padding-left: 1.5rem; height: 50px; }
                .stats-item { display: flex; align-items: baseline; gap: 0.5rem; white-space: nowrap; }
                .stats-label { font-size: 0.85rem; color: #64748b; font-weight: 700; text-transform: uppercase; letter-spacing: 0.025em; }
                .stats-value { font-size: 1.75rem; font-weight: 900; color: #6366f1; }
                .stats-total { font-size: 1rem; color: #94a3b8; font-weight: 600; }
                
                .filter-dashboard { margin-top: 1.5rem; padding-top: 1.5rem; border-top: 1px solid #f1f5f9; display: flex; gap: 1rem; align-items: flex-end; }
                .filter-grid { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 1rem; }
                .filter-group { display: flex; flex-direction: column; gap: 0.5rem; }
                .filter-group label { display: flex; align-items: center; gap: 0.4rem; font-size: 0.75rem; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
                .filter-select { padding: 0.625rem; border-radius: 10px; border: 1px solid #e2e8f0; background: #f8fafc; font-size: 0.9rem; font-weight: 600; color: #1e293b; cursor: pointer; transition: all 0.2s; }
                .filter-select:hover { border-color: #cbd5e1; background: #fff; }
                .filter-select:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.1); background: #fff; }

                .clear-btn { background: #fff; color: #ef4444; border: 1.5px solid #fee2e2; padding: 0.5rem 1.25rem; border-radius: 10px; font-size: 0.85rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; gap: 0.5rem; transition: all 0.2s; white-space: nowrap; }
                .clear-btn:hover { background: #fef2f2; border-color: #ef4444; transform: translateY(-1px); }

                /* Scanner Viewfinder */
                .scanner-viewfinder { margin-top: 1rem; border-radius: 16px; overflow: hidden; border: 3px solid #6366f1; position: relative; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1); }
                .scanner-controls { position: absolute; bottom: 1.5rem; left: 1rem; right: 1rem; display: flex; flex-direction: column; gap: 1rem; z-index: 10; }
                .control-row { background: rgba(0,0,0,0.7); backdrop-filter: blur(8px); padding: 0.75rem 1.25rem; border-radius: 14px; display: flex; align-items: center; gap: 1rem; }
                .zoom-control input { flex: 1; accent-color: #6366f1; height: 6px; border-radius: 3px; }
                .zoom-text { color: white; font-size: 0.9rem; font-weight: 700; min-width: 40px; text-align: right; }
                .torch-btn { width: 56px; height: 56px; border-radius: 28px; background: rgba(255,255,255,0.2); backdrop-filter: blur(8px); border: 2px solid rgba(255,255,255,0.3); color: white; display: flex; align-items: center; justify-content: center; margin: 0 auto; transition: all 0.2s; cursor: pointer; }
                .torch-btn.on { background: #fbbf24; border-color: #f59e0b; color: #000; box-shadow: 0 0 20px rgba(251, 191, 36, 0.4); }

                @media (max-width: 768px) {
                    .search-container { padding: 1rem; }
                    .search-main { flex-direction: column; gap: 1rem; }
                    .search-stats { border-left: none; padding-left: 0; width: 100%; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 1rem; }
                    .search-input { font-size: 1rem; padding-left: 3rem; }
                    .search-icon { left: 12px; }
                    .stats-value { font-size: 1.25rem; }
                    
                    /* Table optimization for mobile */
                    table { display: block; overflow-x: auto; -webkit-overflow-scrolling: touch; }
                    th, td { white-space: nowrap; font-size: 0.85rem; padding: 0.75rem 0.5rem !important; }
                    .visible-count-btn { width: 100%; padding: 1rem; }
                }

                .spinner {
                    width: 40px;
                    height: 40px;
                    border: 4px solid #f3f3f3;
                    border-top: 4px solid #6366f1;
                    border-radius: 50%;
                    animation: spin 1s linear infinite;
                }
                @keyframes spin {
                    0% { transform: rotate(0deg); }
                    100% { transform: rotate(360deg); }
                }
                .badge { padding: 0.25rem 0.625rem; border-radius: 99px; font-size: 0.75rem; font-weight: 600; display: inline-block; }
                .status-available { background: #dcfce7; color: #166534; }
                .status-in-use { background: #dbeafe; color: #1e40af; }
                .status-maintenance { background: #fef3c7; color: #92400e; }
            `}</style>
        </div>
    );
};

export default Equipment;

