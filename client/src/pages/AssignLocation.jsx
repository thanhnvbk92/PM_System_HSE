import React, { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Camera, MapPin, Trash2, CheckCircle, AlertTriangle, ScanLine } from 'lucide-react';
import { useBarcodeScanner } from '../components/useBarcodeScanner';
import { useLanguage } from '../context/LanguageContext';
import { formatLocation, isHiddenLocationName } from '../utils/location';

// Cập nhật vị trí hàng loạt: chọn Line > Trạm > (Jig), quét mã tất cả thiết bị tại đó, bấm Cập nhật.
const AssignLocation = () => {
    const { t, lang } = useLanguage();
    const L = (vi, en, ko) => (lang === 'vi' ? vi : lang === 'ko' ? (ko || en) : en);

    const [equipment, setEquipment] = useState([]);
    const [lines, setLines] = useState([]);
    const [stations, setStations] = useState([]);
    const [jigs, setJigs] = useState([]);
    const [lineId, setLineId] = useState('');
    const [stationId, setStationId] = useState('');
    const [jigId, setJigId] = useState('');
    const [list, setList] = useState([]); // { key, code, item?, error? }
    const [manualCode, setManualCode] = useState('');
    const [message, setMessage] = useState(null); // { type: 'ok' | 'warn' | 'error', text }
    const [saving, setSaving] = useState(false);
    const inputRef = useRef(null);

    const loadEquipment = () => axios.get('/api/equipment').then(r => setEquipment(r.data)).catch(() => {});
    useEffect(() => {
        loadEquipment();
        axios.get('/api/locations/lines').then(r => setLines(r.data)).catch(() => {});
    }, []);

    useEffect(() => {
        setStationId(''); setStations([]);
        if (lineId) axios.get(`/api/locations/stations/${lineId}`).then(r => setStations(r.data.filter(s => !isHiddenLocationName(s.name)))).catch(() => {});
    }, [lineId]);

    useEffect(() => {
        setJigId(''); setJigs([]);
        if (stationId) axios.get(`/api/locations/jigs/${stationId}`).then(r => setJigs(r.data.filter(j => !isHiddenLocationName(j.name)))).catch(() => {});
    }, [stationId]);

    // Tra mã quét được: theo mã thiết bị, rồi theo số serial
    const index = useMemo(() => {
        const byCode = new Map();
        const bySerial = new Map();
        for (const e of equipment) {
            if (e.code) byCode.set(e.code.trim().toLowerCase(), e);
            if (e.serial_no) bySerial.set(e.serial_no.trim().toLowerCase(), e);
        }
        return { byCode, bySerial };
    }, [equipment]);

    const addCode = (raw) => {
        const code = raw.trim();
        if (!code) return;
        const key = code.toLowerCase();
        const item = index.byCode.get(key) || index.bySerial.get(key);
        setList(prev => {
            const dup = prev.find(x => (item && x.item?.id === item.id) || x.key === key);
            if (dup) {
                // Camera vẫn chĩa vào mã vừa quét: giữ thông báo cũ (vd. lỗi) để người dùng kịp đọc
                if (dup === prev[0]) return prev;
                setMessage({ type: 'warn', text: `${code}: ${L('đã có trong danh sách', 'already in the list', '이미 목록에 있음')}` });
                return prev;
            }
            let error = null;
            if (!item) error = L('Không tìm thấy thiết bị', 'Equipment not found', '설비를 찾을 수 없음');
            else if (!item.is_at_hse) error = L('Thiết bị không ở HSE (đã xuất)', 'Not at HSE (checked out)', 'HSE에 없음 (출고됨)');
            setMessage(error
                ? { type: 'error', text: `${code}: ${error}` }
                : { type: 'ok', text: `${item.code} · ${item.name}` });
            return [{ key, code, item, error }, ...prev];
        });
    };

    const scanner = useBarcodeScanner(addCode, {
        continuous: true,
        footer: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {message && <div className={`al-msg al-${message.type}`}>{message.text}</div>}
                <div style={{ color: '#cbd5e1', fontSize: '0.9rem', textAlign: 'center' }}>
                    {L('Đã quét', 'Scanned', '스캔')}: <b style={{ color: '#fff' }}>{list.length}</b> · {L('Bấm X để xem danh sách', 'Press X to see the list', 'X를 눌러 목록 보기')}
                </div>
            </div>
        )
    });

    const valid = list.filter(x => !x.error);
    const errors = list.length - valid.length;
    const locationLabel = [
        lines.find(l => String(l.id) === String(lineId))?.name,
        stations.find(s => String(s.id) === String(stationId))?.name,
        jigs.find(j => String(j.id) === String(jigId))?.name
    ].filter(Boolean).join(' > ');

    const submit = async () => {
        if (!lineId) { setMessage({ type: 'error', text: L('Chưa chọn Line', 'Select a line first', '라인을 선택하세요') }); return; }
        if (valid.length === 0) return;
        const confirmText = L(
            `Cập nhật vị trí "${locationLabel}" cho ${valid.length} thiết bị?${errors ? `\n(Bỏ qua ${errors} dòng lỗi)` : ''}`,
            `Set location "${locationLabel}" for ${valid.length} items?${errors ? `\n(${errors} error rows skipped)` : ''}`,
            `${valid.length}개 설비의 위치를 "${locationLabel}"(으)로 변경하시겠습니까?`
        );
        if (!window.confirm(confirmText)) return;
        setSaving(true);
        try {
            const r = await axios.post('/api/equipment/assign-location', {
                line_id: lineId, station_id: stationId || null, jig_id: jigId || null,
                equipment_ids: valid.map(x => x.item.id)
            });
            setMessage({ type: 'ok', text: L(`Đã cập nhật vị trí cho ${r.data.updated} thiết bị`, `Updated ${r.data.updated} items`, `${r.data.updated}개 설비 업데이트 완료`) });
            setList(prev => prev.filter(x => x.error));
            loadEquipment();
        } catch (err) {
            setMessage({ type: 'error', text: err.response?.data?.error || err.message });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div>
            <div className="top-bar">
                <h1 className="page-title">{L('Cập nhật vị trí', 'Assign location', '위치 지정')}</h1>
            </div>

            <div className="glass-card ls-card" style={{ marginBottom: '1rem' }}>
                <div className="al-step">1. {L('Chọn vị trí', 'Choose location', '위치 선택')}</div>
                <div className="al-loc">
                    <div className="filter-group">
                        <label>Line</label>
                        <select className="filter-select" value={lineId} onChange={e => setLineId(e.target.value)}>
                            <option value="">-- {L('Chọn Line', 'Select line', '라인 선택')} --</option>
                            {lines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </div>
                    <div className="filter-group">
                        <label>{L('Trạm', 'Station', '스테이션')}</label>
                        <select className="filter-select" value={stationId} onChange={e => setStationId(e.target.value)} disabled={!lineId}>
                            <option value="">-- {L('Không chọn', 'None', '선택 안 함')} --</option>
                            {stations.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </div>
                    <div className="filter-group">
                        <label>Jig</label>
                        <select className="filter-select" value={jigId} onChange={e => setJigId(e.target.value)} disabled={!stationId}>
                            <option value="">-- {L('Không chọn', 'None', '선택 안 함')} --</option>
                            {jigs.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
                        </select>
                    </div>
                </div>
            </div>

            <div className="glass-card ls-card" style={{ marginBottom: '1rem' }}>
                <div className="al-step">2. {L('Quét mã thiết bị', 'Scan equipment', '설비 스캔')}</div>
                <button type="button" className="btn btn-primary al-scan" onClick={scanner.toggle}>
                    <Camera size={22} /> {L('Mở camera quét liên tục', 'Open camera (continuous scan)', '카메라 연속 스캔')}
                </button>
                {scanner.captureInput}
                {scanner.view}
                <form className="al-add" style={{ marginTop: '0.75rem' }} onSubmit={e => { e.preventDefault(); addCode(manualCode); setManualCode(''); }}>
                    <div className="search-input-wrapper">
                        <ScanLine size={20} className="search-icon" />
                        <input
                            ref={inputRef}
                            className="search-input"
                            value={manualCode}
                            onChange={e => setManualCode(e.target.value)}
                            placeholder={L('Hoặc nhập mã / dùng súng quét rồi Enter', 'Or type the code / use a scanner gun, then Enter', '코드 입력 또는 스캐너 사용 후 Enter')}
                        />
                    </div>
                    <button type="submit" className="btn">{L('Thêm', 'Add', '추가')}</button>
                </form>
                {message && <div className={`al-msg al-${message.type}`} style={{ marginTop: '0.75rem' }}>{message.text}</div>}
            </div>

            <div className="glass-card ls-card">
                <div className="al-step" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span>3. {L('Danh sách', 'List', '목록')} ({valid.length}{errors ? ` · ${errors} ${L('lỗi', 'errors', '오류')}` : ''})</span>
                    {list.length > 0 && (
                        <button type="button" className="clear-btn" onClick={() => { if (window.confirm(L('Xóa toàn bộ danh sách?', 'Clear the whole list?', '목록을 모두 지우시겠습니까?'))) setList([]); }}>
                            <Trash2 size={14} /> {L('Xóa hết', 'Clear', '모두 지우기')}
                        </button>
                    )}
                </div>

                {list.length === 0 ? (
                    <div className="ls-empty">{L('Chưa quét thiết bị nào', 'Nothing scanned yet', '스캔한 설비 없음')}</div>
                ) : (
                    <div className="al-list">
                        {list.map(x => (
                            <div key={x.key} className={`al-row ${x.error ? 'bad' : ''}`}>
                                {x.error ? <AlertTriangle size={18} color="#dc2626" /> : <CheckCircle size={18} color="#16a34a" />}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                                        <span className="ls-code">{x.item?.code || x.code}</span>
                                        {x.item && <span className="al-name">{x.item.name}</span>}
                                    </div>
                                    {x.error
                                        ? <div className="al-err">{x.error}</div>
                                        : <div className="ls-muted"><MapPin size={11} style={{ verticalAlign: '-1px' }} /> {L('Hiện tại', 'Now', '현재')}: {formatLocation(x.item) || t('general_system')}</div>}
                                </div>
                                <button type="button" className="ls-act" onClick={() => setList(prev => prev.filter(y => y.key !== x.key))} title={t('delete')} style={{ color: '#dc2626' }}>
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                <button
                    type="button"
                    className="btn btn-primary al-submit"
                    onClick={submit}
                    disabled={saving || valid.length === 0 || !lineId}
                >
                    <MapPin size={18} />
                    {saving ? t('processing') : L(`Cập nhật ${valid.length} thiết bị`, `Update ${valid.length} items`, `${valid.length}개 업데이트`)}
                    {lineId && <span style={{ opacity: 0.85, fontWeight: 600 }}>→ {locationLabel}</span>}
                </button>
                {errors > 0 && valid.length > 0 && (
                    <div className="ls-muted" style={{ marginTop: '0.5rem', textAlign: 'center' }}>
                        {L(`${errors} dòng lỗi sẽ không được cập nhật`, `${errors} error rows will be skipped`, `오류 ${errors}건은 제외됩니다`)}
                    </div>
                )}
            </div>

            <style>{`
                .al-step { font-weight: 800; color: #1e293b; margin-bottom: 0.75rem; }
                .al-loc { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; }
                .al-scan { width: 100%; justify-content: center; padding: 0.9rem; font-size: 1rem; }
                .al-add { display: flex; gap: 0.5rem; align-items: stretch; }
                .al-add .btn { white-space: nowrap; }
                .al-msg { padding: 0.6rem 0.85rem; border-radius: 10px; font-weight: 700; font-size: 0.9rem; }
                .al-ok { background: #dcfce7; color: #166534; }
                .al-warn { background: #fef3c7; color: #92400e; }
                .al-error { background: #fee2e2; color: #991b1b; }
                .al-list { display: flex; flex-direction: column; gap: 0.4rem; max-height: 55vh; overflow-y: auto; }
                .al-row { display: flex; align-items: center; gap: 0.6rem; padding: 0.55rem 0.7rem; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
                .al-row.bad { background: #fef2f2; border-color: #fecaca; }
                .al-name { color: #334155; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                .al-err { color: #b91c1c; font-size: 0.8rem; font-weight: 700; }
                .al-submit { width: 100%; justify-content: center; margin-top: 1rem; padding: 0.9rem; font-size: 1rem; gap: 0.5rem; flex-wrap: wrap; }
                .al-submit:disabled { opacity: 0.5; cursor: not-allowed; }
                @media (max-width: 768px) { .al-loc { grid-template-columns: 1fr; } }
            `}</style>
        </div>
    );
};

export default AssignLocation;
