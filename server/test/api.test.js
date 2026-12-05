// Test API chạy trên database riêng (<DB_NAME>_test), tạo lại từ database/schema.sql mỗi lần chạy.
// Chạy: cd server && npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mysql = require('mysql2/promise');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const TEST_DB = `${process.env.DB_NAME}_test`;
const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;
let server;
let db;
const token = jwt.sign({ id: 1, username: 'admin', role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '10m' });

const api = async (method, url, body, auth = true) => {
    const res = await fetch(BASE + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => null) };
};

const equipment = async (id) => (await db.query('SELECT * FROM equipment WHERE id = ?', [id]))[0][0];
let codeSeq = 0;
const newEquipment = async (extra = {}) => {
    const r = await api('POST', '/api/equipment', { code: `T-${Date.now()}-${codeSeq++}`, name: 'Test thiết bị', ...extra });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.id;
};
const move = (type, items, extra = {}) => api('POST', '/api/transactions', { type, items, ...extra });

before(async () => {
    assert.ok(TEST_DB.endsWith('_test'), 'Chỉ được chạy test trên database *_test');
    const admin = await mysql.createConnection({
        host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASS, multipleStatements: true
    });
    const schema = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'schema.sql'), 'utf8')
        .replaceAll('PMSystemDB', TEST_DB);
    await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
    await admin.query(schema);
    await admin.end();
    db = await mysql.createConnection({
        host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASS, database: TEST_DB
    });

    server = spawn(process.execPath, ['index.js'], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, DB_NAME: TEST_DB, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Server không khởi động')), 15000);
        server.stdout.on('data', (d) => { if (String(d).includes('Server running')) { clearTimeout(timer); resolve(); } });
        server.on('exit', (code) => reject(new Error(`Server thoát với mã ${code}`)));
    });
});

after(async () => {
    server?.kill();
    await db?.end();
});

test('API cần đăng nhập, login/register thì không', async () => {
    assert.equal((await api('GET', '/api/equipment', null, false)).status, 401);
    assert.equal((await api('POST', '/api/transactions', { type: 'Export', items: [] }, false)).status, 401);
    assert.equal((await api('POST', '/api/auth/login', { username: 'x', password: 'y' }, false)).status, 401);
});

test('Xuất rồi nhập lại thiết bị đơn lẻ đổi đúng vị trí; không xuất 2 lần', async () => {
    const id = await newEquipment();
    assert.equal((await equipment(id)).is_at_hse, 1);

    assert.equal((await move('Export', [{ id, quantity: 1 }])).status, 200);
    assert.equal((await equipment(id)).is_at_hse, 0);

    const again = await move('Export', [{ id, quantity: 1 }]);
    assert.equal(again.status, 500);
    assert.match(again.body.error, /đang ở ngoài/);

    assert.equal((await move('Import', [{ id, quantity: 1 }])).status, 200);
    assert.equal((await equipment(id)).is_at_hse, 1);
});

test('Xóa phiếu xuất thì thiết bị quay về kho', async () => {
    const id = await newEquipment();
    const { body } = await move('Export', [{ id, quantity: 1 }]);
    assert.equal((await equipment(id)).is_at_hse, 0);

    assert.equal((await api('DELETE', `/api/transactions/batch/${body.batch_code}`)).status, 200);
    assert.equal((await equipment(id)).is_at_hse, 1);
});

test('Xuất nội bộ: tạo hay xóa đều không đổi vị trí thiết bị', async () => {
    const id = await newEquipment();
    await move('Export', [{ id, quantity: 1 }]);
    assert.equal((await equipment(id)).is_at_hse, 0);

    // Thiết bị đang ở ngoài vẫn được xuất nội bộ; trước đây xóa phiếu này làm thiết bị "về kho" sai
    const internal = await move('Export', [{ id, quantity: 1 }], { is_internal: true });
    assert.equal(internal.status, 200, JSON.stringify(internal.body));
    assert.equal((await equipment(id)).is_at_hse, 0);

    assert.equal((await api('DELETE', `/api/transactions/batch/${internal.body.batch_code}`)).status, 200);
    assert.equal((await equipment(id)).is_at_hse, 0);
});

test('Hủy (Scrap) thiết bị đơn lẻ: rời kho, xóa phiếu thì quay lại', async () => {
    const id = await newEquipment();
    const { body } = await move('Scrap', [{ id, quantity: 1 }]);
    assert.equal((await equipment(id)).is_at_hse, 0);

    await api('DELETE', `/api/transactions/batch/${body.batch_code}`);
    assert.equal((await equipment(id)).is_at_hse, 1);
});

test('Hàng số lượng (bulk): trừ đúng, không xuất quá tồn, xóa phiếu thì hoàn lại', async () => {
    const id = await newEquipment({ is_bulk: true, current_quantity: 10 });

    const { body } = await move('Export', [{ id, quantity: 3 }]);
    assert.equal(Number((await equipment(id)).current_quantity), 7);

    const tooMuch = await move('Export', [{ id, quantity: 8 }]);
    assert.equal(tooMuch.status, 500);
    assert.equal(Number((await equipment(id)).current_quantity), 7, 'phiếu lỗi không được trừ tồn');

    await api('DELETE', `/api/transactions/batch/${body.batch_code}`);
    assert.equal(Number((await equipment(id)).current_quantity), 10);
});

test('Phiếu linh kiện trừ tồn và hiện trong lịch sử giao dịch', async () => {
    const sp = await api('POST', '/api/spare-parts', { code: `SP-T-${Date.now()}`, name: 'Linh kiện test', current_quantity: 5 });
    const spId = sp.body.id;
    const { body } = await move('Export', [{ id: spId, quantity: 2, item_type: 'spare_part' }]);

    const [[row]] = await db.query('SELECT current_quantity FROM spare_parts WHERE id = ?', [spId]);
    assert.equal(Number(row.current_quantity), 3);

    const list = await api('GET', '/api/transactions');
    const found = list.body.find(t => t.batch_code === body.batch_code);
    assert.ok(found, 'phiếu linh kiện phải có trong danh sách');
    assert.equal(found.equipment_name, 'Linh kiện test');
});

test('Không xóa được thiết bị đã có lịch sử', async () => {
    const id = await newEquipment();
    await move('Export', [{ id, quantity: 1 }]);
    const r = await api('DELETE', `/api/equipment/${id}`);
    assert.equal(r.status, 409);
    assert.ok(await equipment(id), 'thiết bị vẫn còn');

    const fresh = await newEquipment();
    assert.equal((await api('DELETE', `/api/equipment/${fresh}`)).status, 200);
});

test('Gán vị trí hàng loạt: theo jig, theo trạm (jig ẩn), theo line (trạm ẩn)', async () => {
    const line = await api('POST', '/api/locations/lines', { name: `L-T-${Date.now()}` });
    assert.equal(line.status, 200, JSON.stringify(line.body));
    const lineId = line.body.id;
    const st = await api('POST', '/api/locations/stations', { name: 'ST-T', line_id: lineId });
    const stationId = st.body.id;
    const jig = await api('POST', '/api/locations/jigs', { name: 'JIG-T', station_id: stationId });
    const jigId = jig.body.id;
    const a = await newEquipment();
    const b = await newEquipment();

    let r = await api('POST', '/api/equipment/assign-location', { line_id: lineId, station_id: stationId, jig_id: jigId, equipment_ids: [a, b] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.updated, 2);
    assert.equal((await equipment(a)).jig_id, jigId);

    // Chỉ chọn trạm: dùng jig ẩn của trạm
    r = await api('POST', '/api/equipment/assign-location', { line_id: lineId, station_id: stationId, equipment_ids: [a] });
    const [[unsignedJig]] = await db.query('SELECT j.id FROM jigs j WHERE j.station_id = ? AND j.name = ?', [stationId, 'UnsignedJig']);
    assert.equal((await equipment(a)).jig_id, unsignedJig.id);

    // Chỉ chọn line: dùng trạm ẩn + jig ẩn của line
    r = await api('POST', '/api/equipment/assign-location', { line_id: lineId, equipment_ids: [b] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [[loc]] = await db.query('SELECT s.name AS station, s.line_id FROM equipment e JOIN jigs j ON e.jig_id = j.id JOIN stations s ON j.station_id = s.id WHERE e.id = ?', [b]);
    assert.equal(loc.station, 'UnsignedStation');
    assert.equal(loc.line_id, lineId);

    assert.equal((await api('POST', '/api/equipment/assign-location', { line_id: lineId, equipment_ids: [] })).status, 400);
    assert.equal((await api('POST', '/api/equipment/assign-location', { jig_id: 99999999, equipment_ids: [a] })).status, 400);
    assert.equal((await equipment(a)).jig_id, unsignedJig.id, 'jig sai thì không đổi gì');

    // Thiết bị đã xuất (không ở HSE): báo lỗi, không đổi vị trí của cả danh sách
    const out = await newEquipment();
    await move('Export', [{ id: out, quantity: 1 }]);
    r = await api('POST', '/api/equipment/assign-location', { jig_id: jigId, equipment_ids: [a, out] });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /không ở HSE/);
    assert.equal((await equipment(a)).jig_id, unsignedJig.id);
    assert.equal((await equipment(out)).jig_id, null);
});

test('Tra mã quét dạng "PartNo Serial" (tem DMM) ra đúng thiết bị', async () => {
    const id = await newEquipment({ part_no: '34465A', serial_no: `MY${Date.now()}` });
    const eq = await equipment(id);
    const r = await api('GET', `/api/lookup/code/${encodeURIComponent(`34465A ${eq.serial_no}`)}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.map(x => x.id), [id]);
});

test('Gửi sửa chữa: tạo phiếu, nhận về từng phần, không nhận quá số đã gửi', async () => {
    assert.equal((await api('POST', '/api/repairs', { items: [{ name: '  ' }] })).status, 400);
    assert.equal((await api('POST', '/api/repairs', { items: [{ name: 'Tay gắp', quantity: 0 }] })).status, 400);

    const created = await api('POST', '/api/repairs', {
        vendor: 'Xưởng cơ khí A', sent_date: '2026-12-01',
        items: [{ name: 'Tay gắp', quantity: 10, unit: 'ea', issue: 'Gãy ngàm' }, { name: 'Đầu hút', quantity: 2 }]
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.match(created.body.code, /^RP-\d{8}-\d{4}$/);

    const find = async () => (await api('GET', '/api/repairs')).body.find(o => o.id === created.body.id);
    const [gap, hut] = (await find()).items;

    assert.equal((await api('POST', `/api/repairs/items/${gap.id}/receive`, { quantity: 6, result: 'Đã sửa xong' })).body.remaining, 4);
    assert.equal((await api('POST', `/api/repairs/items/${gap.id}/receive`, { quantity: 5 })).status, 400);
    assert.equal((await api('POST', `/api/repairs/items/${gap.id}/receive`, { quantity: 0 })).status, 400);
    assert.equal((await api('POST', '/api/repairs/items/999999/receive', { quantity: 1 })).status, 404);

    const after = (await find()).items;
    assert.equal(Number(after[0].received_quantity), 6);
    assert.equal(after[0].result, 'Đã sửa xong');
    assert.equal(Number(after[1].received_quantity), 0);

    // Đã có món nhận về thì không xóa phiếu; phiếu chưa nhận gì thì xóa được
    assert.equal((await api('DELETE', `/api/repairs/${created.body.id}`)).status, 400);
    const other = await api('POST', '/api/repairs', { items: [{ name: 'Kìm', quantity: 1 }] });
    assert.equal((await api('DELETE', `/api/repairs/${other.body.id}`)).status, 200);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM repair_items WHERE order_id = ?', [other.body.id]))[0][0].n, 0);
    assert.ok(hut);
});

test('Gửi sửa chữa chung thiết bị + đồ không mã: tự xuất kho, nhận về tự nhập kho, xóa phiếu trả lại kho', async () => {
    const eqId = await newEquipment();
    const out = await newEquipment();
    assert.equal((await move('Export', [{ id: out, quantity: 1 }])).status, 200);

    // Thiết bị không ở HSE: không tạo được phiếu, không có gì thay đổi
    const bad = await api('POST', '/api/repairs', { items: [{ equipment_id: out }, { name: 'Kìm', quantity: 1 }] });
    assert.equal(bad.status, 500);
    assert.match(bad.body.error, /đang ở ngoài/);
    assert.equal((await api('POST', '/api/repairs', { items: [{ equipment_id: eqId }, { equipment_id: eqId }] })).status, 400);

    const created = await api('POST', '/api/repairs', {
        vendor: 'Hãng X', items: [{ equipment_id: eqId, quantity: 5, issue: 'Không lên nguồn' }, { name: 'Tay gắp', quantity: 3 }]
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.match(created.body.export_batch_code, /^EXP-/);
    assert.equal((await equipment(eqId)).is_at_hse, 0);
    const [[exp]] = await db.query('SELECT purpose, receiver_company FROM transactions WHERE batch_code = ?', [created.body.export_batch_code]);
    assert.equal(exp.purpose, `Gửi sửa chữa ${created.body.code}`);
    assert.equal(exp.receiver_company, 'Hãng X');

    const order = (await api('GET', '/api/repairs')).body.find(o => o.id === created.body.id);
    const eqLine = order.items.find(i => i.equipment_id === eqId);
    assert.equal(Number(eqLine.quantity), 1); // thiết bị đơn lẻ luôn là 1
    assert.equal(eqLine.name, 'Test thiết bị');
    assert.ok(eqLine.equipment_code);

    // Xóa phiếu chưa nhận gì: thiết bị về lại kho, phiếu Xuất bị xóa
    assert.equal((await api('DELETE', `/api/repairs/${created.body.id}`)).status, 200);
    assert.equal((await equipment(eqId)).is_at_hse, 1);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM transactions WHERE batch_code = ?', [created.body.export_batch_code]))[0][0].n, 0);

    // Gửi lại rồi nhận về: tạo phiếu Nhập, thiết bị về kho
    const again = await api('POST', '/api/repairs', { items: [{ equipment_id: eqId }] });
    const line = (await api('GET', '/api/repairs')).body.find(o => o.id === again.body.id).items[0];
    assert.equal((await api('POST', `/api/repairs/items/${line.id}/receive`, { quantity: 1, result: 'Đã sửa xong' })).status, 200);
    assert.equal((await equipment(eqId)).is_at_hse, 1);
    const [[imp]] = await db.query("SELECT COUNT(*) AS n FROM transactions WHERE equipment_id = ? AND type = 'Import' AND purpose = ?", [eqId, `Nhận về từ sửa chữa ${again.body.code}`]);
    assert.equal(imp.n, 1);

    // Đã nhập kho ở trang Nhập/Xuất trước: nhận về chỉ đánh dấu, không nhập lần 2
    const third = await api('POST', '/api/repairs', { items: [{ equipment_id: eqId }] });
    assert.equal((await move('Import', [{ id: eqId, quantity: 1 }])).status, 200);
    const line3 = (await api('GET', '/api/repairs')).body.find(o => o.id === third.body.id).items[0];
    assert.equal((await api('POST', `/api/repairs/items/${line3.id}/receive`, { quantity: 1 })).status, 200);
    assert.equal((await equipment(eqId)).is_at_hse, 1);
});

test('Lỗi SQL không lộ chi tiết DB', async () => {
    const code = `DUP-${Date.now()}`;
    await newEquipment({ code });
    const dup = await api('POST', '/api/equipment', { code, name: 'trùng mã' });
    assert.equal(dup.status, 409);
    assert.doesNotMatch(dup.body.error, /Duplicate entry|equipment\./);
});

test('Ảnh /uploads cần đăng nhập; cookie từ login dùng được cho thẻ <img>', async () => {
    assert.equal((await fetch(`${BASE}/uploads/khong-co.jpg`)).status, 401);
    assert.equal((await fetch(`${BASE}/uploads/khong-co.jpg`, { headers: { Authorization: `Bearer ${token}` } })).status, 404);

    const login = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin123' })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^pms_token=/);
    assert.equal((await fetch(`${BASE}/uploads/khong-co.jpg`, { headers: { Cookie: cookie } })).status, 404, 'cookie phải qua được kiểm tra đăng nhập');
});

test('Upload: ảnh thật thì lưu được, file không phải ảnh thì báo lỗi rõ ràng', async () => {
    const send = async (blob, name) => {
        const form = new FormData();
        form.append('image', blob, name);
        const res = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
        return { status: res.status, body: await res.json() };
    };
    // PNG 1x1 hợp lệ
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const ok = await send(new Blob([png], { type: 'image/png' }), 'a.png');
    assert.equal(ok.status, 200);
    assert.match(ok.body.url, /^\/uploads\/.+\.jpg$/);
    assert.equal((await fetch(BASE + ok.body.url, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    fs.rmSync(path.join(__dirname, '..', ok.body.url), { force: true });

    const bad = await send(new Blob(['%PDF-1.4 khong phai anh'], { type: 'application/pdf' }), 'a.pdf');
    assert.equal(bad.status, 500);
    assert.match(bad.body.error, /không phải ảnh/);
});

test('Sai mật khẩu 5 lần thì bị khóa đăng nhập tạm thời', async () => {
    const tryLogin = () => api('POST', '/api/auth/login', { username: 'admin', password: 'sai-mat-khau' }, false);
    for (let i = 0; i < 5; i++) assert.equal((await tryLogin()).status, 401);
    const locked = await tryLogin();
    assert.equal(locked.status, 429);
    // Đã khóa thì kể cả mật khẩu đúng cũng phải chờ
    assert.equal((await api('POST', '/api/auth/login', { username: 'admin', password: 'admin123' }, false)).status, 429);
});
