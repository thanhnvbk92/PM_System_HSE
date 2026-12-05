const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sharp = require('sharp');
require('dotenv').config();

const app = express();
const SECRET_KEY = process.env.JWT_SECRET;
if (!SECRET_KEY) {
    console.error('Thiếu JWT_SECRET trong server/.env - server không thể chạy an toàn.');
    process.exit(1);
}
app.use(cors({ origin: '*' }));
app.use(express.json());


// Cấu hình Multer dùng bộ nhớ tạm để Sharp xử lý
// 25MB: đủ cho ảnh gốc từ camera điện thoại độ phân giải cao
const UPLOAD_MAX_MB = 25;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: UPLOAD_MAX_MB * 1024 * 1024 } });

// Nén, resize ảnh và lưu vào uploads/, trả về URL công khai
const saveImage = async (buffer, prefix = '') => {
    const fileName = `${prefix}${Date.now()}-${crypto.randomInt(1e9)}.jpg`;
    const uploadPath = path.join(__dirname, 'uploads');
    fs.mkdirSync(uploadPath, { recursive: true });
    try {
        await sharp(buffer)
            .rotate() // xoay theo EXIF: ảnh chụp dọc từ điện thoại không bị nằm ngang
            .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
            .toFormat('jpeg', { quality: 80 })
            .toFile(path.join(uploadPath, fileName));
    } catch (e) {
        console.error('[UPLOAD] sharp:', e.message);
        throw new Error('File không phải ảnh hợp lệ (nhận JPG, PNG, WEBP, GIF, TIFF).');
    }
    return `/uploads/${fileName}`;
};

const PORT = process.env.PORT || 5000;
const UNSIGNED_STATION_NAME = 'UnsignedStation';
const UNSIGNED_JIG_NAME = 'UnsignedJig';

// Kết nối MySQL
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// mysql2 returns DECIMAL columns as strings by default. Keep quantity math in
// MySQL so decimal values are never concatenated by JavaScript.
const restoreTransactionInventory = async (connection, transaction) => {
    const quantityDirection = (transaction.type === 'Export' || transaction.type === 'Scrap') ? 1 : -1;

    if (transaction.spare_part_id) {
        await connection.query(
            'UPDATE spare_parts SET current_quantity = current_quantity + (? * ?) WHERE id = ?',
            [quantityDirection, transaction.quantity, transaction.spare_part_id]
        );
        return;
    }

    const [eqRows] = await connection.query(
        'SELECT is_bulk, is_at_hse FROM equipment WHERE id = ? FOR UPDATE',
        [transaction.equipment_id]
    );

    if (eqRows.length === 0) return;

    const eq = eqRows[0];
    if (eq.is_bulk) {
        await connection.query(
            'UPDATE equipment SET current_quantity = current_quantity + (? * ?) WHERE id = ?',
            [quantityDirection, transaction.quantity, transaction.equipment_id]
        );
    } else if (!transaction.is_internal) {
        // Phiếu nội bộ không đổi vị trí khi tạo, nên khi xóa cũng không hoàn tác vị trí
        const revertedAtHse = transaction.type === 'Import' ? 0 : 1;
        await connection.query('UPDATE equipment SET is_at_hse = ? WHERE id = ?', [revertedAtHse, transaction.equipment_id]);
    }
};

// Mã phiếu theo ngày giờ địa phương của server, kiểm tra không trùng phiếu đã có
const makeBatchCode = async (connection, prefix, table = 'transactions', column = 'batch_code') => {
    const d = new Date();
    const dateStr = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    for (let i = 0; i < 10; i++) {
        const code = `${prefix}-${dateStr}-${crypto.randomInt(1000, 10000)}`;
        const [rows] = await connection.query(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`, [code]);
        if (rows.length === 0) return code;
    }
    throw new Error('Không tạo được mã phiếu, vui lòng thử lại');
};
const ensureUnsignedJigForStation = async (connection, stationId) => {
    const [rows] = await connection.query('SELECT id FROM jigs WHERE station_id = ? AND name = ? LIMIT 1', [stationId, UNSIGNED_JIG_NAME]);
    if (rows.length === 0) {
        await connection.query('INSERT INTO jigs (name, station_id, ip_address, gmes_name) VALUES (?, ?, ?, ?)', [UNSIGNED_JIG_NAME, stationId, '', '']);
    }
};

const ensureUnsignedStationForLine = async (connection, lineId) => {
    const [rows] = await connection.query('SELECT id FROM stations WHERE line_id = ? AND name = ? LIMIT 1', [lineId, UNSIGNED_STATION_NAME]);
    let stationId;
    if (rows.length === 0) {
        const [result] = await connection.query('INSERT INTO stations (name, line_id) VALUES (?, ?)', [UNSIGNED_STATION_NAME, lineId]);
        stationId = result.insertId;
    } else {
        stationId = rows[0].id;
    }
    await ensureUnsignedJigForStation(connection, stationId);
    return stationId;
};
// Middleware bảo mật mới dùng JWT
// Thẻ <img> không gửi được header Authorization, nên token còn được lưu trong cookie httpOnly
const AUTH_COOKIE = 'pms_token';
const readCookie = (req, name) => {
    for (const part of (req.headers.cookie || '').split(';')) {
        const [k, ...v] = part.trim().split('=');
        if (k === name) return decodeURIComponent(v.join('='));
    }
    return null;
};
const setAuthCookie = (res, token) => res.cookie(AUTH_COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });

const authMiddleware = async (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1] || readCookie(req, AUTH_COOKIE);
    if (!token) return res.status(401).json({ error: 'Truy cập bị từ chối' });

    try {
        const verified = jwt.verify(token, SECRET_KEY);
        req.user = verified;
        next();
    } catch (err) {
        console.error(`[AUTH] Lỗi xác thực:`, err.name, err.message);
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Token đã hết hạn, vui lòng đăng nhập lại' });
        }
        res.status(401).json({ error: 'Phiên làm việc không hợp lệ hoặc đã hết hạn' });
    }
};

const adminOnly = (req, res, next) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Quyền Admin mới được thực hiện' });
    }
    next();
};

const adminAuth = [authMiddleware, adminOnly]; // Tương thích với các route cũ

// Lỗi SQL/hệ thống: ghi log, trả thông báo chung để không lộ cấu trúc DB.
// Lỗi nghiệp vụ (throw new Error('...') trong code) giữ nguyên thông báo cho người dùng.
const sendError = (res, e, status = 500) => {
    if (e.sqlState || String(e.code || '').startsWith('ER_')) {
        console.error('[DB]', e.code, e.message);
        if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Dữ liệu bị trùng (mã hoặc tên đã tồn tại)' });
        if (e.code === 'ER_ROW_IS_REFERENCED_2') return res.status(409).json({ error: 'Không thể xóa vì dữ liệu đang được sử dụng ở nơi khác' });
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại hoặc báo quản trị viên' });
    }
    res.status(status).json({ error: e.message });
};

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

// Chống dò mật khẩu: sau 5 lần sai liên tiếp (cùng IP + username) khóa đăng nhập 15 phút.
// shortcut: lưu trong RAM của 1 process - restart server là reset; đủ cho 1 server nội bộ.
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFails = new Map(); // key -> { count, until }
const loginKey = (req, username) => `${req.ip}|${String(username || '').toLowerCase()}`;
const recordLoginFail = (key) => {
    const now = Date.now();
    if (loginFails.size > 10000) {
        for (const [k, v] of loginFails) if (v.until < now) loginFails.delete(k);
    }
    const entry = loginFails.get(key) || { count: 0, until: 0 };
    entry.count += 1;
    if (entry.count >= LOGIN_MAX_FAILS) {
        entry.until = now + LOGIN_LOCK_MS;
        entry.count = 0;
    }
    loginFails.set(key, entry);
};

// --- API AUTH ---
app.post('/api/auth/register', async (req, res) => {
    const { username, password, full_name, employee_id, position, department } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        await pool.query(
            'INSERT INTO users (username, password, full_name, employee_id, position, department, role, status) VALUES (?, ?, ?, ?, ?, ?, "user", "pending")',
            [username, hashedPassword, full_name, employee_id || '', position || '', department || '']
        );
        res.json({ message: 'Đăng ký thành công, vui lòng chờ Admin phê duyệt.' });
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;
    console.log(`[AUTH] Thử đăng nhập: ${username}`);
    const key = loginKey(req, username);
    const lockedUntil = loginFails.get(key)?.until || 0;
    if (lockedUntil > Date.now()) {
        const minutes = Math.ceil((lockedUntil - Date.now()) / 60000);
        return res.status(429).json({ error: `Sai mật khẩu quá nhiều lần. Vui lòng thử lại sau ${minutes} phút.` });
    }
    try {
        const [users] = await pool.query('SELECT * FROM users WHERE username = ?', [username]);
        const user = users[0];
        // Cùng một thông báo cho "không có user" và "sai mật khẩu" để không lộ username nào tồn tại
        const validPass = user ? await bcrypt.compare(password || '', user.password) : false;
        if (!validPass) {
            recordLoginFail(key);
            console.log(`[AUTH] Thất bại: sai tài khoản hoặc mật khẩu (${username})`);
            return res.status(401).json({ error: 'Sai tài khoản hoặc mật khẩu' });
        }
        loginFails.delete(key);

        if (user.status !== 'approved') {
            console.log(`[AUTH] Thất bại: Tài khoản chưa được duyệt`);
            return res.status(403).json({ error: 'Tài khoản đang chờ duyệt hoặc đã bị khóa' });
        }

        const token = jwt.sign({ id: user.id, username: user.username, role: user.role, employee_id: user.employee_id, position: user.position, department: user.department, full_name: user.full_name }, SECRET_KEY, { expiresIn: '1d' });
        setAuthCookie(res, token);
        res.json({ token, user: { id: user.id, username: user.username, role: user.role, full_name: user.full_name, employee_id: user.employee_id, position: user.position, department: user.department } });
    } catch (e) {
        console.error(`[AUTH] Lỗi hệ thống:`, e.message);
        sendError(res, e);
    }
});

app.post('/api/auth/logout', (req, res) => {
    res.clearCookie(AUTH_COOKIE, { path: '/' });
    res.json({ message: 'OK' });
});

// Mọi API khai báo bên dưới đều yêu cầu đăng nhập (chỉ register/login/logout ở trên là công khai)
app.use('/api', authMiddleware);

// Ảnh upload (thiết bị, biên bản, giấy ra cổng) chỉ xem được khi đã đăng nhập
app.use('/uploads', authMiddleware, express.static(path.join(__dirname, 'uploads')));

// Người dùng đã đăng nhập từ trước (chỉ có token trong localStorage): cấp cookie để xem được ảnh
app.post('/api/auth/session', (req, res) => {
    setAuthCookie(res, req.headers['authorization']?.split(' ')[1] || readCookie(req, AUTH_COOKIE));
    res.json({ ok: true });
});

app.get('/api/admin/users', adminAuth, async (req, res) => {
    try {
        const [users] = await pool.query('SELECT id, username, full_name, role, status, created_at FROM users');
        res.json(users);
    } catch (e) { sendError(res, e); }
});

app.put('/api/admin/users/:id/approve', adminAuth, async (req, res) => {
    try {
        await pool.query('UPDATE users SET status = "approved" WHERE id = ?', [req.params.id]);
        res.json({ message: 'Người dùng đã được phê duyệt' });
    } catch (e) { sendError(res, e); }
});

app.put('/api/admin/users/:id/role', adminAuth, async (req, res) => {
    const { role } = req.body;
    try {
        await pool.query('UPDATE users SET role = ? WHERE id = ?', [role, req.params.id]);
        res.json({ message: 'Cập nhật vai trò thành công' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/admin/users/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM users WHERE id = ?', [req.params.id]);
        res.json({ message: 'Xóa người dùng thành công' });
    } catch (e) { sendError(res, e); }
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
    res.json(req.user);
});

app.post('/api/auth/change-password', authMiddleware, async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const userId = req.user.id;
    try {
        const [users] = await pool.query('SELECT password FROM users WHERE id = ?', [userId]);
        if (users.length === 0) return res.status(404).json({ error: 'User not found' });

        const validPass = await bcrypt.compare(currentPassword, users[0].password);
        if (!validPass) return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng' });

        const hashedNewPassword = await bcrypt.hash(newPassword, 10);
        await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashedNewPassword, userId]);
        res.json({ message: 'Mật khẩu đã được thay đổi thành công' });
    } catch (e) {
        sendError(res, e);
    }
});

// --- API UPLOAD ---
app.post('/api/upload', authMiddleware, upload.single('image'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }
        res.json({ url: await saveImage(req.file.buffer) });
    } catch (e) {
        console.error('Upload Error:', e);
        sendError(res, e);
    }
});

// --- API LOGIC ---

// --- API CONTACTS ---
app.get('/api/contacts', authMiddleware, async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM contacts ORDER BY name ASC');
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.post('/api/contacts', authMiddleware, async (req, res) => {
    const { name, position, department, company } = req.body;
    console.log(`[CONTACTS] Thử lưu: ${name} (${company || 'No Company'})`);
    try {
        const [existing] = await pool.query('SELECT id FROM contacts WHERE name = ? AND (company = ? OR (? = \'\' AND company IS NULL))', [name, company || '', company || '']);
        if (existing.length > 0) {
            console.log(`[CONTACTS] Update ID: ${existing[0].id}`);
            await pool.query('UPDATE contacts SET position = ?, department = ?, company = ? WHERE id = ?', [position || '', department || '', company || '', existing[0].id]);
            return res.json({ id: existing[0].id, message: 'Contact updated' });
        }

        const [result] = await pool.query(
            'INSERT INTO contacts (name, position, department, company) VALUES (?, ?, ?, ?)',
            [name, position || '', department || '', company || '']
        );
        console.log(`[CONTACTS] Insert thành công: ${result.insertId}`);
        res.json({ id: result.insertId, message: 'Contact added' });
    } catch (e) {
        console.error(`[CONTACTS] Lỗi:`, e.message);
        sendError(res, e);
    }
});

// 1. Lọc & Lấy Location
app.get('/api/locations/lines', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM `lines`');
    res.json(rows);
});

app.get('/api/locations/stations', async (req, res) => {
    const [rows] = await pool.query('SELECT s.*, l.name as line_name FROM stations s JOIN `lines` l ON s.line_id = l.id');
    res.json(rows);
});

app.get('/api/locations/stations/:lineId', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM stations WHERE line_id = ?', [req.params.lineId]);
    res.json(rows);
});

app.get('/api/locations/jigs', async (req, res) => {
    const [rows] = await pool.query(`
        SELECT j.*, s.name as station_name, l.name as line_name 
        FROM jigs j 
        JOIN stations s ON j.station_id = s.id 
        JOIN \`lines\` l ON s.line_id = l.id
    `);
    res.json(rows);
});

app.get('/api/locations/jigs/:stationId', async (req, res) => {
    const [rows] = await pool.query('SELECT * FROM jigs WHERE station_id = ?', [req.params.stationId]);
    res.json(rows);
});

// 2. CRUD cho Lines (Admin only)
app.post('/api/locations/lines', adminAuth, async (req, res) => {
    const { name } = req.body;
    console.log(`[LINES] Thử thêm: ${name}`);
    try {
        const [result] = await pool.query('INSERT INTO `lines` (name) VALUES (?)', [name]);
        await ensureUnsignedStationForLine(pool, result.insertId);
        res.json({ id: result.insertId, message: 'Line added' });
    } catch (e) {
        console.error(`[LINES] Lỗi thêm:`, e.message);
        sendError(res, e);
    }
});

app.put('/api/locations/lines/:id', adminAuth, async (req, res) => {
    const { name } = req.body;
    try {
        await pool.query('UPDATE `lines` SET name = ? WHERE id = ?', [name, req.params.id]);
        res.json({ message: 'Line updated' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/locations/lines/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM `lines` WHERE id = ?', [req.params.id]);
        res.json({ message: 'Line deleted' });
    } catch (e) { sendError(res, e); }
});

// 3. CRUD cho Stations (Admin only)
app.post('/api/locations/stations', adminAuth, async (req, res) => {
    const { name, line_id } = req.body;
    console.log(`[STATIONS] Thử thêm: ${name} vào Line: ${line_id}`);
    try {
        const [result] = await pool.query('INSERT INTO stations (name, line_id) VALUES (?, ?)', [name, line_id]);
        await ensureUnsignedJigForStation(pool, result.insertId);
        res.json({ id: result.insertId, message: 'Station added' });
    } catch (e) {
        console.error(`[STATIONS] Lỗi thêm:`, e.message);
        sendError(res, e);
    }
});

app.put('/api/locations/stations/:id', adminAuth, async (req, res) => {
    const { name, line_id } = req.body;
    try {
        await pool.query('UPDATE stations SET name = ?, line_id = ? WHERE id = ?', [name, line_id, req.params.id]);
        res.json({ message: 'Station updated' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/locations/stations/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM stations WHERE id = ?', [req.params.id]);
        res.json({ message: 'Station deleted' });
    } catch (e) { sendError(res, e); }
});

// 4. CRUD cho Jigs (Admin only)
app.post('/api/locations/jigs', adminAuth, async (req, res) => {
    const { name, station_id, ip_address, gmes_name } = req.body;
    console.log(`[JIGS] Thử thêm: ${name} vào Station: ${station_id}`);
    try {
        const [result] = await pool.query('INSERT INTO jigs (name, station_id, ip_address, gmes_name) VALUES (?, ?, ?, ?)', [name, station_id, ip_address || '', gmes_name || '']);
        res.json({ id: result.insertId, message: 'Jig added' });
    } catch (e) {
        console.error(`[JIGS] Lỗi thêm:`, e.message);
        sendError(res, e);
    }
});

app.put('/api/locations/jigs/:id', adminAuth, async (req, res) => {
    const { name, station_id, ip_address, gmes_name } = req.body;
    try {
        await pool.query('UPDATE jigs SET name = ?, station_id = ?, ip_address = ?, gmes_name = ? WHERE id = ?', [name, station_id, ip_address || '', gmes_name || '', req.params.id]);
        res.json({ message: 'Jig updated' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/locations/jigs/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM jigs WHERE id = ?', [req.params.id]);
        res.json({ message: 'Jig deleted' });
    } catch (e) { sendError(res, e); }
});

// 4.5. Quản lý Danh mục (New)
app.get('/api/categories', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM categories ORDER BY name ASC');
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.post('/api/categories', adminAuth, async (req, res) => {
    const { name, description } = req.body;
    try {
        const [result] = await pool.query('INSERT INTO categories (name, description) VALUES (?, ?)', [name, description]);
        res.json({ id: result.insertId, name });
    } catch (e) { sendError(res, e); }
});

app.put('/api/categories/:id', adminAuth, async (req, res) => {
    const { name, description } = req.body;
    try {
        await pool.query('UPDATE categories SET name = ?, description = ? WHERE id = ?', [name, description, req.params.id]);
        res.json({ message: 'Category updated' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/categories/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM categories WHERE id = ?', [req.params.id]);
        res.json({ message: 'Category deleted' });
    } catch (e) { sendError(res, e); }
});

// 5. Quản lý Thiết bị
app.get('/api/equipment', async (req, res) => {
    const [rows] = await pool.query(`
        SELECT e.*, j.name as jig_name, s.name as station_name, l.name as line_name, c.name as category_name,
               s.line_id as line_id, j.station_id as station_id
        FROM equipment e 
        LEFT JOIN jigs j ON e.jig_id = j.id 
        LEFT JOIN stations s ON j.station_id = s.id 
        LEFT JOIN \`lines\` l ON s.line_id = l.id 
        LEFT JOIN categories c ON e.category_id = c.id
        ORDER BY e.created_at DESC
    `);
    res.json(rows);
});

app.post('/api/equipment', async (req, res) => {
    let { code, name, part_no, serial_no, asset_type, category, category_id, owner_company, status, jig_id, is_calibrated, expiry_date, last_calibration, image_url, is_bulk, current_quantity, unit, min_stock } = req.body;

    if (!code || code.trim() === '') {
        code = 'EQ-' + Date.now().toString().slice(-5);
    }
    const final_jig_id = (jig_id === '' || jig_id === 0) ? null : jig_id;
    const final_expiry = (expiry_date === '' || expiry_date === null) ? null : expiry_date;
    const final_last_cal = (last_calibration === '' || last_calibration === null) ? null : last_calibration;

    try {
        const cleanPN = (part_no || '').trim();
        const cleanSN = (serial_no || '').trim();

        if (cleanPN && cleanSN) {
            const [existing] = await pool.query(
                'SELECT * FROM equipment WHERE TRIM(part_no) = ? AND TRIM(serial_no) = ?',
                [cleanPN, cleanSN]
            );
            if (existing.length > 0) {
                return res.status(409).json({
                    error: 'Thiết bị đã tồn tại (Duplicate PN/SN)',
                    existing: existing[0]
                });
            }
        }

        const [result] = await pool.query(
            'INSERT INTO equipment (code, name, part_no, serial_no, asset_type, category, category_id, owner_company, status, is_at_hse, jig_id, is_calibrated, expiry_date, last_calibration, image_url, is_bulk, current_quantity, unit, min_stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [code, name, part_no, serial_no, asset_type, category || '', category_id || null, owner_company || '', status || 'OK', 1, final_jig_id, is_calibrated || false, final_expiry, final_last_cal, image_url || '', is_bulk || false, current_quantity || 1.0, unit || 'ea', min_stock || 0.0]
        );
        res.json({ id: result.insertId, code: code });
    } catch (e) { sendError(res, e); }
});

app.put('/api/equipment/:id', async (req, res) => {
    let { code, name, part_no, serial_no, asset_type, category, category_id, owner_company, status, jig_id, is_calibrated, expiry_date, last_calibration, image_url, is_bulk, current_quantity, unit, min_stock } = req.body;

    const final_jig_id = (jig_id === '' || jig_id === 0) ? null : jig_id;
    const final_expiry = (expiry_date === '' || expiry_date === null) ? null : expiry_date;
    const final_last_cal = (last_calibration === '' || last_calibration === null) ? null : last_calibration;

    try {
        await pool.query(
            'UPDATE equipment SET code = ?, name = ?, part_no = ?, serial_no = ?, asset_type = ?, category = ?, category_id = ?, owner_company = ?, status = ?, jig_id = ?, is_calibrated = ?, expiry_date = ?, last_calibration = ?, image_url = ?, is_bulk = ?, current_quantity = ?, unit = ?, min_stock = ? WHERE id = ?',
            [code, name, part_no, serial_no, asset_type, category, category_id || null, owner_company, status, final_jig_id, is_calibrated || false, final_expiry, final_last_cal, image_url, is_bulk, current_quantity, unit, min_stock, req.params.id]
        );
        res.json({ message: 'Equipment updated' });
    } catch (e) { sendError(res, e); }
});

// Gán vị trí cho nhiều thiết bị một lần (quét tại line).
// Chọn tới đâu gán tới đó: có jig thì dùng jig; chỉ có trạm thì dùng jig ẩn của trạm; chỉ có line thì dùng trạm/jig ẩn của line.
app.post('/api/equipment/assign-location', async (req, res) => {
    const { line_id, station_id, jig_id, equipment_ids } = req.body || {};
    const ids = [...new Set((Array.isArray(equipment_ids) ? equipment_ids : []).map(Number).filter(Number.isInteger))];
    if (ids.length === 0) return res.status(400).json({ error: 'Chưa có thiết bị nào trong danh sách' });
    if (!line_id && !station_id && !jig_id) return res.status(400).json({ error: 'Chưa chọn vị trí' });

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        // Thiết bị đang ở ngoài HSE (đã xuất) thì không thể đang nằm trên line
        const [found] = await connection.query('SELECT id, code, is_at_hse FROM equipment WHERE id IN (?) FOR UPDATE', [ids]);
        if (found.length !== ids.length) throw Object.assign(new Error('Có thiết bị không tồn tại'), { status: 400 });
        const outside = found.filter(e => !e.is_at_hse).map(e => e.code);
        if (outside.length) throw Object.assign(new Error(`Thiết bị không ở HSE (đã xuất): ${outside.join(', ')}`), { status: 400 });
        let targetJigId;
        if (jig_id) {
            const [rows] = await connection.query('SELECT id FROM jigs WHERE id = ?', [jig_id]);
            if (!rows.length) throw Object.assign(new Error('Jig không tồn tại'), { status: 400 });
            targetJigId = rows[0].id;
        } else {
            let stationId = station_id;
            if (stationId) {
                const [rows] = await connection.query('SELECT id FROM stations WHERE id = ?', [stationId]);
                if (!rows.length) throw Object.assign(new Error('Trạm không tồn tại'), { status: 400 });
            } else {
                const [rows] = await connection.query('SELECT id FROM `lines` WHERE id = ?', [line_id]);
                if (!rows.length) throw Object.assign(new Error('Line không tồn tại'), { status: 400 });
                stationId = await ensureUnsignedStationForLine(connection, line_id);
            }
            await ensureUnsignedJigForStation(connection, stationId);
            const [rows] = await connection.query('SELECT id FROM jigs WHERE station_id = ? AND name = ? LIMIT 1', [stationId, UNSIGNED_JIG_NAME]);
            targetJigId = rows[0].id;
        }
        const [result] = await connection.query('UPDATE equipment SET jig_id = ? WHERE id IN (?)', [targetJigId, ids]);
        await connection.commit();
        res.json({ updated: result.affectedRows, jig_id: targetJigId });
    } catch (e) {
        await connection.rollback();
        if (e.status === 400) return res.status(400).json({ error: e.message });
        sendError(res, e);
    } finally {
        connection.release();
    }
});

// 5.1 Quản lý Spare Parts (Mới)
app.get('/api/spare-parts', async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT sp.*, c.name as category_name
            FROM spare_parts sp
            LEFT JOIN categories c ON sp.category_id = c.id
            ORDER BY sp.created_at DESC
        `);
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.post('/api/spare-parts', async (req, res) => {
    let { code, name, part_no, specification, category_id, unit, current_quantity, min_stock, owner_company, image_url, status } = req.body;

    if (!code || code.trim() === '') {
        const dateStr = Date.now().toString().slice(-6);
        code = 'SP-' + dateStr;
    }

    try {
        const [result] = await pool.query(
            'INSERT INTO spare_parts (code, name, part_no, specification, category_id, unit, current_quantity, min_stock, owner_company, image_url, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [code, name, part_no, specification || '', category_id || null, unit || 'ea', parseFloat(current_quantity) || 0, parseFloat(min_stock) || 0, owner_company || 'HSE', image_url || '', status || 'OK']
        );
        res.json({ id: result.insertId, code: code });
    } catch (e) { sendError(res, e); }
});

app.put('/api/spare-parts/:id', async (req, res) => {
    let { code, name, part_no, specification, category_id, unit, current_quantity, min_stock, owner_company, image_url, status } = req.body;
    try {
        await pool.query(
            'UPDATE spare_parts SET code = ?, name = ?, part_no = ?, specification = ?, category_id = ?, unit = ?, current_quantity = ?, min_stock = ?, owner_company = ?, image_url = ?, status = ? WHERE id = ?',
            [code, name, part_no, specification, category_id || null, unit, current_quantity, min_stock, owner_company, image_url, status, req.params.id]
        );
        res.json({ message: 'Spare Part updated' });
    } catch (e) { sendError(res, e); }
});

app.delete('/api/spare-parts/:id', adminAuth, async (req, res) => {
    try {
        await pool.query('DELETE FROM spare_parts WHERE id = ?', [req.params.id]);
        res.json({ message: 'Spare Part deleted' });
    } catch (e) { sendError(res, e); }
});

app.get('/api/calibrations/history/all', authMiddleware, async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT c.*, e.code as equipment_code, e.name as equipment_name, e.serial_no, e.part_no
            FROM calibrations c
            JOIN equipment e ON c.equipment_id = e.id
            ORDER BY c.calibration_date DESC
        `);
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.get('/api/calibrations/in-progress', async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT e.*, j.name as jig_name, s.name as station_name, l.name as line_name, c.name as category_name,
                   s.line_id as line_id, j.station_id as station_id,
                   t.transaction_date as calibration_sent_date,
                   t.batch_code as calibration_batch_code,
                   t.receiver_name as calibration_receiver_name,
                   t.receiver_company as calibration_receiver_company,
                   t.purpose as calibration_purpose
            FROM equipment e
            INNER JOIN transactions t ON t.equipment_id = e.id
            LEFT JOIN jigs j ON e.jig_id = j.id
            LEFT JOIN stations s ON j.station_id = s.id
            LEFT JOIN \`lines\` l ON s.line_id = l.id
            LEFT JOIN categories c ON e.category_id = c.id
            WHERE e.is_calibrated = 1
              AND e.is_at_hse = 0
              AND COALESCE(e.status, 'OK') <> 'NG'
              AND t.type = 'Export'
              AND (
                  LOWER(COALESCE(t.purpose, '')) LIKE '%calibration%'
                  OR LOWER(COALESCE(t.purpose, '')) LIKE '%calib%'
                  OR LOWER(COALESCE(t.purpose, '')) LIKE '%hieu chuan%'
                  OR LOWER(COALESCE(t.purpose, '')) LIKE '%hiệu chuẩn%'
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM transactions t2
                  WHERE t2.equipment_id = e.id
                    AND (
                        t2.transaction_date > t.transaction_date
                        OR (t2.transaction_date = t.transaction_date AND t2.id > t.id)
                    )
              )
            ORDER BY t.transaction_date DESC
        `);
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.get('/api/calibrations/:equipmentId', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM calibrations WHERE equipment_id = ? ORDER BY calibration_date DESC', [req.params.equipmentId]);
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

app.post('/api/calibrations', async (req, res) => {
    const { equipment_id, calibration_date, result, technician, certificate_number, notes, next_due_date } = req.body;
    try {
        await pool.query(
            'INSERT INTO calibrations (equipment_id, calibration_date, result, technician, certificate_number, notes, next_due_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [equipment_id, calibration_date, result, technician, certificate_number, notes, next_due_date]
        );
        // Cập nhật ngày hiệu chuẩn và trạng thái trong bảng equipment
        // Lưu ý: bảng equipment dùng expiry_date thay vì next_due_date
        await pool.query(
            'UPDATE equipment SET last_calibration = ?, expiry_date = ?, status = ? WHERE id = ?',
            [calibration_date, next_due_date, result === 'Passed' ? 'OK' : 'NG', equipment_id]
        );
        res.json({ message: 'Lưu lịch sử hiệu chuẩn thành công' });
    } catch (e) { sendError(res, e); }
});

app.post('/api/calibrations/bulk', async (req, res) => {
    const { equipment_ids, calibration_date, result, technician, certificate_number, notes, next_due_date } = req.body;
    if (!Array.isArray(equipment_ids) || equipment_ids.length === 0) {
        return res.status(400).json({ error: 'Danh sách thiết bị không hợp lệ' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        for (const id of equipment_ids) {
            await connection.query(
                'INSERT INTO calibrations (equipment_id, calibration_date, result, technician, certificate_number, notes, next_due_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [id, calibration_date, result, technician, certificate_number, notes, next_due_date]
            );
            // Cập nhật ngày hiệu chuẩn và trạng thái trong bảng equipment
            await connection.query(
                'UPDATE equipment SET last_calibration = ?, expiry_date = ?, status = ? WHERE id = ?',
                [calibration_date, next_due_date, result === 'Passed' ? 'OK' : 'NG', id]
            );
        }

        await connection.commit();
        res.json({ message: `Đã cập nhật thành công ${equipment_ids.length} thiết bị` });
    } catch (e) {
        await connection.rollback();
        sendError(res, e);
    } finally {
        connection.release();
    }
});

app.delete('/api/equipment/:id', adminOnly, async (req, res) => {
    const id = req.params.id;
    try {
        // DB xóa dây chuyền (ON DELETE CASCADE) lịch sử theo thiết bị, nên chặn xóa khi đã có lịch sử
        const [[used]] = await pool.query(
            `SELECT (SELECT COUNT(*) FROM transactions WHERE equipment_id = ?)
                  + (SELECT COUNT(*) FROM calibrations WHERE equipment_id = ?)
                  + (SELECT COUNT(*) FROM maintenance_logs WHERE equipment_id = ?) AS n`,
            [id, id, id]
        );
        if (used.n > 0) {
            return res.status(409).json({ error: `Thiết bị đã có ${used.n} lịch sử (giao dịch/hiệu chuẩn/bảo trì) nên không thể xóa. Hãy đổi trạng thái thay vì xóa.` });
        }
        await pool.query('DELETE FROM equipment WHERE id = ?', [id]);
        res.json({ message: 'Equipment deleted' });
    } catch (e) { sendError(res, e); }
});

app.get('/api/equipment/code/:code', async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT e.*, j.name as jig_name, s.name as station_name, l.name as line_name 
            FROM equipment e 
            LEFT JOIN jigs j ON e.jig_id = j.id 
            LEFT JOIN stations s ON j.station_id = s.id 
            LEFT JOIN \`lines\` l ON s.line_id = l.id 
            WHERE e.code = ? OR e.serial_no = ? OR e.part_no = ? OR e.name LIKE ?
        `, [req.params.code, req.params.code, req.params.code, `%${req.params.code}%`]);
        if (rows.length === 0) return res.status(404).json({ error: 'Không tìm thấy thiết bị' });
        res.json(rows); // Return Array for Multiple Matches!
    } catch (e) {
        sendError(res, e);
    }
});

// 6. Transactions
app.get('/api/transactions', async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT t.*,
                   COALESCE(e.name, sp.name) as equipment_name,
                   COALESCE(e.code, sp.code) as equipment_code,
                   e.serial_no,
                   COALESCE(e.part_no, sp.part_no) as part_no,
                   COALESCE(e.image_url, sp.image_url) as image_url,
                   COALESCE(e.status, sp.status) as equipment_status
            FROM transactions t
            LEFT JOIN equipment e ON t.equipment_id = e.id
            LEFT JOIN spare_parts sp ON t.spare_part_id = sp.id
            ORDER BY t.transaction_date DESC
        `);

        // Lấy tất cả minh chứng
        const [evidence] = await pool.query(`
            SELECT ev.*, u.full_name as uploader_name 
            FROM transaction_evidence ev
            LEFT JOIN users u ON ev.uploaded_by = u.id
        `);

        // Gắn minh chứng vào transactions theo batch_code
        const evidenceByBatch = new Map();
        for (const ev of evidence) {
            if (!evidenceByBatch.has(ev.batch_code)) evidenceByBatch.set(ev.batch_code, []);
            evidenceByBatch.get(ev.batch_code).push(ev);
        }

        const logsWithEvidence = rows.map(log => {
            const batchEvidence = [...(evidenceByBatch.get(log.batch_code) || [])];
            
            // Hỗ trợ dữ liệu cũ (Legacy support)
            if (batchEvidence.length === 0) {
                if (log.evidence_delivery_url) {
                    batchEvidence.push({
                        url: log.evidence_delivery_url,
                        evidence_type: 'delivery',
                        uploader_name: 'Hệ thống (Cũ)',
                        uploaded_at: log.transaction_date
                    });
                }
                if (log.evidence_gatepass_url) {
                    batchEvidence.push({
                        url: log.evidence_gatepass_url,
                        evidence_type: 'gatepass',
                        uploader_name: 'Hệ thống (Cũ)',
                        uploaded_at: log.transaction_date
                    });
                }
            }

            return {
                ...log,
                evidence_files: batchEvidence
            };
        });

        res.json(logsWithEvidence);
    } catch (e) {
        sendError(res, e);
    }
});

// Cập nhật ngày ra cổng/ngày thực hiện cho batch
app.put('/api/transactions/batch/:batch_code/gate_exit_date', async (req, res) => {
    const { batch_code } = req.params;
    const { date } = req.body;
    try {
        await pool.query('UPDATE transactions SET gate_exit_date = ? WHERE batch_code = ?', [date, batch_code]);
        res.json({ message: 'Cập nhật ngày thành công' });
    } catch (e) {
        sendError(res, e);
    }
});

// Chỉnh sửa API POST: Nhận mảng thiết bị và validate logic
// Tạo một phiếu Nhập/Xuất/Hủy trong transaction đang mở; trả về mã phiếu. Lỗi nghiệp vụ thì throw.
// Dùng cho trang Nhập/Xuất và cho phần thiết bị trong phiếu gửi sửa chữa.
const createTransactionBatch = async (connection, body) => {
    // batch information
    const { type, person_in_charge, department, notes, related_person, purpose, sender_name, sender_position, sender_department, sender_company, receiver_name, receiver_position, receiver_department, receiver_company, items } = body;

    // items is array of { id, quantity, is_bulk, item_type, unit, scrap_weight, scrap_unit, last_calibration, expiry_date }
    const equipList = Array.isArray(items) ? items : body.equipment_ids?.map(id => ({ id, quantity: 1, item_type: 'equipment' }));

    if (!equipList || equipList.length === 0) {
        throw badRequest('Vui lòng cung cấp danh sách thiết bị cần xử lý');
    }

    const isInternal = body.is_internal || false;

    const prefix = isInternal ? 'INT' : (type === 'Import' ? 'IMP' : (type === 'Scrap' ? 'SCR' : 'EXP'));

    const batch_code = await makeBatchCode(connection, prefix);

    for (let item of equipList) {
        const item_id = item.id;
        const transactQty = parseFloat(item.quantity) || parseFloat(body.quantity) || 1;
        const itemType = item.item_type || 'equipment';

        if (itemType === 'spare_part') {
            const [spRows] = await connection.query('SELECT current_quantity, unit FROM spare_parts WHERE id = ? FOR UPDATE', [item_id]);
            if (spRows.length === 0) throw new Error(`Linh kiện ID ${item_id} không tồn tại`);

            const spInfo = spRows[0];
            if ((type === 'Export' || type === 'Scrap') && spInfo.current_quantity < transactQty) {
                throw new Error(`Linh kiện ID ${item_id} dư không đủ. Có: ${spInfo.current_quantity}, Cần: ${transactQty}`);
            }

            const quantityDirection = (type === 'Export' || type === 'Scrap') ? -1 : 1;
            await connection.query(
                'UPDATE spare_parts SET current_quantity = current_quantity + (? * ?) WHERE id = ?',
                [quantityDirection, transactQty, item_id]
            );

            await connection.query(
                'INSERT INTO transactions (spare_part_id, type, quantity, unit, person_in_charge, department, notes, related_person, batch_code, purpose, sender_name, sender_position, sender_department, sender_company, receiver_name, receiver_position, receiver_department, receiver_company, scrap_weight, scrap_unit, is_internal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [item_id, type, transactQty, item.unit || spInfo.unit || 'ea', person_in_charge || '', department || '', notes || '', related_person || '', batch_code, purpose || '',
                    sender_name || '', sender_position || '', sender_department || '', sender_company || '',
                    receiver_name || '', receiver_position || '', receiver_department || '', receiver_company || '',
                    item.scrap_weight || 0, item.scrap_unit || 'kg', isInternal]
            );
        } else {
            const [eqRows] = await connection.query('SELECT status, is_at_hse, current_quantity, unit, is_bulk FROM equipment WHERE id = ? FOR UPDATE', [item_id]);
            if (eqRows.length === 0) throw new Error(`Thiết bị có ID ${item_id} không tồn tại`);

            const eqInfo = eqRows[0];

            if (eqInfo.is_bulk) {
                if ((type === 'Export' || type === 'Scrap') && eqInfo.current_quantity < transactQty) {
                    throw new Error(`Thiết bị (Bulk) ID ${item_id} dư không đủ. Có: ${eqInfo.current_quantity}, Cần: ${transactQty}`);
                }
                const quantityDirection = (type === 'Export' || type === 'Scrap') ? -1 : 1;
                await connection.query(
                    'UPDATE equipment SET current_quantity = current_quantity + (? * ?) WHERE id = ?',
                    [quantityDirection, transactQty, item_id]
                );
            } else {
                if (type === 'Export' && !isInternal && eqInfo.is_at_hse === 0) {
                    throw new Error(`Lỗi: Thiết bị ID ${item_id} đang ở ngoài (Outside), không thể xuất thêm`);
                }
                if (type === 'Import' && eqInfo.is_at_hse === 1) {
                    throw new Error(`Lỗi: Thiết bị ID ${item_id} đang trong kho (HSE), không thể nhập thêm`);
                }

                if (!isInternal) {
                    // Xuất và hủy (Scrap) đều làm thiết bị rời kho HSE
                    const newAtHse = type === 'Import' ? 1 : 0;
                    await connection.query('UPDATE equipment SET is_at_hse = ? WHERE id = ?', [newAtHse, item_id]);
                }
            }

            if (type === 'Import' && item.last_calibration && item.expiry_date) {
                await connection.query('UPDATE equipment SET last_calibration = ?, expiry_date = ? WHERE id = ?', [item.last_calibration, item.expiry_date, item_id]);
                await connection.query(
                    'INSERT INTO calibrations (equipment_id, calibration_date, result, technician, notes, next_due_date) VALUES (?, ?, ?, ?, ?, ?)',
                    [item_id, item.last_calibration, 'Passed', person_in_charge || '', 'Cập nhật tự động khi nhập kho', item.expiry_date]
                );
            }

            await connection.query(
                'INSERT INTO transactions (equipment_id, type, quantity, unit, person_in_charge, department, notes, related_person, batch_code, purpose, sender_name, sender_position, sender_department, sender_company, receiver_name, receiver_position, receiver_department, receiver_company, scrap_weight, scrap_unit, is_internal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [item_id, type, transactQty, item.unit || eqInfo.unit || 'ea', person_in_charge || '', department || '', notes || '', related_person || '', batch_code, purpose || '',
                    sender_name || '', sender_position || '', sender_department || '', sender_company || '',
                    receiver_name || '', receiver_position || '', receiver_department || '', receiver_company || '',
                    item.scrap_weight || 0, item.scrap_unit || 'kg', isInternal]
            );
        }
    }
    return batch_code;
};

app.post('/api/transactions', async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const batch_code = await createTransactionBatch(connection, req.body);
        await connection.commit();
        res.json({ message: 'Lưu phiếu giao dịch thành công!', batch_code });
    } catch (e) {
        await connection.rollback();
        sendError(res, e, e.status || 500);
    } finally {
        connection.release();
    }
});

app.get('/api/lookup/code/:code', async (req, res) => {
    const { code } = req.params;
    const searchPattern = `%${code}%`;
    try {
        // Search equipment by multiple fields
        const [eqRows] = await pool.query(`
            SELECT *, "equipment" as item_type 
            FROM equipment 
            WHERE code = ? OR serial_no = ? OR part_no = ? OR name LIKE ?
        `, [code, code, code, searchPattern]);

        // Search spare parts by multiple fields
        const [spRows] = await pool.query(`
            SELECT *, "spare_part" as item_type 
            FROM spare_parts 
            WHERE code = ? OR part_no = ? OR name LIKE ?
        `, [code, code, searchPattern]);

        // Combine results
        let combined = [...eqRows, ...spRows];

        // Tem của một số máy (vd. DMM Keysight) in "PartNo Serial" trong cùng một mã: "34465A MY57518709"
        const text = code.trim().replace(/\s+/g, ' ');
        if (combined.length === 0 && text.includes(' ')) {
            const [partSerial] = await pool.query(`
                SELECT *, "equipment" as item_type FROM equipment
                WHERE CONCAT(TRIM(part_no), ' ', TRIM(serial_no)) = ?
            `, [text]);
            combined = partSerial;
            if (combined.length === 0) {
                const tokens = text.split(' ');
                const [byToken] = await pool.query(`
                    SELECT *, "equipment" as item_type FROM equipment
                    WHERE code IN (?) OR serial_no IN (?)
                `, [tokens, tokens]);
                combined = byToken;
            }
        }

        if (combined.length === 0) {
            return res.status(404).json({ error: 'Không tìm thấy thiết bị hoặc linh kiện nào' });
        }

        res.json(combined);
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/transactions/evidence', authMiddleware, upload.single('file'), async (req, res) => {
    const { batch_code, type } = req.body;
    const userId = req.user?.id;
    if (!req.file || !batch_code || !type) return res.status(400).json({ error: 'Missing file/batch/type' });

    try {
        const imageUrl = await saveImage(req.file.buffer, 'evidence-');

        // Chèn vào bảng transaction_evidence
        await pool.query(
            'INSERT INTO transaction_evidence (batch_code, evidence_type, url, uploaded_by) VALUES (?, ?, ?, ?)',
            [batch_code, type, imageUrl, userId]
        );

        res.json({ message: 'OK', url: imageUrl });
    } catch (e) {
        console.error('Evidence Upload Error:', e);
        sendError(res, e);
    }
});

// 7. Delete Transactions (Admin Only)
app.delete('/api/transactions/batch/:batch_code', authMiddleware, adminOnly, async (req, res) => {
    const { batch_code } = req.params;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // 1. Get all transactions in this batch
        const [transactions] = await connection.query('SELECT * FROM transactions WHERE batch_code = ?', [batch_code]);
        if (transactions.length === 0) throw new Error('Không tìm thấy mã phiếu này');

        // 2. Revert equipment or spare-part inventory for each transaction.
        for (const transaction of transactions) {
            await restoreTransactionInventory(connection, transaction);
        }

        // 3. Delete transactions
        await connection.query('DELETE FROM transactions WHERE batch_code = ?', [batch_code]);

        await connection.commit();
        res.json({ message: `Đã xóa phiếu ${batch_code} và phục hồi trạng thái thiết bị!` });
    } catch (e) {
        await connection.rollback();
        sendError(res, e);
    } finally {
        connection.release();
    }
});

app.delete('/api/transactions/:id', authMiddleware, adminOnly, async (req, res) => {
    const { id } = req.params;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // 1. Get transaction
        const [tRows] = await connection.query('SELECT * FROM transactions WHERE id = ?', [id]);
        if (tRows.length === 0) throw new Error('Không tìm thấy lịch sử này');
        const t = tRows[0];

        // 2. Revert equipment or spare-part inventory.
        await restoreTransactionInventory(connection, t);

        // 3. Delete transaction
        await connection.query('DELETE FROM transactions WHERE id = ?', [id]);

        await connection.commit();
        res.json({ message: 'Đã xóa lịch sử và phục hồi trạng thái thiết bị!' });
    } catch (e) {
        await connection.rollback();
        sendError(res, e);
    } finally {
        connection.release();
    }
});

// --- MAINTENANCE LOGS APIs ---
app.get('/api/maintenance/:equipmentId', authMiddleware, async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM maintenance_logs WHERE equipment_id = ? ORDER BY date DESC', [req.params.equipmentId]);
        res.json(rows);
    } catch (e) { sendError(res, e); }
});

// 12. API EXTRAS - Dashboard Stats & Trends
app.get('/api/stats/trends', authMiddleware, async (req, res) => {
    try {
        // Daily Transactions (Import/Export) - Last 7 days
        const [transRows] = await pool.query(`
            SELECT DATE(transaction_date) as date, 
                   SUM(CASE WHEN type='Import' THEN quantity ELSE 0 END) as imports,
                   SUM(CASE WHEN type='Export' THEN quantity ELSE 0 END) as exports
            FROM transactions 
            WHERE transaction_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            GROUP BY DATE(transaction_date)
            ORDER BY date ASC
        `);

        // Daily NGO (Maintenance Damage logs) - Last 7 days
        const [ngRows] = await pool.query(`
            SELECT date, COUNT(*) as count 
            FROM maintenance_logs 
            WHERE type = 'Damage' AND date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            GROUP BY date
            ORDER BY date ASC
        `);

        // Daily Calibrations - Last 7 days
        const [calibRows] = await pool.query(`
            SELECT calibration_date as date, COUNT(*) as count 
            FROM calibrations 
            WHERE calibration_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
            GROUP BY calibration_date 
            ORDER BY date ASC
        `);

        res.json({
            transactions: transRows,
            ngTrends: ngRows,
            calibTrends: calibRows
        });
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/maintenance', authMiddleware, async (req, res) => {
    const { equipment_id, type, date, reported_by, technician, description, result_status } = req.body;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        await connection.query(
            'INSERT INTO maintenance_logs (equipment_id, type, date, reported_by, technician, description, result_status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [equipment_id, type, date, reported_by, technician, description, result_status]
        );

        // Tự động cập nhật trạng thái thiết bị dựa trên loại log
        if (type === 'Damage') {
            await connection.query('UPDATE equipment SET status = "NG" WHERE id = ?', [equipment_id]);
        } else if (type === 'Repair' && result_status === 'OK') {
            await connection.query('UPDATE equipment SET status = "OK" WHERE id = ?', [equipment_id]);
        }

        await connection.commit();
        res.json({ message: 'Đã lưu lịch sử bảo trì thành công!' });
    } catch (e) {
        await connection.rollback();
        sendError(res, e);
    } finally {
        connection.release();
    }
});

// --- GỬI SỬA CHỮA: part / đồ dùng không phải thiết bị (không mã, không serial) gửi ra ngoài rồi nhận lại ---

app.get('/api/repairs', async (req, res) => {
    try {
        const [orders] = await pool.query('SELECT * FROM repair_orders ORDER BY sent_date DESC, id DESC');
        const [items] = await pool.query(`
            SELECT ri.*, e.code AS equipment_code, e.part_no, e.serial_no
            FROM repair_items ri LEFT JOIN equipment e ON e.id = ri.equipment_id
            ORDER BY ri.id`);
        const byOrder = new Map(orders.map(o => [o.id, { ...o, items: [] }]));
        for (const it of items) byOrder.get(it.order_id)?.items.push(it);
        res.json([...byOrder.values()]);
    } catch (e) { sendError(res, e); }
});

// items: [{ name, quantity, unit, issue, photo_url }] cho đồ không mã, hoặc [{ equipment_id, quantity?, issue, photo_url }] cho thiết bị.
// Thiết bị được xuất kho tự động bằng một phiếu Xuất (giống trang Nhập/Xuất) gắn với số phiếu sửa.
app.post('/api/repairs', async (req, res) => {
    const { vendor, sender_name, sent_date, notes, items } = req.body;
    const list = (Array.isArray(items) ? items : [])
        .map(i => ({ ...i, name: String(i.name || '').trim(), quantity: parseFloat(i.quantity ?? 1), equipment_id: parseInt(i.equipment_id) || null }))
        .filter(i => i.name || i.equipment_id);
    if (list.length === 0) return res.status(400).json({ error: 'Phiếu cần ít nhất 1 món có tên' });
    if (list.some(i => !(i.quantity > 0))) return res.status(400).json({ error: 'Số lượng phải lớn hơn 0' });
    const eqIds = list.filter(i => i.equipment_id).map(i => i.equipment_id);
    if (new Set(eqIds).size !== eqIds.length) return res.status(400).json({ error: 'Một thiết bị bị thêm 2 lần' });

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const code = await makeBatchCode(connection, 'RP', 'repair_orders', 'code');

        let exportBatch = null;
        if (eqIds.length) {
            const [eqRows] = await connection.query('SELECT id, name, unit, is_bulk FROM equipment WHERE id IN (?)', [eqIds]);
            const byId = new Map(eqRows.map(e => [e.id, e]));
            for (const i of list.filter(x => x.equipment_id)) {
                const eq = byId.get(i.equipment_id);
                if (!eq) throw badRequest(`Thiết bị ID ${i.equipment_id} không tồn tại`);
                i.name = eq.name;
                i.unit = eq.unit || 'ea';
                if (!eq.is_bulk) i.quantity = 1; // thiết bị đơn lẻ luôn là 1 cái
            }
            exportBatch = await createTransactionBatch(connection, {
                type: 'Export',
                items: list.filter(i => i.equipment_id).map(i => ({ id: i.equipment_id, quantity: i.quantity, item_type: 'equipment' })),
                purpose: `Gửi sửa chữa ${code}`,
                notes: notes || '',
                sender_name: sender_name || '',
                receiver_company: vendor || ''
            });
        }

        const [r] = await connection.query(
            'INSERT INTO repair_orders (code, vendor, sender_name, sent_date, notes, export_batch_code, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [code, vendor || null, sender_name || null, sent_date || new Date(), notes || null, exportBatch, req.user.id]
        );
        await connection.query(
            'INSERT INTO repair_items (order_id, equipment_id, name, quantity, unit, issue, photo_url) VALUES ?',
            [list.map(i => [r.insertId, i.equipment_id, i.name, i.quantity, i.unit || 'ea', i.issue || null, i.photo_url || null])]
        );
        await connection.commit();
        res.json({ id: r.insertId, code, export_batch_code: exportBatch });
    } catch (e) {
        await connection.rollback();
        sendError(res, e, e.status || 500);
    } finally {
        connection.release();
    }
});

// Nhận về một phần hoặc toàn bộ số lượng của một món. Món là thiết bị thì tạo phiếu Nhập để thiết bị về kho.
app.post('/api/repairs/items/:id/receive', async (req, res) => {
    const qty = parseFloat(req.body.quantity);
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [[item]] = await connection.query(`
            SELECT ri.quantity, ri.received_quantity, ri.equipment_id, ro.code, ro.vendor, e.is_bulk, e.is_at_hse
            FROM repair_items ri
            JOIN repair_orders ro ON ro.id = ri.order_id
            LEFT JOIN equipment e ON e.id = ri.equipment_id
            WHERE ri.id = ? FOR UPDATE`, [req.params.id]);
        if (!item) throw Object.assign(new Error('Không tìm thấy món này'), { status: 404 });
        const remaining = Number(item.quantity) - Number(item.received_quantity);
        if (!(qty > 0)) throw badRequest('Số lượng nhận phải lớn hơn 0');
        if (qty > remaining + 1e-9) throw badRequest(`Chỉ còn ${remaining} chưa về`);

        // Thiết bị đơn lẻ đã được nhập kho ở trang Nhập/Xuất thì chỉ đánh dấu đã về, không nhập thêm lần nữa
        if (item.equipment_id && !(item.is_bulk === 0 && item.is_at_hse === 1)) {
            await createTransactionBatch(connection, {
                type: 'Import',
                items: [{ id: item.equipment_id, quantity: qty, item_type: 'equipment' }],
                purpose: `Nhận về từ sửa chữa ${item.code}`,
                notes: req.body.result || '',
                sender_company: item.vendor || '',
                receiver_name: req.user.full_name || req.user.username || ''
            });
        }
        await connection.query(
            'UPDATE repair_items SET received_quantity = received_quantity + ?, received_at = NOW(), result = COALESCE(?, result) WHERE id = ?',
            [qty, req.body.result || null, req.params.id]
        );
        await connection.commit();
        res.json({ remaining: remaining - qty });
    } catch (e) {
        await connection.rollback();
        sendError(res, e, e.status || 500);
    } finally {
        connection.release();
    }
});

// Xóa phiếu tạo nhầm: chỉ khi chưa nhận về món nào. Thiết bị đã xuất theo phiếu thì được trả về kho.
app.delete('/api/repairs/:id', async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [[order]] = await connection.query('SELECT export_batch_code FROM repair_orders WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!order) throw Object.assign(new Error('Không tìm thấy phiếu'), { status: 404 });
        const [[used]] = await connection.query('SELECT COUNT(*) AS n FROM repair_items WHERE order_id = ? AND received_quantity > 0', [req.params.id]);
        if (used.n > 0) throw badRequest('Phiếu đã có món nhận về, không xóa được');
        if (order.export_batch_code) {
            const [txs] = await connection.query('SELECT * FROM transactions WHERE batch_code = ?', [order.export_batch_code]);
            for (const tx of txs) await restoreTransactionInventory(connection, tx);
            await connection.query('DELETE FROM transactions WHERE batch_code = ?', [order.export_batch_code]);
        }
        await connection.query('DELETE FROM repair_orders WHERE id = ?', [req.params.id]);
        await connection.commit();
        res.json({ ok: true });
    } catch (e) {
        await connection.rollback();
        sendError(res, e, e.status || 500);
    } finally {
        connection.release();
    }
});

// Lỗi từ middleware (vd: file upload quá 15MB) trả về JSON thay vì trang HTML
app.use((err, req, res, next) => {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File quá lớn (tối đa ${UPLOAD_MAX_MB}MB)` });
    sendError(res, err, err.status || 500);
});

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

