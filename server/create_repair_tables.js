// Tạo / cập nhật bảng phiếu gửi sửa chữa. Chạy lại nhiều lần không sao. Chạy: node create_repair_tables.js
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Cột thêm sau khi bảng đã có (bảng tạo trước bản này không có các cột đó)
const ADDED_COLUMNS = [
    ['repair_orders', 'export_batch_code', 'VARCHAR(50) DEFAULT NULL AFTER `notes`'],
    ['repair_items', 'equipment_id', 'INT DEFAULT NULL AFTER `order_id`, ADD KEY `equipment_id` (`equipment_id`)'],
];

(async () => {
    const schema = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASS, database: process.env.DB_NAME
    });
    try {
        for (const table of ['repair_orders', 'repair_items']) {
            const start = schema.indexOf('CREATE TABLE IF NOT EXISTS `' + table + '`');
            const sql = schema.slice(start, schema.indexOf(';', schema.indexOf(') ENGINE=', start)) + 1);
            await conn.query(sql);
            console.log(`OK: ${table}`);
        }
        for (const [table, column, def] of ADDED_COLUMNS) {
            const [rows] = await conn.query(
                'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, column]);
            if (rows.length) continue;
            await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${def}`);
            console.log(`OK: ${table}.${column}`);
        }
    } finally {
        await conn.end();
    }
})().catch(e => { console.error('Migration failed:', e.message); process.exit(1); });
