import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats as F } from 'html5-qrcode';
import { createPortal } from 'react-dom';
import { Maximize, X, Zap } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

// Quét QR, DataMatrix và mã vạch 1D bằng camera (HTTPS/localhost) hoặc từ ảnh chụp (mọi trường hợp).
const FORMATS = [F.QR_CODE, F.DATA_MATRIX, F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.ITF, F.UPC_A, F.UPC_E];
const NATIVE_FORMATS = ['qr_code', 'data_matrix', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'itf', 'upc_a', 'upc_e'];
const SCANNER_OPTIONS = { formatsToSupport: FORMATS, experimentalFeatures: { useBarCodeDetectorIfSupported: true }, verbose: false };

// Khung quét chữ nhật theo kích thước màn hình: đủ rộng cho mã vạch dài, đủ cao cho QR/DataMatrix
const qrbox = (w, h) => {
    const width = Math.floor(Math.min(w * 0.85, 480));
    return { width, height: Math.floor(Math.min(h * 0.7, width * 0.75)) };
};

const cameraErrorText = (err, vi) => {
    const text = `${err?.name || ''} ${err?.message || err}`;
    if (/NotAllowed|Permission/i.test(text)) return vi ? 'Chưa cấp quyền camera. Hãy cho phép camera cho trang này trong cài đặt trình duyệt rồi thử lại.' : 'Camera permission denied. Allow camera access for this site in the browser settings and try again.';
    if (/NotFound|device not found/i.test(text)) return vi ? 'Không tìm thấy camera trên thiết bị này.' : 'No camera found on this device.';
    if (/NotReadable|Could not start video/i.test(text)) return vi ? 'Camera đang được ứng dụng khác sử dụng. Đóng ứng dụng đó rồi thử lại.' : 'The camera is in use by another app. Close it and try again.';
    return (vi ? 'Lỗi camera: ' : 'Camera error: ') + (err?.message || err);
};

// Đọc mã từ một file ảnh: thử BarcodeDetector của trình duyệt trước (nhanh, đọc tốt DataMatrix), rồi tới html5-qrcode
export const decodeImageFile = async (file) => {
    if ('BarcodeDetector' in window) {
        try {
            const supported = await window.BarcodeDetector.getSupportedFormats();
            const formats = NATIVE_FORMATS.filter(f => supported.includes(f));
            if (formats.length) {
                const bitmap = await createImageBitmap(file);
                try {
                    const codes = await new window.BarcodeDetector({ formats }).detect(bitmap);
                    if (codes[0]?.rawValue) return codes[0].rawValue;
                } finally {
                    bitmap.close?.();
                }
            }
        } catch (err) {
            console.warn('Native barcode detect skipped:', err);
        }
    }
    try {
        return await scanWithHtml5Qrcode(file);
    } catch {
        // Ảnh cắt sát mã hoặc file QR "sạch" (ảnh chụp màn hình): thêm viền trắng, thu nhỏ một nửa rồi đọc lại
        return scanWithHtml5Qrcode(await addWhiteMargin(file, 0.5));
    }
};

const scanWithHtml5Qrcode = async (file) => {
    const el = document.createElement('div');
    el.id = `scan-file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    el.style.display = 'none';
    document.body.appendChild(el);
    const scanner = new Html5Qrcode(el.id, SCANNER_OPTIONS);
    try {
        return await scanner.scanFile(file, false);
    } finally {
        try { scanner.clear(); } catch { /* đã dọn */ }
        el.remove();
    }
};

const addWhiteMargin = async (file, scale) => {
    const bitmap = await createImageBitmap(file);
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const pad = Math.round(Math.max(w, h) * 0.15);
    const canvas = document.createElement('canvas');
    canvas.width = w + pad * 2;
    canvas.height = h + pad * 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, pad, pad, w, h);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new File([blob], 'scan-padded.png', { type: 'image/png' });
};

// Dùng: const scanner = useBarcodeScanner(code => ...);
//   <button onClick={scanner.toggle}>, {scanner.captureInput}, {scanner.view}, scanner.scanning
// Zoom: kéo thanh trượt hoặc dùng 2 ngón (chỉ khi camera hỗ trợ zoom)
export function useBarcodeScanner(onDecoded) {
    const { lang } = useLanguage();
    const vi = lang !== 'en';
    const readerId = `reader-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
    const [scanning, setScanning] = useState(false);
    const [caps, setCaps] = useState(null);
    const [zoom, setZoom] = useState(1);
    const [torchOn, setTorchOn] = useState(false);
    const scannerRef = useRef(null);
    const captureRef = useRef(null);
    const onDecodedRef = useRef(onDecoded);
    onDecodedRef.current = onDecoded;

    useEffect(() => {
        if (!scanning) return undefined;
        // Popup đang mở: khóa cuộn trang phía sau, phím Esc để đóng
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const onKey = (e) => { if (e.key === 'Escape') setScanning(false); };
        window.addEventListener('keydown', onKey);
        let cancelled = false;
        let decoded = false;
        const scanner = new Html5Qrcode(readerId, SCANNER_OPTIONS);
        scannerRef.current = scanner;
        const stop = () => (scanner.isScanning ? scanner.stop().catch(() => {}) : Promise.resolve());

        (async () => {
            try {
                await scanner.start(
                    { facingMode: 'environment' },
                    // Không truyền videoConstraints: html5-qrcode 2.3.8 trên một số điện thoại
                    // khi đó không hiện preview camera (vẫn đọc được mã nhưng màn hình trống)
                    { fps: 15, qrbox },
                    (text) => {
                        // Mỗi giây có thể đọc ra nhiều lần cùng một mã: chỉ xử lý lần đầu
                        if (decoded) return;
                        decoded = true;
                        setScanning(false);
                        onDecodedRef.current(text.trim());
                    },
                    () => { }
                );
                // Người dùng đã đóng camera trong lúc đang mở: tắt ngay để không giữ camera
                if (cancelled) { await stop(); return; }
                const c = scanner.getRunningTrackCapabilities() || {};
                setCaps(c);
                if (c.zoom) setZoom(c.zoom.min);
            } catch (err) {
                if (cancelled) return;
                console.error('Camera start error:', err);
                alert(cameraErrorText(err, vi));
                setScanning(false);
            }
        })();

        return () => {
            cancelled = true;
            document.body.style.overflow = prevOverflow;
            window.removeEventListener('keydown', onKey);
            stop();
            scannerRef.current = null;
            setCaps(null);
            setTorchOn(false);
        };
    }, [scanning]); // eslint-disable-line react-hooks/exhaustive-deps

    const toggle = () => {
        if (scanning) { setScanning(false); return; }
        // Camera trực tiếp chỉ chạy trên HTTPS hoặc localhost; HTTP thì chụp ảnh rồi đọc mã
        if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) setScanning(true);
        else captureRef.current?.click();
    };

    const onCapture = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        let text;
        try {
            text = await decodeImageFile(file);
        } catch (err) {
            console.warn('Image decode failed:', err);
            alert(vi
                ? 'Không đọc được mã trong ảnh. Hãy chụp gần hơn, đủ sáng, giữ máy thẳng và để mã nằm giữa ảnh.'
                : 'No code found in the photo. Move closer, use more light, hold steady and center the code.');
            return;
        }
        onDecodedRef.current(text.trim());
    };

    const changeZoom = async (val) => {
        setZoom(val);
        try {
            await scannerRef.current?.applyVideoConstraints({ advanced: [{ zoom: val }] });
        } catch (err) { console.warn('Zoom apply error:', err); }
    };

    // Zoom 2 ngón: tỉ lệ khoảng cách 2 ngón so với lúc chạm nhân với mức zoom lúc bắt đầu
    const pinchRef = useRef(null);
    const zoomRef = useRef(zoom);
    zoomRef.current = zoom;
    const fingerDistance = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const onTouchStart = (e) => {
        if (e.touches.length === 2 && caps?.zoom) pinchRef.current = { dist: fingerDistance(e.touches), zoom: zoomRef.current, pending: false };
    };
    const onTouchMove = (e) => {
        const p = pinchRef.current;
        if (!p || e.touches.length !== 2) return;
        const { min, max } = caps.zoom;
        const next = Math.min(max, Math.max(min, p.zoom * fingerDistance(e.touches) / p.dist));
        setZoom(next);
        // Không gửi lệnh zoom cho camera dồn dập: tối đa 1 lần mỗi khung hình
        if (p.pending) return;
        p.pending = true;
        requestAnimationFrame(() => {
            p.pending = false;
            scannerRef.current?.applyVideoConstraints({ advanced: [{ zoom: zoomRef.current }] }).catch(() => {});
        });
    };
    const onTouchEnd = (e) => { if (e.touches.length < 2) pinchRef.current = null; };

    const toggleTorch = async () => {
        const next = !torchOn;
        try {
            await scannerRef.current?.applyVideoConstraints({ advanced: [{ torch: next }] });
            setTorchOn(next);
        } catch (err) {
            console.warn('Torch apply error:', err);
        }
    };

    const captureInput = (
        <input ref={captureRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={onCapture} />
    );

    // Popup toàn màn hình, gắn thẳng vào <body> (portal) để không bị khung cha che hoặc đẩy xuống dưới màn hình
    const view = scanning ? createPortal(
        <div
            role="dialog"
            aria-modal="true"
            style={{
                position: 'fixed', inset: 0, zIndex: 5000, background: 'rgba(15, 23, 42, 0.92)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                padding: '1rem', gap: '1rem'
            }}
        >
            <div style={{ width: '100%', maxWidth: '640px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#fff' }}>
                <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                    {vi ? 'Đưa mã QR / DataMatrix / mã vạch vào khung' : 'Point the QR / DataMatrix / barcode into the frame'}
                </div>
                <button
                    type="button"
                    onClick={() => setScanning(false)}
                    aria-label={vi ? 'Đóng camera' : 'Close camera'}
                    style={{ width: '44px', height: '44px', borderRadius: '22px', border: 'none', background: 'rgba(255,255,255,0.15)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}
                >
                    <X size={24} />
                </button>
            </div>

            <div
                onTouchStart={onTouchStart}
                onTouchMove={onTouchMove}
                onTouchEnd={onTouchEnd}
                onTouchCancel={onTouchEnd}
                // touch-action: none để trình duyệt không zoom cả trang khi dùng 2 ngón trên khung camera
                style={{ width: '100%', maxWidth: '640px', borderRadius: '12px', overflow: 'hidden', background: '#000', border: '2px solid #3b82f6', touchAction: 'none', position: 'relative' }}
            >
                <div id={readerId} style={{ width: '100%', minHeight: '260px' }}></div>
                {caps?.zoom && caps.zoom.max > caps.zoom.min && (
                    <div style={{ position: 'absolute', top: 8, left: 8, zIndex: 2, background: 'rgba(0,0,0,0.55)', color: '#fff', borderRadius: 8, padding: '0.2rem 0.5rem', fontSize: '0.8rem', fontWeight: 700, pointerEvents: 'none' }}>
                        {zoom.toFixed(1)}x · {vi ? 'dùng 2 ngón để zoom' : 'pinch to zoom'}
                    </div>
                )}
            </div>

            <div style={{ width: '100%', maxWidth: '640px', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                {caps?.zoom && caps.zoom.max > caps.zoom.min && (
                    <div style={{ flex: 1, background: 'rgba(255,255,255,0.1)', padding: '0.75rem', borderRadius: '12px', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <Maximize size={20} color="white" />
                        <input
                            type="range"
                            min={caps.zoom.min}
                            max={caps.zoom.max}
                            step={caps.zoom.step || 0.1}
                            value={zoom}
                            onChange={e => changeZoom(parseFloat(e.target.value))}
                            style={{ flex: 1, height: '6px', borderRadius: '3px' }}
                        />
                        <span style={{ color: 'white', fontSize: '0.8rem', minWidth: '35px' }}>{zoom.toFixed(1)}x</span>
                    </div>
                )}
                {caps?.torch && (
                    <button
                        type="button"
                        onClick={toggleTorch}
                        title={vi ? 'Bật/tắt đèn' : 'Toggle flash'}
                        style={{
                            width: '50px', height: '50px', borderRadius: '25px', flexShrink: 0, marginLeft: 'auto',
                            background: torchOn ? '#fbbf24' : 'rgba(255,255,255,0.2)',
                            border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'
                        }}
                    >
                        <Zap size={24} color={torchOn ? '#000' : '#fff'} fill={torchOn ? '#000' : 'none'} />
                    </button>
                )}
            </div>
        </div>,
        document.body
    ) : null;

    return { scanning, toggle, captureInput, view };
}
