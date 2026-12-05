// Tra thiết bị từ chuỗi quét được (QR / DataMatrix / barcode).
// Thứ tự: đúng mã thiết bị -> đúng serial -> dạng "PartNo Serial" (tem DMM Keysight: "34465A MY57518709")
// -> từng phần tách theo dấu cách. Serial có thể chứa dấu cách nên không tách ngay từ đầu.
const norm = (s) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();

const push = (map, key, item) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(item); else map.set(key, [item]);
};

export const buildScanIndex = (equipment) => {
    const byCode = new Map();
    const bySerial = new Map();
    const byPartSerial = new Map();
    for (const e of equipment) {
        push(byCode, norm(e.code), e);
        push(bySerial, norm(e.serial_no), e);
        if (e.part_no && e.serial_no) push(byPartSerial, `${norm(e.part_no)} ${norm(e.serial_no)}`, e);
    }
    return { byCode, bySerial, byPartSerial };
};

// Trả về { item } khi tìm được đúng 1 thiết bị, { matches } khi có nhiều thiết bị trùng, {} khi không thấy
export const findByScan = (raw, index) => {
    const text = norm(raw);
    if (!text) return {};
    const pick = (list) => (list.length === 1 ? { item: list[0] } : { matches: list });

    for (const map of [index.byCode, index.bySerial, index.byPartSerial]) {
        const hit = map.get(text);
        if (hit) return pick(hit);
    }
    if (text.includes(' ')) {
        const found = new Map();
        for (const token of text.split(' ')) {
            for (const e of index.byCode.get(token) || index.bySerial.get(token) || []) found.set(e.id, e);
        }
        if (found.size) return pick([...found.values()]);
    }
    return {};
};
