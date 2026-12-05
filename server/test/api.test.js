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

test('Lỗi SQL không lộ chi tiết DB', async () => {
    const code = `DUP-${Date.now()}`;
    await newEquipment({ code });
    const dup = await api('POST', '/api/equipment', { code, name: 'trùng mã' });
    assert.equal(dup.status, 409);
    assert.doesNotMatch(dup.body.error, /Duplicate entry|equipment\./);
});

test('Sai mật khẩu 5 lần thì bị khóa đăng nhập tạm thời', async () => {
    const tryLogin = () => api('POST', '/api/auth/login', { username: 'admin', password: 'sai-mat-khau' }, false);
    for (let i = 0; i < 5; i++) assert.equal((await tryLogin()).status, 401);
    const locked = await tryLogin();
    assert.equal(locked.status, 429);
    // Đã khóa thì kể cả mật khẩu đúng cũng phải chờ
    assert.equal((await api('POST', '/api/auth/login', { username: 'admin', password: 'admin123' }, false)).status, 429);
});
