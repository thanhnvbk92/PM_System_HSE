import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Camera, Plus, Search, Trash2, PackageCheck, X, Wrench, ScanLine } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useBarcodeScanner } from '../components/useBarcodeScanner';
import { buildScanIndex, findByScan } from '../utils/scanLookup';

// Gửi sửa chữa: part / đồ dùng không phải thiết bị (không mã, không serial) gửi ra ngoài rồi nhận lại.
// Một phiếu nhận được cả thiết bị (quét mã): server tự tạo phiếu Xuất khi gửi và phiếu Nhập khi nhận về.
// Mặc định chỉ hiện những món đã gửi đi mà chưa về đủ.
const today = () => new Date().toISOString().slice(0, 10);
const emptyItem = () => ({ name: '', quantity: 1, unit: 'ea', issue: '', photo_url: '' });
const num = (v) => Number(Number(v).toFixed(4)); // 10.0000 -> 10

const Repairs = () => {
    const { t, lang } = useLanguage();
    const { user } = useAuth();
    const L = (vi, en, ko) => (lang === 'vi' ? vi : lang === 'ko' ? (ko || en) : en);
    const locale = lang === 'vi' ? 'vi-VN' : lang === 'ko' ? 'ko-KR' : 'en-US';
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(locale) : '—');

    const [orders, setOrders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showAll, setShowAll] = useState(false);
    const [search, setSearch] = useState('');
    const [form, setForm] = useState(null); // phiếu đang tạo
    const [receiving, setReceiving] = useState(null); // { row, quantity, result }
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(null);
    const [equipment, setEquipment] = useState([]);
    const [eqCode, setEqCode] = useState('');

    const load = () => axios.get('/api/repairs')
        .then(r => setOrders(r.data))
        .catch(err => alert(err.response?.data?.error || err.message))
        .finally(() => setLoading(false));
    useEffect(() => { load(); }, []);

    // Mỗi dòng = một món trong một phiếu
    const rows = useMemo(() => orders.flatMap(o => o.items.map(it => ({
        ...it, order: o, remaining: num(it.quantity - it.received_quantity)
    }))), [orders]);
    const vendors = useMemo(() => [...new Set(orders.map(o => o.vendor).filter(Boolean))], [orders]);

    const visible = useMemo(() => {
        const s = search.trim().toLowerCase();
        return rows.filter(r => (showAll || r.remaining > 0) && (!s ||
            [r.name, r.issue, r.order.vendor, r.order.code, r.order.sender_name, r.result]
                .some(v => v && v.toLowerCase().includes(s))));
    }, [rows, showAll, search]);
    const outCount = rows.filter(r => r.remaining > 0).length;

    // --- Tạo phiếu ---
    const openForm = () => {
        setForm({ vendor: '', sender_name: user?.full_name || user?.username || '', sent_date: today(), notes: '', items: [emptyItem()] });
        axios.get('/api/equipment').then(r => setEquipment(r.data)).catch(() => {});
    };
    const scanIndex = useMemo(() => buildScanIndex(equipment), [equipment]);
    const addEquipment = (raw) => {
        const code = raw.trim();
        if (!code) return;
        const { item, matches } = findByScan(code, scanIndex);
        if (matches) return alert(L(`Có ${matches.length} thiết bị trùng mã/serial: ${matches.map(m => m.code).join(', ')}. Hãy nhập mã thiết bị (EQ-...)`,
            `${matches.length} items match: ${matches.map(m => m.code).join(', ')}. Enter the equipment code`, `${matches.length}개 일치`));
        if (!item) return alert(`${code}: ${L('Không tìm thấy thiết bị', 'Equipment not found', '설비를 찾을 수 없음')}`);
        if (!item.is_bulk && !item.is_at_hse) return alert(`${item.code}: ${L('Thiết bị không ở HSE (đã xuất)', 'Not at HSE (checked out)', 'HSE에 없음')}`);
        setForm(f => {
            if (f.items.some(it => it.equipment_id === item.id)) { alert(`${item.code}: ${L('đã có trong phiếu', 'already added', '이미 추가됨')}`); return f; }
            const line = { ...emptyItem(), equipment_id: item.id, code: item.code, name: item.name, part_no: item.part_no, serial_no: item.serial_no, is_bulk: !!item.is_bulk, unit: item.unit || 'ea' };
            // Dòng trống đầu tiên (chưa gõ gì) thì thay bằng thiết bị vừa quét
            const items = f.items.filter(it => it.equipment_id || it.name.trim() || it.issue.trim() || it.photo_url);
            return { ...f, items: [...items, line] };
        });
    };
    const scanner = useBarcodeScanner(addEquipment);
    const setItem = (i, patch) => setForm(f => ({ ...f, items: f.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) }));
    const uploadPhoto = async (i, file) => {
        if (!file) return;
        const fd = new FormData();
        fd.append('image', file);
        setItem(i, { uploading: true });
        try {
            const res = await axios.post('/api/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
            setItem(i, { photo_url: res.data.url, uploading: false });
        } catch (err) {
            setItem(i, { uploading: false });
            alert(t('error_upload_image') + ': ' + (err.response?.data?.error || err.message));
        }
    };
    const submitForm = async (e) => {
        e.preventDefault();
        const items = form.items.filter(it => it.equipment_id || it.name.trim())
            .map(({ equipment_id, name, quantity, unit, issue, photo_url }) => ({ equipment_id, name, quantity, unit, issue, photo_url }));
        if (items.length === 0) return alert(L('Nhập tên ít nhất 1 món hoặc quét 1 thiết bị', 'Enter an item name or scan equipment', '품목 이름을 입력하세요'));
        if (form.items.some(it => it.uploading)) return alert(L('Ảnh đang tải lên, chờ một chút', 'Photo still uploading', '사진 업로드 중'));
        setSaving(true);
        try {
            const res = await axios.post('/api/repairs', { ...form, items });
            setForm(null);
            await load();
            alert(L(`Đã tạo phiếu ${res.data.code}`, `Created ${res.data.code}`, `${res.data.code} 생성됨`)
                + (res.data.export_batch_code ? `\n${L('Thiết bị đã xuất kho theo phiếu', 'Equipment checked out with', '출고 전표')} ${res.data.export_batch_code}` : ''));
        } catch (err) {
            alert(err.response?.data?.error || err.message);
        } finally {
            setSaving(false);
        }
    };

    // --- Nhận về ---
    const RESULTS = [
        L('Đã sửa xong', 'Repaired', '수리 완료'),
        L('Không sửa được', 'Not repairable', '수리 불가'),
        L('Thay mới', 'Replaced', '교체')
    ];
    const submitReceive = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            await axios.post(`/api/repairs/items/${receiving.row.id}/receive`, { quantity: receiving.quantity, result: receiving.result });
            setReceiving(null);
            await load();
        } catch (err) {
            alert(err.response?.data?.error || err.message);
        } finally {
            setSaving(false);
        }
    };

    const deleteOrder = async (order) => {
        if (!window.confirm(L(`Xóa phiếu ${order.code} (${order.items.length} món)?`, `Delete ${order.code} (${order.items.length} items)?`, `${order.code} 삭제?`))) return;
        try {
            await axios.delete(`/api/repairs/${order.id}`);
            await load();
        } catch (err) {
            alert(err.response?.data?.error || err.message);
        }
    };
    const canDelete = (order) => order.items.every(it => Number(it.received_quantity) === 0);

    const thumb = (r) => (r.photo_url
        ? <img src={r.photo_url} alt="" className="rp-thumb" onClick={() => setPreview(r.photo_url)} />
        : <div className="rp-thumb rp-nophoto"><Wrench size={16} /></div>);
    const statusPill = (r) => (r.remaining > 0
        ? <span className="ls-pill" style={{ background: '#fef3c7', color: '#92400e' }}>{L('Chưa về', 'Out', '미회수')}{Number(r.received_quantity) > 0 ? ` ${r.remaining}` : ''}</span>
        : <span className="ls-pill" style={{ background: '#dcfce7', color: '#166534' }}>{L('Đã về', 'Back', '회수')}</span>);
    const qtyText = (r) => `${r.remaining > 0 ? r.remaining : num(r.quantity)}${Number(r.received_quantity) > 0 && r.remaining > 0 ? ` / ${num(r.quantity)}` : ''} ${r.unit || ''}`;
    const actions = (r) => (
        <div className="ls-actions">
            {r.remaining > 0 && (
                <button type="button" className="btn btn-primary" style={{ padding: '0.35rem 0.7rem', gap: '0.3rem' }}
                    onClick={() => setReceiving({ row: r, quantity: r.remaining, result: RESULTS[0] })}>
                    <PackageCheck size={15} /> {L('Nhận về', 'Receive', '회수')}
                </button>
            )}
            {canDelete(r.order) && (
                <button type="button" className="ls-act" title={L('Xóa phiếu', 'Delete order', '삭제')} style={{ color: '#dc2626' }} onClick={() => deleteOrder(r.order)}>
                    <Trash2 size={16} />
                </button>
            )}
        </div>
    );

    return (
        <div className="fade-in">
            <div className="glass-card ls-card">
                <div className="ls-toolbar">
                    <div className="search-input-wrapper">
                        <Search size={18} className="search-icon" />
                        <input className="search-input" value={search} onChange={e => setSearch(e.target.value)}
                            placeholder={L('Tìm tên món, nơi sửa, số phiếu...', 'Search item, vendor, order...', '검색')} />
                        {search && <button type="button" className="search-clear" onClick={() => setSearch('')}><X size={16} /></button>}
                    </div>
                    <select className="filter-select" style={{ width: 'auto' }} value={showAll ? 'all' : 'out'} onChange={e => setShowAll(e.target.value === 'all')}>
                        <option value="out">{L('Chưa về', 'Not back yet', '미회수')} ({outCount})</option>
                        <option value="all">{L('Tất cả', 'All', '전체')} ({rows.length})</option>
                    </select>
                    <button type="button" className="btn btn-primary" style={{ whiteSpace: 'nowrap', gap: '0.35rem' }} onClick={openForm}>
                        <Plus size={18} /> {L('Gửi sửa chữa', 'Send for repair', '수리 발송')}
                    </button>
                </div>

                {loading ? <div className="ls-empty">{t('loading_data')}</div> : visible.length === 0 ? (
                    <div className="ls-empty">{showAll || search
                        ? t('no_data')
                        : L('Không có món nào đang ở ngoài', 'Nothing is out for repair', '수리 중인 품목 없음')}</div>
                ) : (
                    <>
                        <div className="ls-table-wrap ls-hide-mobile">
                            <table className="ls-table">
                                <thead>
                                    <tr>
                                        <th>{L('Tên món', 'Item', '품목')}</th>
                                        <th>{L('Ảnh', 'Photo', '사진')}</th>
                                        <th>{L('Số lượng', 'Qty', '수량')}</th>
                                        <th>{L('Lỗi', 'Issue', '문제')}</th>
                                        <th>{L('Nơi sửa', 'Repair shop', '수리처')}</th>
                                        <th>{L('Ngày gửi', 'Sent', '발송일')}</th>
                                        <th>{L('Phiếu', 'Order', '전표')}</th>
                                        <th>{L('Trạng thái', 'Status', '상태')}</th>
                                        <th className="ls-sticky">{t('actions')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visible.map(r => (
                                        <tr key={r.id}>
                                            <td className="ls-name" title={r.name}>{r.name}{r.equipment_code && <div className="ls-code">{r.equipment_code}</div>}</td>
                                            <td>{thumb(r)}</td>
                                            <td style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{qtyText(r)}</td>
                                            <td className="ls-name" title={r.issue || ''}>{r.issue || <span className="ls-muted">—</span>}</td>
                                            <td className="ls-name" title={r.order.vendor || ''}>{r.order.vendor || <span className="ls-muted">—</span>}</td>
                                            <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.order.sent_date)}</td>
                                            <td className="ls-mono" title={r.order.notes || ''}>{r.order.code}</td>
                                            <td>{statusPill(r)}{r.result && <div className="ls-muted">{r.result}</div>}</td>
                                            <td className="ls-sticky">{actions(r)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="ls-cards">
                            {visible.map(r => (
                                <div key={r.id} className="ls-mcard">
                                    <div className="ls-mcard-top">
                                        {thumb(r)}
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div className="ls-mcard-head">
                                                <span className="ls-mono ls-muted">{r.order.code}</span>
                                                {statusPill(r)}
                                            </div>
                                            <div className="ls-mcard-name">{r.name}</div>
                                            {r.equipment_code && <div className="ls-code">{r.equipment_code}</div>}
                                            {r.issue && <div className="ls-muted">{r.issue}</div>}
                                        </div>
                                    </div>
                                    <div className="ls-mcard-meta">
                                        <span><b>{qtyText(r)}</b></span>
                                        <span>{r.order.vendor || '—'}</span>
                                        <span>{fmtDate(r.order.sent_date)}</span>
                                        {r.result && <span className="ls-muted">{r.result}</span>}
                                    </div>
                                    <div className="rp-mactions">{actions(r)}</div>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {form && (
                <div className="modal-overlay">
                    <form className="modal-content rp-modal" onSubmit={submitForm}>
                        <div className="rp-head">
                            <h3>{L('Phiếu gửi sửa chữa', 'Send for repair', '수리 발송')}</h3>
                            <button type="button" className="ls-act" onClick={() => setForm(null)}><X size={20} /></button>
                        </div>
                        <div className="rp-grid">
                            <div className="filter-group">
                                <label>{L('Nơi sửa / nhà cung cấp', 'Repair shop / vendor', '수리처')}</label>
                                <input className="input-field" list="rp-vendors" value={form.vendor} onChange={e => setForm({ ...form, vendor: e.target.value })} />
                                <datalist id="rp-vendors">{vendors.map(v => <option key={v} value={v} />)}</datalist>
                            </div>
                            <div className="filter-group">
                                <label>{L('Ngày gửi', 'Sent date', '발송일')}</label>
                                <input type="date" className="input-field" required value={form.sent_date} onChange={e => setForm({ ...form, sent_date: e.target.value })} />
                            </div>
                            <div className="filter-group">
                                <label>{L('Người gửi', 'Sent by', '발송자')}</label>
                                <input className="input-field" value={form.sender_name} onChange={e => setForm({ ...form, sender_name: e.target.value })} />
                            </div>
                            <div className="filter-group">
                                <label>{L('Ghi chú', 'Notes', '메모')}</label>
                                <input className="input-field" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
                            </div>
                        </div>

                        <div className="al-step" style={{ margin: '1rem 0 0.5rem' }}>{L('Các món gửi đi', 'Items', '품목')}</div>
                        {form.items.map((it, i) => (
                            <div key={i} className="rp-item">
                                <label className="rp-photo" title={L('Chụp ảnh', 'Take photo', '사진')}>
                                    {it.photo_url ? <img src={it.photo_url} alt="" /> : it.uploading ? '...' : <Camera size={22} />}
                                    <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
                                        onChange={e => { uploadPhoto(i, e.target.files?.[0]); e.target.value = ''; }} />
                                </label>
                                <div className="rp-fields">
                                    {it.equipment_id ? (
                                        <div className="rp-eq">
                                            <span className="ls-code">{it.code}</span> <b>{it.name}</b>
                                            <div className="ls-muted ls-mono">P/N: {it.part_no || '—'} · S/N: {it.serial_no || '—'}</div>
                                        </div>
                                    ) : (
                                        <input className="input-field" placeholder={L('Tên món *', 'Item name *', '품목명 *')} value={it.name} onChange={e => setItem(i, { name: e.target.value })} />
                                    )}
                                    {(!it.equipment_id || it.is_bulk) && (
                                        <div className="rp-qty">
                                            <input className="input-field" type="number" min="0.0001" step="any" value={it.quantity} onChange={e => setItem(i, { quantity: e.target.value })} />
                                            <input className="input-field" value={it.unit} disabled={!!it.equipment_id} onChange={e => setItem(i, { unit: e.target.value })} placeholder={L('Đơn vị', 'Unit', '단위')} />
                                        </div>
                                    )}
                                    <input className="input-field" placeholder={L('Mô tả lỗi', 'Issue', '문제')} value={it.issue} onChange={e => setItem(i, { issue: e.target.value })} />
                                </div>
                                {form.items.length > 1 && (
                                    <button type="button" className="ls-act" style={{ color: '#dc2626' }} onClick={() => setForm(f => ({ ...f, items: f.items.filter((_, k) => k !== i) }))}>
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>
                        ))}
                        <div className="rp-addrow">
                            <button type="button" className="btn" style={{ gap: '0.35rem' }} onClick={() => setForm(f => ({ ...f, items: [...f.items, emptyItem()] }))}>
                                <Plus size={16} /> {L('Thêm món (không mã)', 'Add item (no code)', '품목 추가')}
                            </button>
                            <button type="button" className="btn btn-primary" style={{ gap: '0.35rem' }} onClick={scanner.toggle}>
                                <Camera size={16} /> {L('Quét thiết bị', 'Scan equipment', '설비 스캔')}
                            </button>
                        </div>
                        {scanner.captureInput}
                        {scanner.view}
                        <div className="al-add" style={{ marginTop: '0.5rem' }}>
                            <div className="search-input-wrapper">
                                <ScanLine size={18} className="search-icon" />
                                <input className="search-input" value={eqCode} onChange={e => setEqCode(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addEquipment(eqCode); setEqCode(''); } }}
                                    placeholder={L('Hoặc nhập mã thiết bị / dùng súng quét rồi Enter', 'Or type equipment code / scanner gun, then Enter', '설비 코드 입력 후 Enter')} />
                            </div>
                            <button type="button" className="btn" onClick={() => { addEquipment(eqCode); setEqCode(''); }}>{L('Thêm', 'Add', '추가')}</button>
                        </div>

                        <div className="rp-foot">
                            <button type="button" className="btn" onClick={() => setForm(null)}>{t('cancel')}</button>
                            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('processing') : L('Tạo phiếu', 'Create', '생성')}</button>
                        </div>
                    </form>
                </div>
            )}

            {receiving && (
                <div className="modal-overlay">
                    <form className="modal-content rp-modal" style={{ maxWidth: '440px' }} onSubmit={submitReceive}>
                        <div className="rp-head">
                            <h3>{L('Nhận về', 'Receive', '회수')}: {receiving.row.name}</h3>
                            <button type="button" className="ls-act" onClick={() => setReceiving(null)}><X size={20} /></button>
                        </div>
                        <div className="ls-muted" style={{ marginBottom: '0.75rem' }}>
                            {receiving.row.order.code} · {L('còn ở ngoài', 'still out', '미회수')}: <b>{receiving.row.remaining} {receiving.row.unit}</b>
                        </div>
                        <div className="filter-group">
                            <label>{L('Số lượng nhận', 'Quantity received', '회수 수량')}</label>
                            <input className="input-field" type="number" min="0.0001" step="any" max={receiving.row.remaining} required
                                value={receiving.quantity} onChange={e => setReceiving({ ...receiving, quantity: e.target.value })} />
                        </div>
                        <div className="filter-group" style={{ marginTop: '0.75rem' }}>
                            <label>{L('Kết quả', 'Result', '결과')}</label>
                            <input className="input-field" list="rp-results" value={receiving.result} onChange={e => setReceiving({ ...receiving, result: e.target.value })} />
                            <datalist id="rp-results">{RESULTS.map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="rp-foot">
                            <button type="button" className="btn" onClick={() => setReceiving(null)}>{t('cancel')}</button>
                            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('processing') : L('Xác nhận nhận về', 'Confirm', '확인')}</button>
                        </div>
                    </form>
                </div>
            )}

            {preview && (
                <div className="modal-overlay" onClick={() => setPreview(null)}>
                    <img src={preview} alt="" style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: '12px' }} />
                </div>
            )}

            <style>{`
                .al-step { font-weight: 800; color: #1e293b; }
                .rp-thumb { width: 44px; height: 44px; border-radius: 8px; object-fit: cover; cursor: zoom-in; flex-shrink: 0; }
                .rp-nophoto { display: flex; align-items: center; justify-content: center; background: #f1f5f9; color: #94a3b8; cursor: default; }
                .rp-modal { max-width: 720px; width: 100%; max-height: 92vh; overflow-y: auto; }
                .rp-head { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 1rem; }
                .rp-head h3 { margin: 0; }
                .rp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
                .rp-modal .input-field { width: 100%; min-width: 0; padding: 0.6rem 0.75rem; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; font-size: 0.95rem; color: #1e293b; box-sizing: border-box; }
                .rp-modal .input-field:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.1); }
                .rp-modal .filter-group { display: flex; flex-direction: column; gap: 0.3rem; }
                .rp-item { display: flex; gap: 0.6rem; align-items: flex-start; padding: 0.6rem; border: 1px solid #e2e8f0; border-radius: 10px; margin-bottom: 0.5rem; background: #fff; }
                .rp-photo { width: 64px; height: 64px; border-radius: 10px; border: 2px dashed #cbd5e1; display: flex; align-items: center; justify-content: center; color: #64748b; cursor: pointer; flex-shrink: 0; overflow: hidden; }
                .rp-photo img { width: 100%; height: 100%; object-fit: cover; }
                .rp-fields { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.4rem; }
                .rp-qty { display: grid; grid-template-columns: 2fr 1fr; gap: 0.4rem; }
                .rp-eq { padding: 0.35rem 0; overflow-wrap: anywhere; }
                .rp-addrow { display: flex; gap: 0.5rem; flex-wrap: wrap; }
                .rp-addrow .btn { flex: 1; justify-content: center; white-space: nowrap; }
                .al-add { display: flex; gap: 0.5rem; align-items: stretch; }
                .al-add .btn { white-space: nowrap; }
                .rp-foot { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 1.25rem; }
                .rp-mactions .ls-actions { display: flex; gap: 0.5rem; }
                .rp-mactions .btn { flex: 1; justify-content: center; padding: 0.6rem !important; }
                .rp-mactions .ls-act { flex-direction: row; padding: 0.6rem 0.9rem; }
                @media (max-width: 768px) { .rp-grid { grid-template-columns: 1fr; } }
            `}</style>
        </div>
    );
};

export default Repairs;
