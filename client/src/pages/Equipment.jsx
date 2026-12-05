import React, { useEffect, useState, useMemo, useRef } from 'react';
import axios from 'axios';
import { Plus, Search, Warehouse, MapPin, Monitor, Printer, Camera, Download, Upload, X, Pencil, Wrench, History, Filter, ShieldCheck } from 'lucide-react';
import { useBarcodeScanner } from '../components/useBarcodeScanner';
import Papa from 'papaparse';
import { useLanguage } from '../context/LanguageContext';
import { formatLocation } from '../utils/location';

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

    // Scanner: quét mã bằng camera -> điền vào ô tìm kiếm
    const scanner = useBarcodeScanner(code => setSearchTerm(code));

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

    // ---- Hiển thị danh sách ----
    const L = (vi, en, ko) => (lang === 'vi' ? vi : lang === 'ko' ? (ko || en) : en);
    const anyLabel = L('-- Tất cả --', '-- All --', '-- 전체 --');
    const storageLabel = L('Kho', 'Storage', '창고');
    const inStockLabel = L('Tại kho', 'In stock', '창고 내');
    const outLabel = L('Đã xuất', 'Checked out', '출고됨');
    const installLabel = L('Nơi lắp đặt', 'Installed at', '설치 위치');
    const [showFilters, setShowFilters] = useState(false);
    const activeFilterCount = Object.values(columnFilters).filter(v => v !== '').length;
    const owners = useMemo(() => [...new Set(items.map(i => i.owner_company).filter(Boolean))].sort(), [items]);
    const statuses = useMemo(() => [...new Set(items.map(i => i.status).filter(Boolean))].sort(), [items]);
    const lineNames = useMemo(() => [...new Set(items.map(i => i.line_name).filter(Boolean))].sort(), [items]);
    const visibleItems = filteredItems.slice(0, visibleCount);

    const thumb = (item, size) => (
        <div style={{ width: size, height: size, flexShrink: 0, borderRadius: 8, background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {item.image_url
                ? <img src={item.image_url} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <Monitor size={size / 2.4} color="#94a3b8" />}
        </div>
    );

    const STATUS_COLORS = { OK: ['#dcfce7', '#166534'], NG: ['#fee2e2', '#991b1b'] };
    const statusBadge = (item) => {
        const [bg, fg] = STATUS_COLORS[item.status] || ['#e0e7ff', '#3730a3'];
        return <span className="ls-pill" style={{ background: bg, color: fg }}>{item.status || 'OK'}</span>;
    };

    const storageBadge = (item) => item.is_at_hse
        ? <span className="ls-pill" style={{ background: '#ecfdf5', color: '#047857' }}><Warehouse size={12} /> {inStockLabel}</span>
        : <span className="ls-pill" style={{ background: '#fff7ed', color: '#c2410c' }}><Warehouse size={12} /> {outLabel}</span>;

    const locationText = (item) => {
        const text = formatLocation(item);
        return text
            ? <span title={text}><MapPin size={12} style={{ verticalAlign: '-1px', marginRight: 3 }} />{text}</span>
            : <span className="ls-muted">{t('general_system')}</span>;
    };

    const calibrationText = (item) => {
        if (item.is_bulk || !item.is_calibrated) return <span className="ls-muted">—</span>;
        const exp = item.expiry_date ? new Date(item.expiry_date) : null;
        const expired = exp && exp < new Date();
        return (
            <span className="ls-pill" style={{ background: expired ? '#fee2e2' : '#f0f9ff', color: expired ? '#b91c1c' : '#0369a1' }}>
                <ShieldCheck size={12} /> {exp ? exp.toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-US') : 'N/A'}
            </span>
        );
    };

    const actionButtons = (item, withText) => (
        <div className="ls-actions">
            <button type="button" className="ls-act" onClick={() => handleEdit(item)} title={t('edit')}>
                {withText && <Pencil size={16} />}{t('edit')}
            </button>
            <button type="button" className="ls-act" onClick={() => handleHistoryClick(item)} title={L('Lịch sử', 'History', '이력')} style={{ color: '#6366f1' }}>
                <History size={16} />{withText && L('Lịch sử', 'History', '이력')}
            </button>
            <button type="button" className="ls-act" onClick={() => handleMaintenanceClick(item)} title={L('Bảo trì / sửa chữa', 'Maintenance', '유지보수')} style={{ color: '#d97706' }}>
                <Wrench size={16} />{withText && L('Bảo trì', 'Maint.', '유지보수')}
            </button>
            <button type="button" className="ls-act" onClick={() => handlePrintLabel(item)} title={L('In tem', 'Print label', '라벨 인쇄')} style={{ color: '#2563eb' }}>
                <Printer size={16} />{withText && L('In tem', 'Label', '라벨')}
            </button>
        </div>
    );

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
            alert("Lỗi khi tải lịch sử thiết bị");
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
            alert("Lưu lịch sử bảo trì thành công!");
            setShowMaintenanceModal(false);
            fetchItems(); // Refresh inventory to update status
        } catch (e) {
            console.error("Error saving maintenance:", e);
            alert("Lỗi khi lưu bảo trì");
        }
    };

    const handleAdd = async (e) => {
        e.preventDefault();
        try {
            let res;
            if (newEq.id) {
                res = await axios.put(`/api/equipment/${newEq.id}`, newEq);
                alert(lang === 'vi' ? "Cập nhật thiết bị thành công!" : "Equipment updated successfully!");
            } else {
                res = await axios.post(`/api/equipment`, newEq);
                if (window.confirm(lang === 'vi' ? `Thêm mới thành công! Bạn có muốn IN TEM NHÃN cho thiết bị này ngay không?` : "Added successfully! Do you want to PRINT LABEL for this equipment now?")) {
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
                    ? `CẢNH BÁO: Thiết bị với PN: ${existing.part_no} và SN: ${existing.serial_no} ĐÃ TỒN TẠI!\n\nMã thiết bị: ${existing.code}\nTên: ${existing.name}\nTrạng thái: ${existing.status}\n\nVui lòng kiểm tra lại để tránh nhập trùng.`
                    : `WARNING: Equipment with PN: ${existing.part_no} and SN: ${existing.serial_no} ALREADY EXISTS!\n\nCode: ${existing.code}\nName: ${existing.name}\nStatus: ${existing.status}\n\nPlease check to avoid duplicates.`;
                alert(msg);
            } else {
                alert(lang === 'vi' ? "Lỗi khi lưu thiết bị" : "Error saving equipment");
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
            alert(t('error_upload_image') + ': ' + (err.response?.data?.error || err.message));
        }
    };


    const handleExportCSV = () => {
        if (!items || items.length === 0) {
            alert(t('no_data_export'));
            return;
        }

        const csvData = items.map(item => ({
            'Mã Thiết Bị': item.code,
            'Tên Thiết Bị': item.name,
            'Part No': item.part_no || '',
            'Serial No': item.serial_no || '',
            'Loại (Danh mục)': item.category || '',
            'Model/Kiểu dáng': item.asset_type || '',
            'Đơn vị sở hữu': item.owner_company || '',
            'Trạng Thái': item.status || 'OK',
            'Tại Kho (HSE)': item.is_at_hse ? 'Có' : 'Không',
            'Vị trí lắp đặt': item.line_name || 'Hệ thống chung',
            'Trạm/Máy': item.station_name || '',
            'Jig': item.jig_name || '',
            'Yêu cầu Hiệu chuẩn': item.is_calibrated ? 'Có' : 'Không',
            'Ngày hiệu chuẩn gần nhất': item.last_calibration ? new Date(item.last_calibration).toLocaleDateString('vi-VN') : '',
            'Ngày hết hạn': item.expiry_date ? new Date(item.expiry_date).toLocaleDateString('vi-VN') : ''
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

        const lineName = pickCsvValue(row, ['Vị trí lắp đặt', 'Line', 'Line Name']);
        const stationName = pickCsvValue(row, ['Trạm/Máy', 'Station', 'Station Name']);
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

                const required = ['Mã Thiết Bị', 'Tên Thiết Bị'];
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

                        const code = pickCsvValue(row, ['Mã Thiết Bị', 'Code']);
                        const existingItem = equipmentByCode.get(normalizeCsvValue(code));
                        const categoryName = pickCsvValue(row, ['Loại (Danh mục)', 'Category']);
                        const categoryMatch = categoryByName.get(normalizeCsvValue(categoryName));
                        const calibrationRequired = pickCsvValue(row, ['Yêu cầu Hiệu chuẩn', 'Calibration Required']);
                        const csvLineName = pickCsvValue(row, ['Vị trí lắp đặt', 'Line', 'Line Name']);
                        const csvStationName = pickCsvValue(row, ['Trạm/Máy', 'Station', 'Station Name']);
                        const csvJigName = pickCsvValue(row, ['Jig', 'Jig Name']);
                        const resolvedJigId = resolveJigIdFromCsv(row, jigMaps);
                        if ((csvLineName || csvStationName || csvJigName) && !resolvedJigId) unresolvedLocationCount++;

                        const newRow = {
                            ...(existingItem || {}),
                            code,
                            name: pickCsvValue(row, ['Tên Thiết Bị', 'Name']) || existingItem?.name || 'No Name',
                            part_no: pickCsvValue(row, ['Part No']) || existingItem?.part_no || '',
                            serial_no: pickCsvValue(row, ['Serial No', 'Serial Number']) || existingItem?.serial_no || '',
                            category: categoryName || existingItem?.category || '',
                            category_id: categoryMatch?.id || existingItem?.category_id || '',
                            asset_type: pickCsvValue(row, ['Model/Kiểu dáng', 'Model']) || existingItem?.asset_type || '',
                            owner_company: pickCsvValue(row, ['Đơn vị sở hữu', 'Owner']) || existingItem?.owner_company || '',
                            status: pickCsvValue(row, ['Trạng Thái', 'Status']) || existingItem?.status || 'OK',
                            is_calibrated: calibrationRequired
                                ? ['cã³', 'true', 'yes', '1'].includes(normalizeCsvValue(calibrationRequired))
                                : !!existingItem?.is_calibrated,
                            last_calibration: parseDate(pickCsvValue(row, ['Ngày hiệu chuẩn gần nhất', 'Last Calibration'])) || existingItem?.last_calibration || null,
                            expiry_date: parseDate(pickCsvValue(row, ['Ngày hết hạn', 'Expiry Date'])) || existingItem?.expiry_date || null,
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
                    finalMsg += `\n- Bị trùng lặp: ${duplicateCount} (đã bỏ qua)`;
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
                            <div class="sub-info" style="font-weight: 800; color: #2563eb; text-transform: uppercase;">${item.category || 'THIẾT BỊ'} | ${item.owner_company || ''}</div>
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

            <div className="glass-card ls-card">
                <div className="ls-toolbar">
                    <div className="search-input-wrapper">
                        <Search size={20} className="search-icon" />
                        <input
                            type="text"
                            placeholder={t('search_placeholder') || 'Tìm kiếm theo tên, mã, serial...'}
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            className="search-input"
                        />
                        {searchTerm && (
                            <button type="button" className="search-clear" onClick={() => setSearchTerm('')} title={L('Xóa', 'Clear', '지우기')}>
                                <X size={18} />
                            </button>
                        )}
                        <button
                            type="button"
                            className={`scan-btn ${scanner.scanning ? 'active' : ''}`}
                            onClick={scanner.toggle}
                            title={L('Quét mã QR / Barcode', 'Scan QR / barcode', 'QR/바코드 스캔')}
                        >
                            <Camera size={22} />
                        </button>
                        {scanner.captureInput}
                    </div>
                    <button type="button" className={`ls-filter-btn ${showFilters ? 'on' : ''}`} onClick={() => setShowFilters(v => !v)}>
                        <Filter size={16} /> {L('Bộ lọc', 'Filters', '필터')}
                        {activeFilterCount > 0 && <span className="ls-filter-count">{activeFilterCount}</span>}
                    </button>
                    <div className="ls-result">
                        <b>{filteredItems.length}</b> / {items.length}
                    </div>
                </div>

                {scanner.view}

                {showFilters && (
                    <div className="ls-filters">
                        <div className="filter-group">
                            <label>{t('category')}</label>
                            <select value={columnFilters.category} onChange={e => setColumnFilters({ ...columnFilters, category: e.target.value })} className="filter-select">
                                <option value="">{anyLabel}</option>
                                {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                            </select>
                        </div>
                        <div className="filter-group">
                            <label>{t('owner')}</label>
                            <select value={columnFilters.owner_company} onChange={e => setColumnFilters({ ...columnFilters, owner_company: e.target.value })} className="filter-select">
                                <option value="">{anyLabel}</option>
                                {owners.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                        </div>
                        <div className="filter-group">
                            <label>{t('status')}</label>
                            <select value={columnFilters.status} onChange={e => setColumnFilters({ ...columnFilters, status: e.target.value })} className="filter-select">
                                <option value="">{anyLabel}</option>
                                {statuses.map(s => <option key={s} value={s}>{s}</option>)}
                            </select>
                        </div>
                        <div className="filter-group">
                            <label>{storageLabel}</label>
                            <select value={columnFilters.is_at_hse} onChange={e => setColumnFilters({ ...columnFilters, is_at_hse: e.target.value })} className="filter-select">
                                <option value="">{anyLabel}</option>
                                <option value="1">{inStockLabel}</option>
                                <option value="0">{outLabel}</option>
                            </select>
                        </div>
                        <div className="filter-group">
                            <label>Line</label>
                            <select value={columnFilters.line_name} onChange={e => setColumnFilters({ ...columnFilters, line_name: e.target.value })} className="filter-select">
                                <option value="">{anyLabel}</option>
                                {lineNames.map(l => <option key={l} value={l}>{l}</option>)}
                            </select>
                        </div>
                        {activeFilterCount > 0 && (
                            <button type="button" className="clear-btn" onClick={resetFilters}>
                                <X size={16} /> {t('clear_filters')}
                            </button>
                        )}
                    </div>
                )}

                {/* Máy tính: bảng */}
                <div className="ls-table-wrap ls-hide-mobile">
                    <table className="ls-table">
                        <thead>
                            <tr>
                                <th>{t('eq_name')}</th>
                                <th>{t('image')}</th>
                                <th>{t('eq_code')}</th>
                                <th>Part No</th>
                                <th>Serial</th>
                                <th>{t('status')}</th>
                                <th>{storageLabel}</th>
                                <th>{installLabel}</th>
                                <th>{t('category')} / {t('owner')}</th>
                                <th className="num">{L('SL', 'Qty', '수량')}</th>
                                <th>{t('calibrations')}</th>
                                <th className="ls-sticky">{L('Thao tác', 'Actions', '작업')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleItems.map(item => (
                                <tr key={item.id}>
                                    <td className="ls-name" title={item.name}>{item.name}</td>
                                    <td>{thumb(item, 40)}</td>
                                    <td className="ls-code">{item.code}</td>
                                    <td className="ls-mono" title={item.part_no || ''}>{item.part_no || <span className="ls-muted">—</span>}</td>
                                    <td className="ls-mono" title={item.serial_no || ''}>{item.serial_no || <span className="ls-muted">—</span>}</td>
                                    <td>{statusBadge(item)}</td>
                                    <td>{storageBadge(item)}</td>
                                    <td className="ls-loc">{locationText(item)}</td>
                                    <td>
                                        <div className="ls-cat">{item.category_name || item.category || '—'}</div>
                                        <div className="ls-muted">{item.owner_company || ''}</div>
                                    </td>
                                    <td className="num">
                                        <b>{item.is_bulk ? (Number(item.current_quantity) || 0) : 1}</b> <span className="ls-muted">{item.unit || 'ea'}</span>
                                    </td>
                                    <td>{calibrationText(item)}</td>
                                    <td className="ls-sticky">{actionButtons(item, false)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Điện thoại: thẻ */}
                <div className="ls-cards">
                    {visibleItems.map(item => (
                        <div key={item.id} className="ls-mcard">
                            <div className="ls-mcard-top">
                                {thumb(item, 56)}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div className="ls-mcard-head">
                                        <span className="ls-code">{item.code}</span>
                                        {statusBadge(item)}
                                    </div>
                                    <div className="ls-mcard-name">{item.name}</div>
                                    <div className="ls-muted ls-mono">
                                        P/N: {item.part_no || '—'} · S/N: {item.serial_no || '—'}
                                    </div>
                                </div>
                            </div>
                            <div className="ls-mcard-meta">
                                {storageBadge(item)}
                                <span>{locationText(item)}</span>
                                <span className="ls-muted">{item.category_name || item.category || '—'} · {item.owner_company || '—'}</span>
                                {!!item.is_bulk && <span><b>{Number(item.current_quantity) || 0}</b> {item.unit || 'ea'}</span>}
                                {!item.is_bulk && !!item.is_calibrated && calibrationText(item)}
                            </div>
                            {actionButtons(item, true)}
                        </div>
                    ))}
                </div>

                {visibleItems.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>
                        {loading ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                                <div className="spinner"></div>
                                <span>{t('loading_data') || 'Đang tải dữ liệu...'}</span>
                            </div>
                        ) : t('no_equipment_found')}
                    </div>
                )}

                {filteredItems.length > visibleCount && (
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem' }}>
                        <button className="btn btn-primary ls-more" onClick={() => setVisibleCount(prev => prev + 50)}>
                            {t('load_more') || 'Xem thêm'} ({filteredItems.length - visibleCount})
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
                                {lang === 'vi' ? 'Vật tư số lượng lớn (Bulk items)' : 'Bulk Items (Quantity based)'}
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
                                    <option value="">-- {t('select_category') || 'Chọn loại'} --</option>
                                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                            </div>
                            <div className="form-group">
                                <label>Tình trạng thiết bị (OK/NG)</label>
                                <select value={newEq.status} onChange={e => setNewEq({ ...newEq, status: e.target.value })} className="input-field">
                                    <option value="OK">OK (Hoạt động tốt)</option>
                                    <option value="NG">NG (Lỗi / Đang sửa)</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>{t('owner_label')}</label>
                                <input type="text" list="owners" value={newEq.owner_company} onChange={e => setNewEq({ ...newEq, owner_company: e.target.value })} className="input-field" />
                                <datalist id="owners">
                                    <option value="HSE" />
                                    <option value="HPC" />
                                    <option value="Đối Tác" />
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
                                        <label>{lang === 'vi' ? 'Mức tồn kho tối thiểu (Cảnh báo)' : 'Min Stock (Warning)'}</label>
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
                                    <option value="OK">OK (Sẵn sàng / Tốt)</option>
                                    <option value="NG">NG (Lỗi / Cần sửa)</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>{t('illustration_image')}</label>
                                <input type="file" accept="image/*" onChange={handleImageUpload} className="input-field" style={{ fontSize: '0.8rem' }} />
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
                                                <span style={{ fontWeight: '800', color: '#166534', fontSize: '0.9rem', textTransform: 'uppercase' }}>{t('calibration_info') || 'Thông tin Hiệu chuẩn'}</span>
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
                                                * {t('auto_calculation_note') || 'Ngày hết hạn tự động được tính là +1 năm từ ngày hiệu chuẩn.'}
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
                            <Wrench size={24} color="#d97706" /> Báo hỏng / Ghi nhận sửa chữa
                        </h2>
                        <div style={{ marginBottom: '1rem', fontSize: '0.9rem', color: '#64748b' }}>
                            Thiết bị: <strong>{items.find(i => i.id === newMaintenance.equipment_id)?.name}</strong> ({items.find(i => i.id === newMaintenance.equipment_id)?.code})
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                            <div className="form-group">
                                <label>Loại bảo trì</label>
                                <select value={newMaintenance.type} onChange={e => setNewMaintenance({ ...newMaintenance, type: e.target.value })} className="input-field">
                                    <option value="Damage">Damage (Báo hỏng)</option>
                                    <option value="Repair">Repair (Sửa chữa)</option>
                                    <option value="Maintenance">Maintenance (Bảo dưỡng định kỳ)</option>
                                    <option value="Inspection">Inspection (Kiểm tra)</option>
                                </select>
                            </div>
                            <div className="form-group">
                                <label>Ngày thực hiện</label>
                                <input type="date" value={newMaintenance.date} onChange={e => setNewMaintenance({ ...newMaintenance, date: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>Người báo cáo</label>
                                <input type="text" placeholder="Tên người báo cáo" value={newMaintenance.reported_by} onChange={e => setNewMaintenance({ ...newMaintenance, reported_by: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group">
                                <label>Kỹ thuật viên thực hiện</label>
                                <input type="text" placeholder="Tên người sửa/kiểm tra" value={newMaintenance.technician} onChange={e => setNewMaintenance({ ...newMaintenance, technician: e.target.value })} className="input-field" />
                            </div>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>Mô tả tình trạng / Nội dung sửa chữa</label>
                                <textarea rows="3" placeholder="Chi tiết lỗi hoặc nội dung đã xử lý..." value={newMaintenance.description} onChange={e => setNewMaintenance({ ...newMaintenance, description: e.target.value })} className="input-field" style={{ resize: 'vertical' }}></textarea>
                            </div>
                            <div className="form-group" style={{ gridColumn: 'span 2' }}>
                                <label>Trạng thái thiết bị sau xử lý</label>
                                <div style={{ display: 'flex', gap: '2rem', marginTop: '0.5rem' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                        <input type="radio" name="res_status" checked={newMaintenance.result_status === 'OK'} onChange={() => setNewMaintenance({ ...newMaintenance, result_status: 'OK' })} /> OK (Hoạt động tốt)
                                    </label>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                        <input type="radio" name="res_status" checked={newMaintenance.result_status === 'NG'} onChange={() => setNewMaintenance({ ...newMaintenance, result_status: 'NG' })} /> NG (Vẫn hỏng / Cần xử lý tiếp)
                                    </label>
                                </div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '2rem' }}>
                            <button className="btn" onClick={() => setShowMaintenanceModal(false)}>Hủy</button>
                            <button className="btn btn-primary" onClick={handleSaveMaintenance} style={{ background: '#d97706' }}>Lưu lịch sử</button>
                        </div>
                    </div>
                </div>
            )}

            {showHistoryModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '900px', maxHeight: '90vh', overflowY: 'auto', position: 'relative', paddingTop: '3rem' }}>
                        <button className="btn" onClick={() => setShowHistoryModal(false)} style={{ position: 'absolute', top: '1rem', right: '1rem', border: 'none', background: 'transparent' }}><X size={24} /></button>
                        <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <History size={24} color="#6366f1" /> Lịch sử thiết bị: {selectedItemHistory?.code}
                        </h2>
                        <div style={{ marginBottom: '1.5rem', color: '#64748b' }}>{selectedItemHistory?.name}</div>

                        {combinedHistory.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: '#94a3b8' }}>Chưa có dữ liệu lịch sử (Hiệu chuẩn/Bảo trì)</div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                {combinedHistory.map((log, index) => (
                                    <div key={index} style={{ padding: '1rem', borderRadius: '12px', background: '#f8fafc', borderLeft: `6px solid ${log.displayType === 'Calibration' ? '#10b981' : (log.type === 'Damage' ? '#ef4444' : '#f59e0b')}` }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                            <span style={{ fontWeight: '800', fontSize: '0.8rem', textTransform: 'uppercase', color: log.displayType === 'Calibration' ? '#059669' : '#d97706' }}>
                                                {log.displayType === 'Calibration' ? 'HIỆU CHUẨN' : `BẢO TRÌ: ${log.type}`}
                                            </span>
                                            <span style={{ fontSize: '0.85rem', color: '#64748b' }}>{new Date(log.date).toLocaleDateString('vi-VN')}</span>
                                        </div>
                                        <div style={{ fontSize: '1rem', fontWeight: 'bold', marginBottom: '0.25rem' }}>
                                            {log.displayType === 'Calibration' ? `Kết quả: ${log.result || 'N/A'}` : log.description}
                                        </div>
                                        <div style={{ display: 'flex', gap: '1.5rem', fontSize: '0.85rem', color: '#64748b' }}>
                                            {log.displayType === 'Calibration' ? (
                                                <>
                                                    <span>Đơn vị: {log.agency || '---'}</span>
                                                    <span>Số chứng chỉ: {log.certificate_no || '---'}</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span>Người báo cáo: {log.reported_by || '---'}</span>
                                                    <span>Kỹ thuật: {log.technician || '---'}</span>
                                                    <span>Kết quả: <strong style={{ color: log.result_status === 'OK' ? '#059669' : '#dc2626' }}>{log.result_status}</strong></span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '2rem' }}>
                            <button className="btn btn-primary" onClick={() => setShowHistoryModal(false)}>Đóng</button>
                        </div>
                    </div>
                </div>
            )}

            <style>{`
                .form-group { display: flex; flex-direction: column; gap: 0.25rem; }
                .form-group label { font-size: 0.85rem; font-weight: 600; color: #475569; }
                .input-field { padding: 0.625rem; border-radius: 8px; border: 1px solid #cbd5e1; font-family: inherit; font-size: 0.95rem; }
                .input-field:focus { outline: none; border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2); }
                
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

