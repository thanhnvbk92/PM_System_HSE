const mysql = require('mysql2/promise');
require('dotenv').config();

async function migrate() {
    const connection = await mysql.createConnection({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASS,
        database: process.env.DB_NAME
    });

    try {
        console.log('--- MIGRATION: CREATE transaction_evidence TABLE ---');
        
        await connection.query(`
            CREATE TABLE IF NOT EXISTS transaction_evidence (
                id INT AUTO_INCREMENT PRIMARY KEY,
                batch_code VARCHAR(50) NOT NULL,
                evidence_type ENUM('delivery', 'gatepass') NOT NULL,
                url VARCHAR(255) NOT NULL,
                uploaded_by INT NOT NULL,
                uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                INDEX (batch_code),
                INDEX (uploaded_by)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `);
        
        console.log('Success: Table transaction_evidence created or already exists.');

        // Kiểm tra xem đã có dữ liệu cũ trong transactions chưa để migrate (nếu muốn)
        // Nhưng tạm thời ta cứ tạo bảng mới trước đã.

    } catch (err) {
        console.error('Migration failed:', err);
    } finally {
        await connection.end();
    }
}

migrate();
