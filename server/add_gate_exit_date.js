const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mysql = require('mysql2/promise');

const dbConfig = {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME
};

async function migrate() {
    const connection = await mysql.createConnection(dbConfig);
    try {
        console.log('Đang thêm cột gate_exit_date vào bảng transactions...');
        await connection.query(`
            ALTER TABLE transactions 
            ADD COLUMN gate_exit_date DATE DEFAULT NULL AFTER transaction_date;
        `);
        console.log('Thành công!');
    } catch (err) {
        if (err.code === 'ER_DUP_COLUMN') {
            console.log('Cột gate_exit_date đã tồn tại.');
        } else {
            console.error('Lỗi:', err);
        }
    } finally {
        await connection.end();
    }
}

migrate();
